use std::collections::HashMap;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::core::error::{AppError, AppResult};
use crate::features::classroom::chat_db::{
    current_epoch_ms, load_chat_history, save_chat_message, MAX_ATTACHMENT_BYTES,
};
use crate::features::classroom::models::{
    ClassroomPacket, ConnectedStudent, IdentityPayload, LiveCodePayload, RoomSessionInfo,
    SavedAttachmentResult,
};
use crate::features::classroom::project_sync::{
    extract_project_from_base64, zip_project_to_base64,
};
use crate::features::classroom::room_code::{
    decode_room_code, detect_best_local_ipv4, encode_room_code,
};
use crate::features::classroom::tunnel::{
    parse_online_room_code, start_quick_tunnel, CloudflareTunnelHandle, OnlineTunnelInfo,
};

pub const UDP_DISCOVERY_PORT: u16 = 45222;
const MAX_CLASSROOM_LINE_BYTES: usize = 32 * 1024 * 1024; // 32 MB line cap (covers 20 MB base64 attachments safely)
const PEER_IDLE_TIMEOUT_SECS: u64 = 20; // Host pings every 5s; drop half-open ghost peers after 20s silence

struct ClientEntry {
    tx: mpsc::UnboundedSender<Arc<String>>,
    student: Option<ConnectedStudent>,
}

async fn read_bounded_line<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    let mut buf = Vec::new();
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if buf.is_empty() {
                return Ok(None);
            }
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            if buf.len() + pos + 1 > max_bytes {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "Classroom packet exceeds maximum allowed line size",
                ));
            }
            buf.extend_from_slice(&available[..=pos]);
            reader.consume(pos + 1);
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        let len = available.len();
        if buf.len() + len > max_bytes {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Classroom packet exceeds maximum allowed line size",
            ));
        }
        buf.extend_from_slice(available);
        reader.consume(len);
    }
}

struct ActiveSession {
    is_host: bool,
    room_code: String,
    ws_port: u16,
    identity: IdentityPayload,
    project_path: String,
    is_live_code_sharing_enabled: Arc<AtomicBool>,
    is_collaborative_mode: Arc<AtomicBool>,
    is_broadcasting_to_host: Arc<AtomicBool>,
    watching_student_uuid: Arc<Mutex<Option<String>>>,
    /// Host side: client_id -> ClientEntry (shared across BOTH LAN TCP & Cloudflare WebSocket peers!)
    clients: Arc<Mutex<HashMap<u64, ClientEntry>>>,
    /// Host side: optional Cloudflare Quick Tunnel handle
    tunnel: Arc<Mutex<Option<CloudflareTunnelHandle>>>,
    /// Student side: swappable outbound line sender (supports transparent auto-reconnect)
    outbound_tx: Option<Arc<Mutex<mpsc::UnboundedSender<String>>>>,
    /// Shutdown signal for all spawned TCP/WS/UDP background tasks
    shutdown_tx: watch::Sender<bool>,
}

fn classroom_ws_config() -> WebSocketConfig {
    let mut cfg = WebSocketConfig::default();
    cfg.max_message_size = Some(MAX_CLASSROOM_LINE_BYTES);
    cfg.max_frame_size = Some(MAX_CLASSROOM_LINE_BYTES);
    cfg
}

pub struct ClassroomState {
    session: Mutex<Option<ActiveSession>>,
}

impl Default for ClassroomState {
    fn default() -> Self {
        Self::new()
    }
}

impl ClassroomState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    pub fn disconnect(&self) {
        if let Ok(mut guard) = self.session.lock() {
            if let Some(active) = guard.take() {
                if let Ok(mut tunnel_guard) = active.tunnel.lock() {
                    if let Some(handle) = tunnel_guard.take() {
                        handle.stop();
                    }
                }
                let _ = active.shutdown_tx.send(true);
                if let Ok(mut clients) = active.clients.lock() {
                    clients.clear();
                }
            }
        }
    }

    pub async fn host_room(
        &self,
        app: AppHandle,
        custom_code: Option<String>,
        identity: IdentityPayload,
        project_path: String,
    ) -> AppResult<RoomSessionInfo> {
        // Tear down any previous room first
        self.disconnect();

        let listener = TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| AppError::InvalidInput(format!("Gagal membuka server room: {e}")))?;

        let port = listener
            .local_addr()
            .map_err(|e| AppError::InvalidInput(format!("Gagal membaca port TCP: {e}")))?
            .port();

        // Bind a companion loopback WebSocket listener for Cloudflare Quick Tunnel online peers.
        let ws_listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| AppError::InvalidInput(format!("Gagal membuka server WebSocket room: {e}")))?;
        let ws_port = ws_listener
            .local_addr()
            .map_err(|e| AppError::InvalidInput(format!("Gagal membaca port WebSocket: {e}")))?
            .port();

        let local_ip = detect_best_local_ipv4();
        let trimmed_custom = custom_code
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let room_code = match trimmed_custom.clone() {
            Some(code) => code,
            None => encode_room_code(local_ip, port),
        };

        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let clients: Arc<Mutex<HashMap<u64, ClientEntry>>> = Arc::new(Mutex::new(HashMap::new()));
        let is_live_code_sharing_enabled = Arc::new(AtomicBool::new(true));
        let is_collaborative_mode = Arc::new(AtomicBool::new(false));
        let is_broadcasting_to_host = Arc::new(AtomicBool::new(false));
        let watching_student_uuid: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

        // Always listen on UDP 45222 for FIND:<roomCode> discovery (especially for custom room names)
        spawn_udp_responder(room_code.clone(), port, shutdown_rx.clone());

        // Host heartbeat (5s ping) so dead peers are detected cleanly
        spawn_host_heartbeat(Arc::clone(&clients), shutdown_rx.clone());

        // Spawn TCP accept loop
        let clients_for_accept = Arc::clone(&clients);
        let app_for_accept = app.clone();
        let room_code_for_accept = room_code.clone();
        let project_path_for_accept = project_path.clone();
        let mut accept_shutdown = shutdown_rx.clone();
        let next_client_id = Arc::new(AtomicU64::new(1));
        let next_client_id_ws = Arc::clone(&next_client_id);

        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = accept_shutdown.changed() => {
                        if *accept_shutdown.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        match accepted {
                            Ok((stream, _addr)) => {
                                let client_id = next_client_id.fetch_add(1, Ordering::Relaxed);
                                spawn_host_client_handler(
                                    client_id,
                                    stream,
                                    Arc::clone(&clients_for_accept),
                                    app_for_accept.clone(),
                                    room_code_for_accept.clone(),
                                    project_path_for_accept.clone(),
                                    accept_shutdown.clone(),
                                );
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        // Spawn WebSocket accept loop (for Cloudflare Quick Tunnel online students)
        let clients_for_ws = Arc::clone(&clients);
        let app_for_ws = app.clone();
        let room_code_for_ws = room_code.clone();
        let project_path_for_ws = project_path.clone();
        let mut ws_shutdown = shutdown_rx.clone();

        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = ws_shutdown.changed() => {
                        if *ws_shutdown.borrow() {
                            break;
                        }
                    }
                    accepted = ws_listener.accept() => {
                        match accepted {
                            Ok((stream, _addr)) => {
                                let client_id = next_client_id_ws.fetch_add(1, Ordering::Relaxed);
                                spawn_host_ws_client_handler(
                                    client_id,
                                    stream,
                                    Arc::clone(&clients_for_ws),
                                    app_for_ws.clone(),
                                    room_code_for_ws.clone(),
                                    project_path_for_ws.clone(),
                                    ws_shutdown.clone(),
                                );
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        });

        let session = ActiveSession {
            is_host: true,
            room_code: room_code.clone(),
            ws_port,
            identity,
            project_path,
            is_live_code_sharing_enabled,
            is_collaborative_mode,
            is_broadcasting_to_host,
            watching_student_uuid,
            clients,
            tunnel: Arc::new(Mutex::new(None)),
            outbound_tx: None,
            shutdown_tx,
        };

        if let Ok(mut guard) = self.session.lock() {
            if let Some(prev) = guard.replace(session) {
                if let Ok(mut tg) = prev.tunnel.lock() {
                    if let Some(h) = tg.take() {
                        h.stop();
                    }
                }
                let _ = prev.shutdown_tx.send(true);
                if let Ok(mut c) = prev.clients.lock() {
                    c.clear();
                }
            }
        }

        Ok(RoomSessionInfo {
            room_code,
            is_host: true,
            local_ip: local_ip.to_string(),
            port,
            is_online: false,
            online_code: None,
            public_url: None,
        })
    }

    pub async fn enable_online_tunnel(&self, app: AppHandle) -> AppResult<OnlineTunnelInfo> {
        let (ws_port, tunnel_arc) = {
            let guard = self
                .session
                .lock()
                .map_err(|_| AppError::Internal("Classroom state lock error".into()))?;
            let active = guard
                .as_ref()
                .ok_or_else(|| AppError::InvalidInput("Buat room terlebih dahulu sebelum mengaktifkan Mode Online.".into()))?;
            if !active.is_host {
                return Err(AppError::InvalidInput(
                    "Hanya Host (Guru) yang dapat mengaktifkan Mode Online.".into(),
                ));
            }
            if let Ok(tguard) = active.tunnel.lock() {
                if let Some(existing) = tguard.as_ref() {
                    return Ok(existing.info.clone());
                }
            }
            (active.ws_port, Arc::clone(&active.tunnel))
        };

        let handle = start_quick_tunnel(&app, ws_port).await?;
        let info = handle.info.clone();

        // Ensure the session is still the same active host session before attaching the handle.
        let attached = {
            let guard = self
                .session
                .lock()
                .map_err(|_| AppError::Internal("Classroom state lock error".into()))?;
            if let Some(active) = guard.as_ref() {
                if Arc::ptr_eq(&active.tunnel, &tunnel_arc) {
                    if let Ok(mut tguard) = active.tunnel.lock() {
                        *tguard = Some(handle);
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        };

        if !attached {
            return Err(AppError::InvalidInput("Room telah ditutup.".into()));
        }

        Ok(info)
    }

    pub fn disable_online_tunnel(&self) -> AppResult<()> {
        if let Ok(guard) = self.session.lock() {
            if let Some(active) = guard.as_ref() {
                if let Ok(mut tguard) = active.tunnel.lock() {
                    if let Some(handle) = tguard.take() {
                        handle.stop();
                    }
                }
            }
        }
        Ok(())
    }

    pub async fn join_room(
        &self,
        app: AppHandle,
        room_code: String,
        identity: IdentityPayload,
        project_path: String,
    ) -> AppResult<RoomSessionInfo> {
        let trimmed_code = room_code.trim().to_string();
        if trimmed_code.is_empty() {
            return Err(AppError::InvalidInput(
                "Kode room tidak boleh kosong.".into(),
            ));
        }

        self.disconnect();

        // Online Cloudflare Quick Tunnel join path (works on Desktop AND Android!)
        if let Some((canonical_code, ws_url)) = parse_online_room_code(&trimmed_code) {
            let ws_stream = connect_online_ws_with_retry(&ws_url).await.map_err(|e| {
                AppError::InvalidInput(format!(
                    "Gagal terhubung ke Room Online {canonical_code}. Pastikan Host masih aktif & koneksi internet stabil ({e})."
                ))
            })?;

            let (shutdown_tx, shutdown_rx) = watch::channel(false);
            let (initial_tx, initial_rx) = mpsc::unbounded_channel::<String>();
            let shared_outbound = Arc::new(Mutex::new(initial_tx));
            let is_broadcasting_to_host = Arc::new(AtomicBool::new(false));
            let is_live_code_sharing_enabled = Arc::new(AtomicBool::new(false));
            let is_collaborative_mode = Arc::new(AtomicBool::new(false));
            let watching_student_uuid = Arc::new(Mutex::new(None));
            let clients = Arc::new(Mutex::new(HashMap::new()));

            let join_wire = make_join_wire(&identity);
            if let Ok(tx) = shared_outbound.lock() {
                let _ = tx.send(join_wire.clone());
            }

            spawn_student_ws_connection_loop(
                ws_stream,
                initial_rx,
                ws_url.clone(),
                join_wire,
                Arc::clone(&shared_outbound),
                shutdown_rx,
                app.clone(),
                identity.uuid.clone(),
                Arc::clone(&is_broadcasting_to_host),
                canonical_code.clone(),
                project_path.clone(),
            );

            let public_url = ws_url.replacen("wss://", "https://", 1);
            let session = ActiveSession {
                is_host: false,
                room_code: canonical_code.clone(),
                ws_port: 0,
                identity,
                project_path,
                is_live_code_sharing_enabled,
                is_collaborative_mode,
                is_broadcasting_to_host,
                watching_student_uuid,
                clients,
                tunnel: Arc::new(Mutex::new(None)),
                outbound_tx: Some(shared_outbound),
                shutdown_tx,
            };

            if let Ok(mut guard) = self.session.lock() {
                if let Some(prev) = guard.replace(session) {
                    if let Ok(mut tg) = prev.tunnel.lock() {
                        if let Some(h) = tg.take() {
                            h.stop();
                        }
                    }
                    let _ = prev.shutdown_tx.send(true);
                    if let Ok(mut c) = prev.clients.lock() {
                        c.clear();
                    }
                }
            }

            return Ok(RoomSessionInfo {
                room_code: canonical_code.clone(),
                is_host: false,
                local_ip: "cloudflare".to_string(),
                port: 443,
                is_online: true,
                online_code: Some(canonical_code),
                public_url: Some(public_url),
            });
        }

        let (target_ip, target_port) = match decode_room_code(&trimmed_code) {
            Some((ip, port)) => (IpAddr::V4(ip), port),
            None => discover_custom_room_udp(&trimmed_code).await?,
        };

        let target_addr = SocketAddr::new(target_ip, target_port);
        let stream = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(target_addr))
            .await
            .map_err(|_| {
                AppError::InvalidInput(format!(
                    "Timeout menghubungkan ke room {trimmed_code} ({target_addr})."
                ))
            })?
            .map_err(|e| {
                AppError::InvalidInput(format!("Gagal terhubung ke room {trimmed_code}: {e}"))
            })?;

        let (shutdown_tx, shutdown_rx) = watch::channel(false);
        let (initial_tx, initial_rx) = mpsc::unbounded_channel::<String>();
        let shared_outbound = Arc::new(Mutex::new(initial_tx));
        let is_broadcasting_to_host = Arc::new(AtomicBool::new(false));
        let is_live_code_sharing_enabled = Arc::new(AtomicBool::new(false));
        let is_collaborative_mode = Arc::new(AtomicBool::new(false));
        let watching_student_uuid = Arc::new(Mutex::new(None));
        let clients = Arc::new(Mutex::new(HashMap::new()));

        let join_wire = make_join_wire(&identity);
        if let Ok(tx) = shared_outbound.lock() {
            let _ = tx.send(join_wire.clone());
        }

        spawn_student_connection_loop(
            stream,
            initial_rx,
            target_addr,
            join_wire,
            Arc::clone(&shared_outbound),
            shutdown_rx,
            app.clone(),
            identity.uuid.clone(),
            Arc::clone(&is_broadcasting_to_host),
            trimmed_code.clone(),
            project_path.clone(),
        );

        let session = ActiveSession {
            is_host: false,
            room_code: trimmed_code.clone(),
            ws_port: 0,
            identity,
            project_path,
            is_live_code_sharing_enabled,
            is_collaborative_mode,
            is_broadcasting_to_host,
            watching_student_uuid,
            clients,
            tunnel: Arc::new(Mutex::new(None)),
            outbound_tx: Some(shared_outbound),
            shutdown_tx,
        };

        if let Ok(mut guard) = self.session.lock() {
            if let Some(prev) = guard.replace(session) {
                if let Ok(mut tg) = prev.tunnel.lock() {
                    if let Some(h) = tg.take() {
                        h.stop();
                    }
                }
                let _ = prev.shutdown_tx.send(true);
                if let Ok(mut c) = prev.clients.lock() {
                    c.clear();
                }
            }
        }

        Ok(RoomSessionInfo {
            room_code: trimmed_code,
            is_host: false,
            local_ip: target_ip.to_string(),
            port: target_port,
            is_online: false,
            online_code: None,
            public_url: None,
        })
    }

    pub fn send_chat(
        &self,
        text: String,
        file_name: Option<String>,
        file_base64: Option<String>,
    ) -> AppResult<ClassroomPacket> {
        if let Some(ref b64) = file_base64 {
            // Base64 expands 3 bytes into 4 chars; check decoded estimate against 20 MB cap
            let approx_bytes = (b64.len() * 3) / 4;
            if approx_bytes > MAX_ATTACHMENT_BYTES {
                return Err(AppError::InvalidInput(
                    "Ukuran lampiran melebihi batas maksimal 20 MB.".into(),
                ));
            }
        }

        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let active = guard
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("Belum terhubung ke room.".into()))?;

        let pkt = ClassroomPacket {
            uuid: active.identity.uuid.clone(),
            name: active.identity.name.clone(),
            avatar: active.identity.avatar.clone(),
            text,
            file_name,
            file_base64,
            is_mine: true,
            event_type: "chat".to_string(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(current_epoch_ms()),
            students: None,
        };

        let wire = format!(
            "{}\n",
            serde_json::to_string(&pkt)
                .map_err(|e| AppError::InvalidInput(format!("Gagal serialize chat: {e}")))?
        );

        let _ = save_chat_message(&active.project_path, &active.room_code, &pkt);

        if active.is_host {
            broadcast_to_clients(&active.clients, &wire, None);
        } else if let Some(ref tx_lock) = active.outbound_tx {
            if let Ok(tx) = tx_lock.lock() {
                let _ = tx.send(wire);
            }
        }

        Ok(pkt)
    }

    pub fn send_live_code(&self, payload: LiveCodePayload) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };

        if active.is_host {
            if !active.is_live_code_sharing_enabled.load(Ordering::Relaxed) {
                return Ok(());
            }
            let pkt = ClassroomPacket {
                uuid: active.identity.uuid.clone(),
                name: active.identity.name.clone(),
                avatar: active.identity.avatar.clone(),
                text: payload.code,
                file_name: payload.file_name,
                file_base64: None,
                is_mine: true,
                event_type: "live_code".to_string(),
                selection_start: payload.selection_start,
                selection_end: payload.selection_end,
                selection_start_line: payload.selection_start_line,
                selection_start_column: payload.selection_start_column,
                selection_end_line: payload.selection_end_line,
                selection_end_column: payload.selection_end_column,
                timestamp: Some(current_epoch_ms()),
                students: None,
            };
            if let Ok(json) = serde_json::to_string(&pkt) {
                broadcast_to_clients(&active.clients, &format!("{json}\n"), None);
            }
        } else if active.is_broadcasting_to_host.load(Ordering::Relaxed) {
            let pkt = ClassroomPacket {
                uuid: active.identity.uuid.clone(),
                name: active.identity.name.clone(),
                avatar: active.identity.avatar.clone(),
                text: payload.code,
                file_name: payload.file_name,
                file_base64: None,
                is_mine: true,
                event_type: "student_live_code".to_string(),
                selection_start: payload.selection_start,
                selection_end: payload.selection_end,
                selection_start_line: payload.selection_start_line,
                selection_start_column: payload.selection_start_column,
                selection_end_line: payload.selection_end_line,
                selection_end_column: payload.selection_end_column,
                timestamp: Some(current_epoch_ms()),
                students: None,
            };
            if let (Ok(json), Some(ref tx_lock)) = (serde_json::to_string(&pkt), &active.outbound_tx)
            {
                if let Ok(tx) = tx_lock.lock() {
                    let _ = tx.send(format!("{json}\n"));
                }
            }
        }

        Ok(())
    }

    pub fn set_live_code_sharing(&self, enabled: bool) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };
        if !active.is_host {
            return Ok(());
        }

        active
            .is_live_code_sharing_enabled
            .store(enabled, Ordering::Relaxed);

        if !enabled {
            let pkt = ClassroomPacket {
                uuid: active.identity.uuid.clone(),
                name: active.identity.name.clone(),
                avatar: active.identity.avatar.clone(),
                text: String::new(),
                file_name: None,
                file_base64: None,
                is_mine: true,
                event_type: "hide_live_code".to_string(),
                selection_start: None,
                selection_end: None,
                selection_start_line: None,
                selection_start_column: None,
                selection_end_line: None,
                selection_end_column: None,
                timestamp: Some(current_epoch_ms()),
                students: None,
            };
            if let Ok(json) = serde_json::to_string(&pkt) {
                broadcast_to_clients(&active.clients, &format!("{json}\n"), None);
            }
        }
        Ok(())
    }

    pub fn request_student_code(&self, target_uuid: String, enable: bool) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };
        if !active.is_host {
            return Ok(());
        }

        // Stop previously watched student if switching targets
        let previous_uuid: Option<String> = active
            .watching_student_uuid
            .lock()
            .ok()
            .and_then(|mut w| {
                let prev = w.clone();
                if enable {
                    *w = Some(target_uuid.clone());
                } else if prev.as_deref() == Some(target_uuid.as_str()) {
                    *w = None;
                }
                prev
            });

        if enable {
            if let Some(prev) = previous_uuid {
                if prev != target_uuid {
                    send_stream_request_packet(active, &prev, false);
                }
            }
        }

        send_stream_request_packet(active, &target_uuid, enable);
        Ok(())
    }

    pub fn broadcast_terminal_output(&self, output: String) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };
        if !active.is_host || output.is_empty() {
            return Ok(());
        }

        let pkt = ClassroomPacket {
            uuid: active.identity.uuid.clone(),
            name: active.identity.name.clone(),
            avatar: active.identity.avatar.clone(),
            text: output,
            file_name: None,
            file_base64: None,
            is_mine: true,
            event_type: "terminal_output".to_string(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(current_epoch_ms()),
            students: None,
        };
        if let Ok(json) = serde_json::to_string(&pkt) {
            broadcast_to_clients(&active.clients, &format!("{json}\n"), None);
        }
        Ok(())
    }

    pub fn load_history(
        &self,
        project_path: String,
        room_code: String,
    ) -> AppResult<Vec<ClassroomPacket>> {
        load_chat_history(&project_path, &room_code)
    }

    pub fn save_attachment(
        &self,
        project_path: String,
        file_name: String,
        file_base64: String,
    ) -> AppResult<SavedAttachmentResult> {
        let clean_name = Path::new(&file_name)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("attachment.bin");

        let bytes = base64::engine::general_purpose::STANDARD
            .decode(file_base64.trim())
            .map_err(|e| AppError::InvalidInput(format!("Lampiran base64 tidak valid: {e}")))?;

        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err(AppError::InvalidInput(
                "Ukuran lampiran melebihi batas maksimal 20 MB.".into(),
            ));
        }

        let downloads_dir = if project_path.trim().is_empty() {
            std::env::temp_dir().join("rpl_studio_downloads")
        } else {
            Path::new(&project_path).join("downloads")
        };
        fs::create_dir_all(&downloads_dir)?;

        let mut target_path = downloads_dir.join(clean_name);
        if target_path.exists() {
            let stem = Path::new(clean_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("file");
            let ext = Path::new(clean_name)
                .extension()
                .and_then(|s| s.to_str())
                .map(|e| format!(".{e}"))
                .unwrap_or_default();
            target_path = downloads_dir.join(format!("{stem}_{}{ext}", current_epoch_ms()));
        }

        fs::write(&target_path, &bytes)?;

        Ok(SavedAttachmentResult {
            saved_path: target_path.to_string_lossy().to_string(),
            size_bytes: bytes.len(),
        })
    }

    pub fn broadcast_project_zip(&self) -> AppResult<ClassroomPacket> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let active = guard
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("Belum terhubung ke room.".into()))?;
        if !active.is_host {
            return Err(AppError::InvalidInput(
                "Hanya Host yang dapat membagikan Starter Project.".into(),
            ));
        }

        let (file_name, file_base64, size_bytes) = zip_project_to_base64(&active.project_path)?;
        let pkt = ClassroomPacket {
            uuid: active.identity.uuid.clone(),
            name: active.identity.name.clone(),
            avatar: active.identity.avatar.clone(),
            text: format!(
                "Starter project dibagikan ({} KB)",
                (size_bytes / 1024).max(1)
            ),
            file_name: Some(file_name),
            file_base64: Some(file_base64),
            is_mine: true,
            event_type: "project_bundle".to_string(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(current_epoch_ms()),
            students: None,
        };

        let wire = format!(
            "{}\n",
            serde_json::to_string(&pkt)
                .map_err(|e| AppError::Internal(format!("Gagal serialize starter project: {e}")))?
        );
        broadcast_to_clients(&active.clients, &wire, None);
        Ok(pkt)
    }

    pub fn extract_project_zip(
        &self,
        project_path: String,
        file_base64: String,
    ) -> AppResult<usize> {
        extract_project_from_base64(&project_path, &file_base64)
    }

    pub fn set_collaborative_mode(&self, enabled: bool) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };
        if !active.is_host {
            return Ok(());
        }
        active
            .is_collaborative_mode
            .store(enabled, Ordering::Relaxed);

        let pkt = ClassroomPacket {
            uuid: active.identity.uuid.clone(),
            name: active.identity.name.clone(),
            avatar: active.identity.avatar.clone(),
            text: if enabled { "true" } else { "false" }.to_string(),
            file_name: None,
            file_base64: None,
            is_mine: true,
            event_type: "collaborative_mode".to_string(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(current_epoch_ms()),
            students: None,
        };
        if let Ok(json) = serde_json::to_string(&pkt) {
            broadcast_to_clients(&active.clients, &format!("{json}\n"), None);
        }
        Ok(())
    }

    pub fn send_peer_cursor(&self, payload: LiveCodePayload) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::InvalidInput("Classroom state lock error".into()))?;
        let Some(active) = guard.as_ref() else {
            return Ok(());
        };

        let pkt = ClassroomPacket {
            uuid: active.identity.uuid.clone(),
            name: active.identity.name.clone(),
            avatar: active.identity.avatar.clone(),
            text: String::new(),
            file_name: payload.file_name,
            file_base64: None,
            is_mine: true,
            event_type: "peer_cursor".to_string(),
            selection_start: payload.selection_start,
            selection_end: payload.selection_end,
            selection_start_line: payload.selection_start_line,
            selection_start_column: payload.selection_start_column,
            selection_end_line: payload.selection_end_line,
            selection_end_column: payload.selection_end_column,
            timestamp: Some(current_epoch_ms()),
            students: None,
        };

        if let Ok(json) = serde_json::to_string(&pkt) {
            let wire = format!("{json}\n");
            if active.is_host {
                broadcast_to_clients(&active.clients, &wire, None);
            } else if let Some(ref tx_lock) = active.outbound_tx {
                if let Ok(tx) = tx_lock.lock() {
                    let _ = tx.send(wire);
                }
            }
        }
        Ok(())
    }
}

fn make_join_wire(identity: &IdentityPayload) -> String {
    let join_pkt = ClassroomPacket {
        uuid: identity.uuid.clone(),
        name: identity.name.clone(),
        avatar: identity.avatar.clone(),
        text: String::new(),
        file_name: None,
        file_base64: None,
        is_mine: true,
        event_type: "join".to_string(),
        selection_start: None,
        selection_end: None,
        selection_start_line: None,
        selection_start_column: None,
        selection_end_line: None,
        selection_end_column: None,
        timestamp: Some(current_epoch_ms()),
        students: None,
    };
    serde_json::to_string(&join_pkt)
        .map(|s| format!("{s}\n"))
        .unwrap_or_default()
}

fn spawn_host_heartbeat(
    clients: Arc<Mutex<HashMap<u64, ClientEntry>>>,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                _ = shutdown_rx.changed() => {
                    if *shutdown_rx.borrow() {
                        break;
                    }
                }
                _ = interval.tick() => {
                    let ping = "{\"eventType\":\"ping\",\"uuid\":\"\",\"name\":\"\",\"avatar\":\"\",\"text\":\"\",\"isMine\":false}\n";
                    broadcast_to_clients(&clients, ping, None);
                }
            }
        }
    });
}

type OnlineWsStream =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

async fn connect_online_ws_with_retry(ws_url: &str) -> Result<OnlineWsStream, String> {
    let mut last_err = String::from("koneksi gagal");
    for attempt in 0..2 {
        match tokio::time::timeout(
            Duration::from_secs(10),
            tokio_tungstenite::connect_async_with_config(
                ws_url,
                Some(classroom_ws_config()),
                false,
            ),
        )
        .await
        {
            Ok(Ok((stream, _))) => return Ok(stream),
            Ok(Err(e)) => {
                last_err = e.to_string();
            }
            Err(_) => {
                last_err = "timeout 10 detik".to_string();
            }
        }
        if attempt == 0 {
            tokio::time::sleep(Duration::from_millis(1200)).await;
        }
    }
    Err(last_err)
}

fn handle_student_incoming_line(
    line: &str,
    shared_outbound: &Arc<Mutex<mpsc::UnboundedSender<String>>>,
    app: &AppHandle,
    my_uuid: &str,
    bcast_flag: &Arc<AtomicBool>,
    room_code: &str,
    project_path: &str,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    let Ok(mut pkt) = serde_json::from_str::<ClassroomPacket>(trimmed) else {
        return;
    };
    if pkt.event_type == "ping" {
        if let Ok(tx) = shared_outbound.lock() {
            let _ = tx.send(
                "{\"eventType\":\"pong\",\"uuid\":\"\",\"name\":\"\",\"avatar\":\"\",\"text\":\"\",\"isMine\":true}\n"
                    .into(),
            );
        }
        return;
    }
    if pkt.event_type == "pong" {
        return;
    }

    pkt.is_mine = false;
    match pkt.event_type.as_str() {
        "students_list" => {
            if let Some(list) = pkt.students {
                let _ = app.emit("classroom:students", list);
            }
        }
        "request_code_stream" => {
            if pkt.uuid == my_uuid {
                let should_stream = pkt.text == "true";
                bcast_flag.store(should_stream, Ordering::Relaxed);
            }
            let _ = app.emit("classroom:event", pkt);
        }
        "chat" => {
            if pkt.timestamp.is_none() {
                pkt.timestamp = Some(current_epoch_ms());
            }
            let _ = save_chat_message(project_path, room_code, &pkt);
            let _ = app.emit("classroom:event", pkt);
        }
        _ => {
            let _ = app.emit("classroom:event", pkt);
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_student_ws_connection_loop(
    initial_stream: OnlineWsStream,
    initial_rx: mpsc::UnboundedReceiver<String>,
    ws_url: String,
    join_wire: String,
    shared_outbound: Arc<Mutex<mpsc::UnboundedSender<String>>>,
    mut shutdown_rx: watch::Receiver<bool>,
    app: AppHandle,
    my_uuid: String,
    bcast_flag: Arc<AtomicBool>,
    room_code: String,
    project_path: String,
) {
    tauri::async_runtime::spawn(async move {
        let mut current_stream = Some(initial_stream);
        let mut current_rx = Some(initial_rx);
        let backoff_ms = [1500u64, 3000, 5000];

        loop {
            let ws_stream = match current_stream.take() {
                Some(s) => s,
                None => {
                    let mut reconnected = None;
                    for (idx, delay) in backoff_ms.iter().enumerate() {
                        if *shutdown_rx.borrow() {
                            return;
                        }
                        let _ = app.emit("classroom:reconnecting", idx + 1);
                        tokio::select! {
                            _ = shutdown_rx.changed() => {
                                if *shutdown_rx.borrow() {
                                    return;
                                }
                            }
                            _ = tokio::time::sleep(Duration::from_millis(*delay)) => {}
                        }
                        if let Ok(s) = connect_online_ws_with_retry(&ws_url).await {
                            reconnected = Some(s);
                            break;
                        }
                    }

                    match reconnected {
                        Some(s) => {
                            let (new_tx, new_rx) = mpsc::unbounded_channel::<String>();
                            let _ = new_tx.send(join_wire.clone());
                            if let Ok(mut guard) = shared_outbound.lock() {
                                *guard = new_tx;
                            }
                            current_rx = Some(new_rx);
                            let _ = app.emit("classroom:reconnected", ());
                            s
                        }
                        None => {
                            let _ = app.emit("classroom:disconnected", ());
                            return;
                        }
                    }
                }
            };

            let mut outbound_rx = match current_rx.take() {
                Some(rx) => rx,
                None => return,
            };

            let (mut ws_write, mut ws_read) = ws_stream.split();
            let (conn_stop_tx, mut conn_stop_rx) = watch::channel(false);
            let mut write_shutdown = shutdown_rx.clone();

            let writer_task = tauri::async_runtime::spawn(async move {
                loop {
                    tokio::select! {
                        _ = write_shutdown.changed() => {
                            if *write_shutdown.borrow() {
                                break;
                            }
                        }
                        _ = conn_stop_rx.changed() => {
                            if *conn_stop_rx.borrow() {
                                break;
                            }
                        }
                        maybe_line = outbound_rx.recv() => {
                            match maybe_line {
                                Some(line) => {
                                    if ws_write.send(WsMessage::Text(line.into())).await.is_err() {
                                        break;
                                    }
                                }
                                None => break,
                            }
                        }
                    }
                }
            });

            let mut ended_by_shutdown = false;
            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            ended_by_shutdown = true;
                            break;
                        }
                    }
                    res = tokio::time::timeout(
                        Duration::from_secs(PEER_IDLE_TIMEOUT_SECS),
                        ws_read.next(),
                    ) => {
                        match res {
                            Ok(Some(Ok(WsMessage::Text(text)))) => {
                                handle_student_incoming_line(
                                    text.as_str(),
                                    &shared_outbound,
                                    &app,
                                    &my_uuid,
                                    &bcast_flag,
                                    &room_code,
                                    &project_path,
                                );
                            }
                            Ok(Some(Ok(WsMessage::Ping(_)))) | Ok(Some(Ok(WsMessage::Pong(_)))) => {}
                            _ => break,
                        }
                    }
                }
            }

            let _ = conn_stop_tx.send(true);
            writer_task.abort();

            if ended_by_shutdown {
                return;
            }
        }
    });
}

fn handle_host_incoming_line(
    client_id: u64,
    line: &str,
    clients: &Arc<Mutex<HashMap<u64, ClientEntry>>>,
    app: &AppHandle,
    room_code: &str,
    project_path: &str,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    let Ok(mut pkt) = serde_json::from_str::<ClassroomPacket>(trimmed) else {
        return;
    };

    if pkt.event_type == "ping" || pkt.event_type == "pong" {
        return;
    }

    if pkt.event_type == "join" {
        let student = ConnectedStudent {
            uuid: pkt.uuid.clone(),
            name: if pkt.name.is_empty() {
                "Unknown".into()
            } else {
                pkt.name.clone()
            },
            avatar: if pkt.avatar.is_empty() {
                "🐼".into()
            } else {
                pkt.avatar.clone()
            },
        };
        if let Ok(mut guard) = clients.lock() {
            if let Some(entry) = guard.get_mut(&client_id) {
                entry.student = Some(student);
            }
        }
        broadcast_students_list(clients, app);
        return;
    }

    // Ignore host-privileged event types if spoofed by a student peer
    if matches!(
        pkt.event_type.as_str(),
        "live_code"
            | "hide_live_code"
            | "terminal_output"
            | "project_bundle"
            | "collaborative_mode"
            | "request_code_stream"
            | "students_list"
    ) {
        return;
    }

    pkt.is_mine = false;
    if pkt.event_type == "chat" {
        if pkt.timestamp.is_none() {
            pkt.timestamp = Some(current_epoch_ms());
        }
        let _ = save_chat_message(project_path, room_code, &pkt);
        broadcast_to_clients(clients, &format!("{trimmed}\n"), Some(client_id));
    } else if pkt.event_type == "peer_cursor" {
        broadcast_to_clients(clients, &format!("{trimmed}\n"), Some(client_id));
    }

    let _ = app.emit("classroom:event", pkt);
}

fn spawn_host_ws_client_handler(
    client_id: u64,
    stream: TcpStream,
    clients: Arc<Mutex<HashMap<u64, ClientEntry>>>,
    app: AppHandle,
    room_code: String,
    project_path: String,
    shutdown_rx: watch::Receiver<bool>,
) {
    tauri::async_runtime::spawn(async move {
        let Ok(ws_stream) =
            tokio_tungstenite::accept_async_with_config(stream, Some(classroom_ws_config())).await
        else {
            return;
        };

        let (tx, mut rx) = mpsc::unbounded_channel::<Arc<String>>();
        if let Ok(mut guard) = clients.lock() {
            guard.insert(client_id, ClientEntry { tx, student: None });
        }

        let (mut ws_write, mut ws_read) = ws_stream.split();
        let (peer_closed_tx, mut peer_closed_rx) = watch::channel(false);

        let mut write_shutdown = shutdown_rx.clone();
        let peer_closed_for_writer = peer_closed_tx.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = write_shutdown.changed() => {
                        if *write_shutdown.borrow() {
                            break;
                        }
                    }
                    msg = rx.recv() => {
                        match msg {
                            Some(wire) => {
                                if ws_write.send(WsMessage::Text(wire.as_str().into())).await.is_err() {
                                    let _ = peer_closed_for_writer.send(true);
                                    break;
                                }
                            }
                            None => break,
                        }
                    }
                }
            }
        });

        let mut read_shutdown = shutdown_rx;
        loop {
            tokio::select! {
                _ = read_shutdown.changed() => {
                    if *read_shutdown.borrow() {
                        break;
                    }
                }
                _ = peer_closed_rx.changed() => {
                    if *peer_closed_rx.borrow() {
                        break;
                    }
                }
                res = tokio::time::timeout(
                    Duration::from_secs(PEER_IDLE_TIMEOUT_SECS),
                    ws_read.next(),
                ) => {
                    match res {
                        Ok(Some(Ok(WsMessage::Text(text)))) => {
                            handle_host_incoming_line(
                                client_id,
                                text.as_str(),
                                &clients,
                                &app,
                                &room_code,
                                &project_path,
                            );
                        }
                        Ok(Some(Ok(WsMessage::Ping(_)))) | Ok(Some(Ok(WsMessage::Pong(_)))) => {}
                        _ => break,
                    }
                }
            }
        }

        let _ = peer_closed_tx.send(true);
        if let Ok(mut guard) = clients.lock() {
            guard.remove(&client_id);
        }
        broadcast_students_list(&clients, &app);
    });
}

#[allow(clippy::too_many_arguments)]
fn spawn_student_connection_loop(
    initial_stream: TcpStream,
    initial_rx: mpsc::UnboundedReceiver<String>,
    target_addr: SocketAddr,
    join_wire: String,
    shared_outbound: Arc<Mutex<mpsc::UnboundedSender<String>>>,
    mut shutdown_rx: watch::Receiver<bool>,
    app: AppHandle,
    my_uuid: String,
    bcast_flag: Arc<AtomicBool>,
    room_code: String,
    project_path: String,
) {
    tauri::async_runtime::spawn(async move {
        let mut current_stream = Some(initial_stream);
        let mut current_rx = Some(initial_rx);
        let backoff_ms = [1500u64, 3000, 5000];

        loop {
            let stream = match current_stream.take() {
                Some(s) => s,
                None => {
                    let mut reconnected = None;
                    for (idx, delay) in backoff_ms.iter().enumerate() {
                        if *shutdown_rx.borrow() {
                            return;
                        }
                        let _ = app.emit("classroom:reconnecting", idx + 1);
                        tokio::select! {
                            _ = shutdown_rx.changed() => {
                                if *shutdown_rx.borrow() {
                                    return;
                                }
                            }
                            _ = tokio::time::sleep(Duration::from_millis(*delay)) => {}
                        }
                        if let Ok(Ok(s)) =
                            tokio::time::timeout(Duration::from_secs(4), TcpStream::connect(target_addr)).await
                        {
                            reconnected = Some(s);
                            break;
                        }
                    }

                    match reconnected {
                        Some(s) => {
                            let (new_tx, new_rx) = mpsc::unbounded_channel::<String>();
                            let _ = new_tx.send(join_wire.clone());
                            if let Ok(mut guard) = shared_outbound.lock() {
                                *guard = new_tx;
                            }
                            current_rx = Some(new_rx);
                            let _ = app.emit("classroom:reconnected", ());
                            s
                        }
                        None => {
                            let _ = app.emit("classroom:disconnected", ());
                            return;
                        }
                    }
                }
            };

            let mut outbound_rx = match current_rx.take() {
                Some(rx) => rx,
                None => return,
            };

            let (read_half, mut write_half) = stream.into_split();
            let (conn_stop_tx, mut conn_stop_rx) = watch::channel(false);
            let mut write_shutdown = shutdown_rx.clone();

            let writer_task = tauri::async_runtime::spawn(async move {
                loop {
                    tokio::select! {
                        _ = write_shutdown.changed() => {
                            if *write_shutdown.borrow() {
                                break;
                            }
                        }
                        _ = conn_stop_rx.changed() => {
                            if *conn_stop_rx.borrow() {
                                break;
                            }
                        }
                        maybe_line = outbound_rx.recv() => {
                            match maybe_line {
                                Some(line) => {
                                    if write_half.write_all(line.as_bytes()).await.is_err() {
                                        break;
                                    }
                                }
                                None => break,
                            }
                        }
                    }
                }
            });

            let mut reader = BufReader::new(read_half);
            let mut ended_by_shutdown = false;

            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            ended_by_shutdown = true;
                            break;
                        }
                    }
                    res = tokio::time::timeout(
                        Duration::from_secs(PEER_IDLE_TIMEOUT_SECS),
                        read_bounded_line(&mut reader, MAX_CLASSROOM_LINE_BYTES),
                    ) => {
                        let line = match res {
                            Ok(Ok(Some(l))) => l,
                            _ => break,
                        };
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Ok(mut pkt) = serde_json::from_str::<ClassroomPacket>(trimmed) else {
                            continue;
                        };
                        if pkt.event_type == "ping" {
                            if let Ok(tx) = shared_outbound.lock() {
                                let _ = tx.send("{\"eventType\":\"pong\",\"uuid\":\"\",\"name\":\"\",\"avatar\":\"\",\"text\":\"\",\"isMine\":true}\n".into());
                            }
                            continue;
                        }
                        if pkt.event_type == "pong" {
                            continue;
                        }

                        pkt.is_mine = false;
                        match pkt.event_type.as_str() {
                            "students_list" => {
                                if let Some(list) = pkt.students {
                                    let _ = app.emit("classroom:students", list);
                                }
                            }
                            "request_code_stream" => {
                                if pkt.uuid == my_uuid {
                                    let should_stream = pkt.text == "true";
                                    bcast_flag.store(should_stream, Ordering::Relaxed);
                                }
                                let _ = app.emit("classroom:event", pkt);
                            }
                            "chat" => {
                                if pkt.timestamp.is_none() {
                                    pkt.timestamp = Some(current_epoch_ms());
                                }
                                let _ = save_chat_message(&project_path, &room_code, &pkt);
                                let _ = app.emit("classroom:event", pkt);
                            }
                            _ => {
                                let _ = app.emit("classroom:event", pkt);
                            }
                        }
                    }
                }
            }

            let _ = conn_stop_tx.send(true);
            writer_task.abort();

            if ended_by_shutdown {
                return;
            }
        }
    });
}

fn send_stream_request_packet(active: &ActiveSession, target_uuid: &str, enable: bool) {
    let pkt = ClassroomPacket {
        uuid: target_uuid.to_string(),
        name: active.identity.name.clone(),
        avatar: active.identity.avatar.clone(),
        text: if enable { "true" } else { "false" }.to_string(),
        file_name: None,
        file_base64: None,
        is_mine: false,
        event_type: "request_code_stream".to_string(),
        selection_start: None,
        selection_end: None,
        selection_start_line: None,
        selection_start_column: None,
        selection_end_line: None,
        selection_end_column: None,
        timestamp: Some(current_epoch_ms()),
        students: None,
    };

    if let Ok(json) = serde_json::to_string(&pkt) {
        broadcast_to_clients(&active.clients, &format!("{json}\n"), None);
    }
}

fn broadcast_to_clients(
    clients: &Arc<Mutex<HashMap<u64, ClientEntry>>>,
    wire: &str,
    exclude_client_id: Option<u64>,
) {
    let shared = Arc::new(wire.to_string());
    if let Ok(guard) = clients.lock() {
        for (id, entry) in guard.iter() {
            if exclude_client_id == Some(*id) {
                continue;
            }
            let _ = entry.tx.send(Arc::clone(&shared));
        }
    }
}

fn broadcast_students_list(
    clients: &Arc<Mutex<HashMap<u64, ClientEntry>>>,
    app: &AppHandle,
) {
    let students: Vec<ConnectedStudent> = clients
        .lock()
        .map(|guard| {
            guard
                .values()
                .filter_map(|e| e.student.clone())
                .collect()
        })
        .unwrap_or_default();

    let pkt = ClassroomPacket {
        uuid: String::new(),
        name: String::new(),
        avatar: String::new(),
        text: String::new(),
        file_name: None,
        file_base64: None,
        is_mine: false,
        event_type: "students_list".to_string(),
        selection_start: None,
        selection_end: None,
        selection_start_line: None,
        selection_start_column: None,
        selection_end_line: None,
        selection_end_column: None,
        timestamp: None,
        students: Some(students.clone()),
    };

    if let Ok(json) = serde_json::to_string(&pkt) {
        broadcast_to_clients(clients, &format!("{json}\n"), None);
    }
    let _ = app.emit("classroom:students", students);
}

fn spawn_host_client_handler(
    client_id: u64,
    stream: TcpStream,
    clients: Arc<Mutex<HashMap<u64, ClientEntry>>>,
    app: AppHandle,
    room_code: String,
    project_path: String,
    shutdown_rx: watch::Receiver<bool>,
) {
    let (tx, mut rx) = mpsc::unbounded_channel::<Arc<String>>();
    if let Ok(mut guard) = clients.lock() {
        guard.insert(client_id, ClientEntry { tx, student: None });
    }

    let (read_half, mut write_half) = stream.into_split();
    let (peer_closed_tx, mut peer_closed_rx) = watch::channel(false);

    let mut write_shutdown = shutdown_rx.clone();
    let peer_closed_for_writer = peer_closed_tx.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                _ = write_shutdown.changed() => {
                    if *write_shutdown.borrow() {
                        break;
                    }
                }
                msg = rx.recv() => {
                    match msg {
                        Some(wire) => {
                            if write_half.write_all(wire.as_bytes()).await.is_err() {
                                let _ = peer_closed_for_writer.send(true);
                                break;
                            }
                        }
                        None => break,
                    }
                }
            }
        }
    });

    let mut read_shutdown = shutdown_rx;
    tauri::async_runtime::spawn(async move {
        let mut reader = BufReader::new(read_half);

        loop {
            tokio::select! {
                _ = read_shutdown.changed() => {
                    if *read_shutdown.borrow() {
                        break;
                    }
                }
                _ = peer_closed_rx.changed() => {
                    if *peer_closed_rx.borrow() {
                        break;
                    }
                }
                res = tokio::time::timeout(
                    Duration::from_secs(PEER_IDLE_TIMEOUT_SECS),
                    read_bounded_line(&mut reader, MAX_CLASSROOM_LINE_BYTES),
                ) => {
                    let line = match res {
                        Ok(Ok(Some(l))) => l,
                        _ => break,
                    };
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    let Ok(mut pkt) = serde_json::from_str::<ClassroomPacket>(trimmed) else {
                        continue;
                    };

                    if pkt.event_type == "ping" || pkt.event_type == "pong" {
                        continue;
                    }

                    if pkt.event_type == "join" {
                        let student = ConnectedStudent {
                            uuid: pkt.uuid.clone(),
                            name: if pkt.name.is_empty() { "Unknown".into() } else { pkt.name.clone() },
                            avatar: if pkt.avatar.is_empty() { "🐼".into() } else { pkt.avatar.clone() },
                        };
                        if let Ok(mut guard) = clients.lock() {
                            if let Some(entry) = guard.get_mut(&client_id) {
                                entry.student = Some(student);
                            }
                        }
                        broadcast_students_list(&clients, &app);
                        continue;
                    }

                    // Ignore host-privileged event types if spoofed by a student peer
                    if matches!(
                        pkt.event_type.as_str(),
                        "live_code"
                            | "hide_live_code"
                            | "terminal_output"
                            | "project_bundle"
                            | "collaborative_mode"
                            | "request_code_stream"
                            | "students_list"
                    ) {
                        continue;
                    }

                    pkt.is_mine = false;
                    if pkt.event_type == "chat" {
                        if pkt.timestamp.is_none() {
                            pkt.timestamp = Some(current_epoch_ms());
                        }
                        let _ = save_chat_message(&project_path, &room_code, &pkt);
                        // Relay chat to all other connected students
                        broadcast_to_clients(&clients, &format!("{trimmed}\n"), Some(client_id));
                    } else if pkt.event_type == "peer_cursor" {
                        broadcast_to_clients(&clients, &format!("{trimmed}\n"), Some(client_id));
                    }

                    let _ = app.emit("classroom:event", pkt);
                }
            }
        }

        let _ = peer_closed_tx.send(true);
        if let Ok(mut guard) = clients.lock() {
            guard.remove(&client_id);
        }
        broadcast_students_list(&clients, &app);
    });
}

fn spawn_udp_responder(room_code: String, tcp_port: u16, mut shutdown_rx: watch::Receiver<bool>) {
    tauri::async_runtime::spawn(async move {
        let Ok(socket) = UdpSocket::bind(SocketAddr::new(
            IpAddr::V4(Ipv4Addr::UNSPECIFIED),
            UDP_DISCOVERY_PORT,
        ))
        .await
        else {
            return;
        };

        let _ = socket.set_broadcast(true);
        let expected_prefix = format!("FIND:{}", room_code.to_ascii_uppercase());
        let reply = format!("FOUND:{tcp_port}");
        let mut buf = [0u8; 512];

        loop {
            tokio::select! {
                _ = shutdown_rx.changed() => {
                    if *shutdown_rx.borrow() {
                        break;
                    }
                }
                recv = socket.recv_from(&mut buf) => {
                    if let Ok((len, peer)) = recv {
                        let msg = String::from_utf8_lossy(&buf[..len]).trim().to_ascii_uppercase();
                        if msg == expected_prefix {
                            let _ = socket.send_to(reply.as_bytes(), peer).await;
                        }
                    }
                }
            }
        }
    });
}

/// Discovers a custom-named room on the LAN via UDP broadcast on port 45222
/// (4 probes at 200ms intervals, 2s total timeout — exact Flutter & VSCode parity).
pub async fn discover_custom_room_udp(room_code: &str) -> AppResult<(IpAddr, u16)> {
    let socket = UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|e| AppError::InvalidInput(format!("Gagal membuka soket UDP: {e}")))?;
    socket
        .set_broadcast(true)
        .map_err(|e| AppError::InvalidInput(format!("Gagal mengaktifkan UDP broadcast: {e}")))?;

    let probe = format!("FIND:{room_code}");
    let broadcast_target = SocketAddr::new(IpAddr::V4(Ipv4Addr::BROADCAST), UDP_DISCOVERY_PORT);

    let mut buf = [0u8; 256];
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);

    for attempt in 0..4 {
        let _ = socket.send_to(probe.as_bytes(), broadcast_target).await;
        let slice_end = if attempt < 3 {
            tokio::time::Instant::now() + Duration::from_millis(200)
        } else {
            deadline
        };
        let wait_until = slice_end.min(deadline);

        loop {
            let now = tokio::time::Instant::now();
            if now >= wait_until {
                break;
            }
            match tokio::time::timeout(wait_until - now, socket.recv_from(&mut buf)).await {
                Ok(Ok((len, peer))) => {
                    let reply = String::from_utf8_lossy(&buf[..len]).trim().to_string();
                    if let Some(port_str) = reply.strip_prefix("FOUND:") {
                        if let Ok(port) = port_str.trim().parse::<u16>() {
                            return Ok((peer.ip(), port));
                        }
                    }
                }
                _ => break,
            }
        }
    }

    Err(AppError::InvalidInput(format!(
        "Room '{room_code}' tidak ditemukan di jaringan lokal (pastikan satu Wi-Fi/LAN dengan Host)."
    )))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[tokio::test]
    async fn tcp_newline_json_handshake_matches_vscode_and_flutter_protocol() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let code = encode_room_code(Ipv4Addr::LOCALHOST, port);
        let (decoded_ip, decoded_port) = decode_room_code(&code).unwrap();
        assert_eq!(decoded_ip, Ipv4Addr::LOCALHOST);
        assert_eq!(decoded_port, port);

        let server_task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let (r, mut w) = stream.into_split();
            let mut reader = BufReader::new(r);
            let mut line = String::new();
            reader.read_line(&mut line).await.unwrap();
            let pkt: ClassroomPacket = serde_json::from_str(line.trim()).unwrap();
            assert_eq!(pkt.event_type, "join");
            assert_eq!(pkt.name, "Siswa 1");

            let reply = ClassroomPacket {
                uuid: String::new(),
                name: String::new(),
                avatar: String::new(),
                text: String::new(),
                file_name: None,
                file_base64: None,
                is_mine: false,
                event_type: "students_list".into(),
                selection_start: None,
                selection_end: None,
                selection_start_line: None,
                selection_start_column: None,
                selection_end_line: None,
                selection_end_column: None,
                timestamp: None,
                students: Some(vec![ConnectedStudent {
                    uuid: pkt.uuid,
                    name: pkt.name,
                    avatar: pkt.avatar,
                }]),
            };
            let wire = format!("{}\n", serde_json::to_string(&reply).unwrap());
            w.write_all(wire.as_bytes()).await.unwrap();
        });

        let client = TcpStream::connect((decoded_ip, decoded_port))
            .await
            .unwrap();
        let (r, mut w) = client.into_split();
        let join = ClassroomPacket {
            uuid: "stu-1".into(),
            name: "Siswa 1".into(),
            avatar: "Siswa 1".into(),
            text: String::new(),
            file_name: None,
            file_base64: None,
            is_mine: true,
            event_type: "join".into(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(1234),
            students: None,
        };
        w.write_all(format!("{}\n", serde_json::to_string(&join).unwrap()).as_bytes())
            .await
            .unwrap();

        let mut reader = BufReader::new(r);
        let mut resp = String::new();
        reader.read_line(&mut resp).await.unwrap();
        let list_pkt: ClassroomPacket = serde_json::from_str(resp.trim()).unwrap();
        assert_eq!(list_pkt.event_type, "students_list");
        assert_eq!(list_pkt.students.unwrap().len(), 1);

        server_task.await.unwrap();
    }
}
