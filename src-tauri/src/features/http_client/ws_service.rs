use std::sync::Mutex;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::Message;

use crate::core::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsMessageEvent {
    pub direction: String,
    pub text: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsStatusEvent {
    pub status: String,
    pub message: Option<String>,
}

struct ActiveWsSession {
    outbound_tx: mpsc::UnboundedSender<String>,
    shutdown_tx: watch::Sender<bool>,
}

pub struct WsClientState {
    session: Mutex<Option<ActiveWsSession>>,
}

impl Default for WsClientState {
    fn default() -> Self {
        Self::new()
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl WsClientState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    pub fn disconnect(&self) {
        if let Ok(mut guard) = self.session.lock() {
            if let Some(active) = guard.take() {
                let _ = active.shutdown_tx.send(true);
            }
        }
    }

    pub async fn connect(&self, app: AppHandle, url: String) -> AppResult<()> {
        let trimmed = url.trim().to_string();
        if !(trimmed.starts_with("ws://") || trimmed.starts_with("wss://")) {
            return Err(AppError::InvalidInput(
                "URL WebSocket harus diawali ws:// atau wss://".into(),
            ));
        }

        self.disconnect();

        let (ws_stream, _) = tokio::time::timeout(
            Duration::from_secs(10),
            tokio_tungstenite::connect_async(&trimmed),
        )
        .await
        .map_err(|_| AppError::ExecutionFailed("Timeout koneksi WebSocket (10 detik).".into()))?
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal terhubung ke WebSocket: {e}")))?;

        let (mut write_half, mut read_half) = ws_stream.split();
        let (outbound_tx, mut outbound_rx) = mpsc::unbounded_channel::<String>();
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        let _ = app.emit(
            "http:ws:status",
            WsStatusEvent {
                status: "connected".into(),
                message: Some(format!("Terhubung ke {trimmed}")),
            },
        );

        let mut write_shutdown = shutdown_rx.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = write_shutdown.changed() => {
                        if *write_shutdown.borrow() {
                            let _ = write_half.send(Message::Close(None)).await;
                            break;
                        }
                    }
                    maybe_text = outbound_rx.recv() => {
                        match maybe_text {
                            Some(text) => {
                                if write_half.send(Message::Text(text.into())).await.is_err() {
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
        let reader_stop_tx = shutdown_tx.clone();
        let app_for_read = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = read_shutdown.changed() => {
                        if *read_shutdown.borrow() {
                            break;
                        }
                    }
                    next_msg = read_half.next() => {
                        match next_msg {
                            Some(Ok(Message::Text(text))) => {
                                let _ = app_for_read.emit(
                                    "http:ws:message",
                                    WsMessageEvent {
                                        direction: "in".into(),
                                        text: text.to_string(),
                                        timestamp: now_ms(),
                                    },
                                );
                            }
                            Some(Ok(Message::Binary(bytes))) => {
                                let _ = app_for_read.emit(
                                    "http:ws:message",
                                    WsMessageEvent {
                                        direction: "in".into(),
                                        text: format!("<Binary {} bytes>", bytes.len()),
                                        timestamp: now_ms(),
                                    },
                                );
                            }
                            Some(Ok(Message::Close(_))) | None => {
                                let _ = reader_stop_tx.send(true);
                                let _ = app_for_read.emit(
                                    "http:ws:status",
                                    WsStatusEvent {
                                        status: "disconnected".into(),
                                        message: Some("Koneksi WebSocket ditutup.".into()),
                                    },
                                );
                                break;
                            }
                            Some(Err(err)) => {
                                let _ = reader_stop_tx.send(true);
                                let _ = app_for_read.emit(
                                    "http:ws:status",
                                    WsStatusEvent {
                                        status: "disconnected".into(),
                                        message: Some(format!("WebSocket error: {err}")),
                                    },
                                );
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }
        });

        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(ActiveWsSession {
                outbound_tx,
                shutdown_tx,
            });
        }

        Ok(())
    }

    pub fn send(&self, text: String) -> AppResult<()> {
        let guard = self
            .session
            .lock()
            .map_err(|_| AppError::Internal("WebSocket state lock error".into()))?;
        let active = guard
            .as_ref()
            .ok_or_else(|| AppError::InvalidInput("WebSocket belum terhubung.".into()))?;
        active
            .outbound_tx
            .send(text)
            .map_err(|_| AppError::ExecutionFailed("Gagal mengirim pesan WebSocket.".into()))
    }
}
