use std::collections::VecDeque;
use std::fs;
use std::net::TcpListener as StdTcpListener;
use std::path::PathBuf;
#[cfg(target_os = "android")]
use std::path::Path;
use std::sync::atomic::{AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager};
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::core::error::{AppError, AppResult};
use crate::features::classroom::room_code::detect_best_local_ipv4;
use crate::features::mysql_server::models::{
    MysqlQueryLogEntry, MysqlServerConfig, MysqlServerStatus, MysqlUpdateConfigRequest,
    DEFAULT_MYSQL_HOST, DEFAULT_MYSQL_VERSION, LAN_MYSQL_BIND_HOST,
};
use crate::features::mysql_server::protocol::{handle_client_connection, ConnectionContext};
use crate::features::mysql_server::sql_engine::{ensure_default_database, list_databases_in_dir};

const CONFIG_FILE_NAME: &str = "mysql_server_config.json";
const MAX_QUERY_LOGS: usize = 100;

struct RunningServer {
    shutdown_tx: watch::Sender<bool>,
    task: JoinHandle<()>,
    bound_port: u16,
}

struct InnerState {
    config: Option<MysqlServerConfig>,
    running: Option<RunningServer>,
    last_error: Option<String>,
}

pub struct MysqlServerState {
    inner: Mutex<InnerState>,
    active_connections: Arc<AtomicUsize>,
    next_conn_id: Arc<AtomicU32>,
    log_seq: Arc<AtomicU64>,
    logs: Arc<Mutex<VecDeque<MysqlQueryLogEntry>>>,
}

impl Default for MysqlServerState {
    fn default() -> Self {
        Self::new()
    }
}

impl MysqlServerState {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(InnerState {
                config: None,
                running: None,
                last_error: None,
            }),
            active_connections: Arc::new(AtomicUsize::new(0)),
            next_conn_id: Arc::new(AtomicU32::new(1)),
            log_seq: Arc::new(AtomicU64::new(0)),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_QUERY_LOGS))),
        }
    }

    pub fn config_path(app: &AppHandle) -> PathBuf {
        app.path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir())
            .join(CONFIG_FILE_NAME)
    }

    pub fn resolve_data_dir(app: &AppHandle) -> PathBuf {
        #[cfg(target_os = "android")]
        {
            let ext_docs = std::env::var("RPL_ANDROID_EXTERNAL_DOCS_DIR")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("/storage/emulated/0/Documents"));
            let shared_mysql = ext_docs.join("RPLProjects").join(".mysql");
            if is_writable_dir(&shared_mysql) {
                return shared_mysql;
            }
        }

        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| std::env::temp_dir())
            .join("mysql_data");
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn load_config(&self, app: &AppHandle) -> MysqlServerConfig {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref cfg) = guard.config {
            return cfg.clone();
        }
        let path = Self::config_path(app);
        let parsed = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<MysqlServerConfig>(&raw).ok())
            .unwrap_or_default();
        guard.config = Some(parsed.clone());
        parsed
    }

    fn save_config(&self, app: &AppHandle, cfg: &MysqlServerConfig) -> AppResult<()> {
        let path = Self::config_path(app);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(cfg)
            .map_err(|e| AppError::Internal(format!("Gagal serialize konfigurasi MySQL: {e}")))?;
        fs::write(&path, json)?;
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.config = Some(cfg.clone());
        Ok(())
    }

    pub fn is_enabled(&self, app: &AppHandle) -> bool {
        self.load_config(app).enabled
    }

    pub fn get_status(&self, app: &AppHandle) -> MysqlServerStatus {
        let cfg = self.load_config(app);
        let data_dir = Self::resolve_data_dir(app);
        if cfg.enabled {
            ensure_default_database(&data_dir);
        }
        let databases = list_databases_in_dir(&data_dir);

        let (running, bound_port, last_error) = {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let is_running = guard.running.is_some();
            let port = guard
                .running
                .as_ref()
                .map(|r| r.bound_port)
                .unwrap_or(cfg.port);
            (is_running, port, guard.last_error.clone())
        };

        let bind_host = bind_host_for(cfg.allow_lan);
        let (port_conflict, suggested_port) = if running {
            (false, None)
        } else if !is_port_available(bind_host, cfg.port) {
            (true, find_available_port(bind_host, cfg.port))
        } else {
            (false, None)
        };

        let logs_vec = self
            .logs
            .lock()
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default();

        let lan_ip = if cfg.enabled { detect_lan_ipv4() } else { None };

        MysqlServerStatus {
            enabled: cfg.enabled,
            running,
            host: cfg.host,
            port: bound_port,
            username: cfg.username,
            password: cfg.password,
            auto_start: cfg.auto_start,
            allow_lan: cfg.allow_lan,
            lan_ip,
            data_dir: data_dir.to_string_lossy().to_string(),
            version: DEFAULT_MYSQL_VERSION.to_string(),
            databases,
            active_connections: self.active_connections.load(Ordering::SeqCst),
            port_conflict,
            suggested_port,
            last_error,
            logs: logs_vec,
        }
    }

    fn emit_status(&self, app: &AppHandle) {
        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
    }

    pub async fn set_enabled(&self, app: &AppHandle, enabled: bool) -> AppResult<MysqlServerStatus> {
        let mut cfg = self.load_config(app);
        cfg.enabled = enabled;
        self.save_config(app, &cfg)?;

        if enabled {
            let data_dir = Self::resolve_data_dir(app);
            ensure_default_database(&data_dir);
        } else {
            self.stop_sync();
        }

        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub async fn start(&self, app: &AppHandle) -> AppResult<MysqlServerStatus> {
        let cfg = self.load_config(app);
        if !cfg.enabled {
            return Err(AppError::InvalidInput(
                "Aktifkan MySQL Server terlebih dahulu melalui Pengelola Runtime.".into(),
            ));
        }

        {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if guard.running.is_some() {
                drop(guard);
                return Ok(self.get_status(app));
            }
        }

        let data_dir = Self::resolve_data_dir(app);
        ensure_default_database(&data_dir);

        let bind_host = bind_host_for(cfg.allow_lan);
        let bind_addr = format!("{bind_host}:{}", cfg.port);
        let listener = match TcpListener::bind(&bind_addr).await {
            Ok(l) => l,
            Err(err) => {
                let suggested = find_available_port(bind_host, cfg.port);
                let msg = if let Some(alt) = suggested {
                    format!(
                        "Port {} sudah digunakan aplikasi lain (mis. XAMPP/MariaDB). Gunakan port {} atau hentikan server lain.",
                        cfg.port, alt
                    )
                } else {
                    format!("Gagal membuka port {}: {err}", cfg.port)
                };
                if let Ok(mut guard) = self.inner.lock() {
                    guard.last_error = Some(msg.clone());
                }
                self.emit_status(app);
                return Err(AppError::ExecutionFailed(msg));
            }
        };

        let bound_port = listener.local_addr().map(|a| a.port()).unwrap_or(cfg.port);
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        let logs_ref = Arc::clone(&self.logs);
        let app_for_log = app.clone();
        let on_query_log = Arc::new(move |entry: MysqlQueryLogEntry| {
            if let Ok(mut q) = logs_ref.lock() {
                q.push_front(entry.clone());
                while q.len() > MAX_QUERY_LOGS {
                    q.pop_back();
                }
            }
            let _ = app_for_log.emit("mysql:queryLog", &entry);
        });

        let ctx = ConnectionContext {
            data_dir,
            expected_username: cfg.username.clone(),
            expected_password: cfg.password.clone(),
            active_connections: Arc::clone(&self.active_connections),
            log_seq: Arc::clone(&self.log_seq),
            on_query_log,
        };
        let next_id = Arc::clone(&self.next_conn_id);

        let task = tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    changed = shutdown_rx.changed() => {
                        if changed.is_err() || *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _peer)) => {
                                let conn_id = next_id.fetch_add(1, Ordering::SeqCst);
                                let conn_ctx = ctx.clone();
                                tokio::spawn(async move {
                                    handle_client_connection(stream, conn_id, conn_ctx).await;
                                });
                            }
                            Err(_) => {
                                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                            }
                        }
                    }
                }
            }
        });

        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.last_error = None;
            guard.running = Some(RunningServer {
                shutdown_tx,
                task,
                bound_port,
            });
        }

        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub fn stop_sync(&self) {
        let running = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.running.take()
        };
        if let Some(srv) = running {
            let _ = srv.shutdown_tx.send(true);
            srv.task.abort();
        }
    }

    pub async fn stop(&self, app: &AppHandle) -> AppResult<MysqlServerStatus> {
        let running = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.last_error = None;
            guard.running.take()
        };
        if let Some(srv) = running {
            let _ = srv.shutdown_tx.send(true);
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), srv.task).await;
        }
        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub async fn restart(&self, app: &AppHandle) -> AppResult<MysqlServerStatus> {
        let _ = self.stop(app).await;
        self.start(app).await
    }

    pub async fn update_config(
        &self,
        app: &AppHandle,
        req: MysqlUpdateConfigRequest,
    ) -> AppResult<MysqlServerStatus> {
        let username = req.username.trim().to_string();
        if username.is_empty() || username.len() > 64 {
            return Err(AppError::InvalidInput(
                "Username MySQL tidak boleh kosong (maksimal 64 karakter).".into(),
            ));
        }
        if req.port < 1024 {
            return Err(AppError::InvalidInput(
                "Port MySQL harus di antara 1024 sampai 65535.".into(),
            ));
        }

        let was_running = {
            let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.running.is_some()
        };

        let mut cfg = self.load_config(app);
        cfg.host = DEFAULT_MYSQL_HOST.to_string();
        cfg.username = username;
        cfg.password = req.password;
        cfg.port = req.port;
        cfg.auto_start = req.auto_start;
        cfg.allow_lan = req.allow_lan;

        self.save_config(app, &cfg)?;
        if let Ok(mut guard) = self.inner.lock() {
            guard.last_error = None;
        }

        if was_running && cfg.enabled {
            return self.restart(app).await;
        }

        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub fn clear_logs(&self, app: &AppHandle) -> MysqlServerStatus {
        if let Ok(mut q) = self.logs.lock() {
            q.clear();
        }
        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        status
    }
}

#[cfg(target_os = "android")]
fn is_writable_dir(dir: &Path) -> bool {
    if !dir.exists() && fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".rpl_probe");
    match fs::write(&probe, b"ok") {
        Ok(()) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn bind_host_for(allow_lan: bool) -> &'static str {
    if allow_lan {
        LAN_MYSQL_BIND_HOST
    } else {
        DEFAULT_MYSQL_HOST
    }
}

fn detect_lan_ipv4() -> Option<String> {
    let ip = detect_best_local_ipv4();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip.to_string())
    }
}

fn is_port_available(host: &str, port: u16) -> bool {
    StdTcpListener::bind((host, port)).is_ok()
}

fn find_available_port(host: &str, start_port: u16) -> Option<u16> {
    let base = start_port.saturating_add(1).max(1024);
    for offset in 0..30u16 {
        let candidate = base.saturating_add(offset);
        if candidate >= 1024 && is_port_available(host, candidate) {
            return Some(candidate);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use mysql_async::prelude::*;
    use mysql_async::{Conn, OptsBuilder};

    async fn spawn_test_mysql_server(
        data_dir: PathBuf,
        user: &str,
        pass: &str,
    ) -> (u16, watch::Sender<bool>, tokio::task::JoinHandle<()>) {
        ensure_default_database(&data_dir);
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().unwrap().port();
        let (tx, mut rx) = watch::channel(false);

        let ctx = ConnectionContext {
            data_dir,
            expected_username: user.to_string(),
            expected_password: pass.to_string(),
            active_connections: Arc::new(AtomicUsize::new(0)),
            log_seq: Arc::new(AtomicU64::new(0)),
            on_query_log: Arc::new(|_| {}),
        };
        let next_id = Arc::new(AtomicU32::new(1));

        let handle = tokio::spawn(async move {
            loop {
                tokio::select! {
                    changed = rx.changed() => {
                        if changed.is_err() || *rx.borrow() {
                            break;
                        }
                    }
                    Ok((stream, _)) = listener.accept() => {
                        let cid = next_id.fetch_add(1, Ordering::SeqCst);
                        let c = ctx.clone();
                        tokio::spawn(async move {
                            handle_client_connection(stream, cid, c).await;
                        });
                    }
                }
            }
        });

        (port, tx, handle)
    }

    #[tokio::test]
    async fn embedded_mysql_server_works_end_to_end_with_mysql_async() {
        let tmp = std::env::temp_dir().join(format!(
            "rpl_embedded_mysql_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();

        let (port, shutdown_tx, handle) =
            spawn_test_mysql_server(tmp.clone(), "root", "rahasia123").await;

        // 1. Wrong password must be rejected
        let bad_opts = OptsBuilder::default()
            .ip_or_hostname("127.0.0.1")
            .tcp_port(port)
            .user(Some("root"))
            .pass(Some("salah"));
        assert!(Conn::new(bad_opts).await.is_err());

        // 2. Correct password connects cleanly
        let opts = OptsBuilder::default()
            .ip_or_hostname("127.0.0.1")
            .tcp_port(port)
            .user(Some("root"))
            .pass(Some("rahasia123"));
        let mut conn = Conn::new(opts).await.expect("mysql_async connect");

        // 3. SHOW DATABASES includes starter DB
        let dbs: Vec<String> = conn.query("SHOW DATABASES").await.expect("show dbs");
        assert!(dbs.contains(&"rpl_studio".to_string()));

        // 4. CREATE DATABASE + USE
        conn.query_drop("CREATE DATABASE sekolah_db")
            .await
            .expect("create db");
        conn.query_drop("USE sekolah_db").await.expect("use db");

        // 5. CREATE TABLE with MySQL syntax (INT AUTO_INCREMENT, VARCHAR, ENGINE, CHARSET)
        conn.query_drop(
            "CREATE TABLE `siswa` (
                `id` INT(11) UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `nama` VARCHAR(100) NOT NULL,
                `nilai` INT DEFAULT 0
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        )
        .await
        .expect("create table");

        // 6. SHOW TABLES + DESCRIBE (exact queries Database Manager runs)
        let tables: Vec<String> = conn
            .query("SHOW TABLES FROM `sekolah_db`")
            .await
            .expect("show tables");
        assert_eq!(tables, vec!["siswa".to_string()]);

        let desc_rows: Vec<mysql_async::Row> = conn
            .query("DESCRIBE `siswa`")
            .await
            .expect("describe table");
        assert_eq!(desc_rows.len(), 3);
        let id_field: String = desc_rows[0].get(0).unwrap();
        let id_key: String = desc_rows[0].get(3).unwrap();
        let id_extra: String = desc_rows[0].get(5).unwrap();
        assert_eq!(id_field, "id");
        assert_eq!(id_key, "PRI");
        assert_eq!(id_extra, "auto_increment");

        // 7. Prepared Statement INSERT (binary protocol COM_STMT_PREPARE + COM_STMT_EXECUTE)
        conn.exec_drop(
            "INSERT INTO `siswa` (`nama`, `nilai`) VALUES (?, ?)",
            ("Budi Santoso", 95i64),
        )
        .await
        .expect("prepared insert");
        assert_eq!(conn.affected_rows(), 1);
        assert_eq!(conn.last_insert_id(), Some(1));

        // 8. Prepared Statement SELECT (binary resultset)
        let selected: Vec<(i64, String, i64)> = conn
            .exec(
                "SELECT `id`, `nama`, `nilai` FROM `siswa` WHERE `nilai` >= ?",
                (90i64,),
            )
            .await
            .expect("prepared select");
        assert_eq!(selected, vec![(1, "Budi Santoso".to_string(), 95)]);

        // 9. ALTER TABLE CHANGE COLUMN (used by Database Manager Edit Table)
        conn.query_drop("ALTER TABLE `siswa` CHANGE COLUMN `nama` `nama_lengkap` VARCHAR(120) NOT NULL")
            .await
            .expect("alter table change column");
        let after_alter: Vec<(String, i64)> = conn
            .query("SELECT `nama_lengkap`, `nilai` FROM `siswa`")
            .await
            .expect("select after alter");
        assert_eq!(after_alter, vec![("Budi Santoso".to_string(), 95)]);

        // 10. Clean disconnect & shutdown
        let _ = conn.disconnect().await;
        let _ = shutdown_tx.send(true);
        let _ = handle.await;
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn bind_host_resolves_between_localhost_and_lan() {
        assert_eq!(bind_host_for(false), "127.0.0.1");
        assert_eq!(bind_host_for(true), "0.0.0.0");
    }
}
