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
    MysqlCreateUserRequest, MysqlQueryLogEntry, MysqlServerConfig, MysqlServerStatus,
    MysqlUpdateConfigRequest, MysqlUpdateUserRequest, DEFAULT_MYSQL_HOST, DEFAULT_MYSQL_VERSION,
    LAN_MYSQL_BIND_HOST,
};
use crate::features::mysql_server::protocol::{handle_client_connection, ConnectionContext};
use crate::features::mysql_server::sql_engine::{ensure_default_database, list_databases_in_dir};
use crate::features::mysql_server::users::UserStore;

const CONFIG_FILE_NAME: &str = "mysql_server_config.json";
const MAX_QUERY_LOGS: usize = 100;

struct RunningServer {
    shutdown_tx: watch::Sender<bool>,
    task: JoinHandle<()>,
    bound_port: u16,
}

struct InnerState {
    config: Option<MysqlServerConfig>,
    user_store: Option<Arc<UserStore>>,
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
                user_store: None,
                running: None,
                last_error: None,
            }),
            active_connections: Arc::new(AtomicUsize::new(0)),
            next_conn_id: Arc::new(AtomicU32::new(1)),
            log_seq: Arc::new(AtomicU64::new(0)),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_QUERY_LOGS))),
        }
    }

    fn get_or_init_user_store(&self, app: &AppHandle, cfg: &MysqlServerConfig) -> Arc<UserStore> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(ref store) = guard.user_store {
            return Arc::clone(store);
        }
        let data_dir = Self::resolve_data_dir(app);
        let store = Arc::new(UserStore::load_or_init(
            &data_dir,
            &cfg.username,
            &cfg.password,
        ));
        guard.user_store = Some(Arc::clone(&store));
        store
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
        let users = if cfg.enabled {
            self.get_or_init_user_store(app, &cfg).list_users()
        } else {
            Vec::new()
        };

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
            users,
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

        let user_store = self.get_or_init_user_store(app, &cfg);
        user_store.sync_primary_admin(&cfg.username, &cfg.password);

        let app_for_users = app.clone();
        let on_users_changed = Arc::new(move || {
            let status = app_for_users.state::<MysqlServerState>().get_status(&app_for_users);
            let _ = app_for_users.emit("mysql:statusChanged", &status);
        });

        let ctx = ConnectionContext {
            data_dir,
            user_store,
            active_connections: Arc::clone(&self.active_connections),
            log_seq: Arc::clone(&self.log_seq),
            on_query_log,
            on_users_changed,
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
                            Ok((stream, peer)) => {
                                let conn_id = next_id.fetch_add(1, Ordering::SeqCst);
                                let conn_ctx = ctx.clone();
                                tokio::spawn(async move {
                                    handle_client_connection(stream, peer, conn_id, conn_ctx).await;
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
        let user_store = self.get_or_init_user_store(app, &cfg);
        user_store.sync_primary_admin(&cfg.username, &cfg.password);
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

    pub fn create_user(
        &self,
        app: &AppHandle,
        req: MysqlCreateUserRequest,
    ) -> AppResult<MysqlServerStatus> {
        let cfg = self.load_config(app);
        let store = self.get_or_init_user_store(app, &cfg);
        store
            .create_user(&req.username, &req.host, &req.password, req.grants, false)
            .map_err(|(_, _, msg)| AppError::InvalidInput(msg))?;
        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub fn update_user(
        &self,
        app: &AppHandle,
        req: MysqlUpdateUserRequest,
    ) -> AppResult<MysqlServerStatus> {
        let cfg = self.load_config(app);
        let store = self.get_or_init_user_store(app, &cfg);
        store
            .update_user(&req.username, &req.host, req.password.as_deref(), req.grants)
            .map_err(|(_, _, msg)| AppError::InvalidInput(msg))?;
        let status = self.get_status(app);
        let _ = app.emit("mysql:statusChanged", &status);
        Ok(status)
    }

    pub fn delete_user(
        &self,
        app: &AppHandle,
        username: String,
        host: String,
    ) -> AppResult<MysqlServerStatus> {
        let cfg = self.load_config(app);
        let store = self.get_or_init_user_store(app, &cfg);
        store
            .drop_user(&username, &host, false)
            .map_err(|(_, _, msg)| AppError::InvalidInput(msg))?;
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

        let user_store = Arc::new(UserStore::load_or_init(&data_dir, user, pass));
        let ctx = ConnectionContext {
            data_dir,
            user_store,
            active_connections: Arc::new(AtomicUsize::new(0)),
            log_seq: Arc::new(AtomicU64::new(0)),
            on_query_log: Arc::new(|_| {}),
            on_users_changed: Arc::new(|| {}),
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
                    Ok((stream, peer)) = listener.accept() => {
                        let cid = next_id.fetch_add(1, Ordering::SeqCst);
                        let c = ctx.clone();
                        tokio::spawn(async move {
                            handle_client_connection(stream, peer, cid, c).await;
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

    #[tokio::test]
    async fn wordpress_and_extended_mysql_compatibility_end_to_end() {
        let tmp = std::env::temp_dir().join(format!(
            "rpl_wp_mysql_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();

        let (port, shutdown_tx, handle) =
            spawn_test_mysql_server(tmp.clone(), "root", "").await;

        let opts = OptsBuilder::default()
            .ip_or_hostname("127.0.0.1")
            .tcp_port(port)
            .user(Some("root"))
            .pass(Some(""));
        let mut conn = Conn::new(opts).await.expect("connect");

        // 1. WordPress session init
        conn.query_drop("SET NAMES 'utf8mb4' COLLATE 'utf8mb4_unicode_520_ci'")
            .await
            .expect("set names");
        conn.query_drop("CREATE DATABASE IF NOT EXISTS `wordpress`")
            .await
            .expect("create wp db");
        conn.query_drop("USE `wordpress`").await.expect("use wp db");

        // 2. Real WordPress core table DDL (prefix lengths (191), double spaces, charset/collate, KEYs)
        conn.query_drop(
            "CREATE TABLE wp_options (
                option_id bigint(20) unsigned NOT NULL auto_increment,
                option_name varchar(191) NOT NULL default '',
                option_value longtext NOT NULL,
                autoload varchar(20) NOT NULL default 'yes',
                PRIMARY KEY  (option_id),
                UNIQUE KEY option_name (option_name(191)),
                KEY autoload (autoload)
            ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_520_ci",
        )
        .await
        .expect("create wp_options");

        conn.query_drop(
            "CREATE TABLE wp_posts (
                ID bigint(20) unsigned NOT NULL auto_increment,
                post_author bigint(20) unsigned NOT NULL default '0',
                post_date datetime NOT NULL default '0000-00-00 00:00:00',
                post_content longtext NOT NULL,
                post_title text NOT NULL,
                post_status varchar(20) NOT NULL default 'publish',
                post_name varchar(200) NOT NULL default '',
                post_type varchar(20) NOT NULL default 'post',
                PRIMARY KEY  (ID),
                KEY post_name (post_name(191)),
                KEY type_status_date (post_type,post_status,post_date,ID)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci",
        )
        .await
        .expect("create wp_posts");

        // 3. SHOW TABLES LIKE 'wp\_options' (WordPress install check)
        let matched_tables: Vec<String> = conn
            .query("SHOW TABLES LIKE 'wp\\_options'")
            .await
            .expect("show tables like");
        assert_eq!(matched_tables, vec!["wp_options".to_string()]);

        // 4. SHOW FULL COLUMNS & SHOW INDEX (WordPress dbDelta)
        let full_cols: Vec<mysql_async::Row> = conn
            .query("SHOW FULL COLUMNS FROM `wp_posts`")
            .await
            .expect("show full columns");
        assert_eq!(full_cols.len(), 8);
        let indexes: Vec<mysql_async::Row> = conn
            .query("SHOW INDEX FROM `wp_posts`")
            .await
            .expect("show index");
        assert!(indexes.len() >= 3);

        // 5. wp_options upsert with ON DUPLICATE KEY UPDATE + MySQL backslash-escaped quotes
        conn.query_drop(
            r#"INSERT INTO `wp_options` (`option_name`, `option_value`, `autoload`)
               VALUES ('blogname', 'Kantin\'s SMK RPL', 'yes')
               ON DUPLICATE KEY UPDATE `option_name` = VALUES(`option_name`), `option_value` = VALUES(`option_value`), `autoload` = VALUES(`autoload`)"#,
        )
        .await
        .expect("wp_options insert");
        conn.query_drop(
            r#"INSERT INTO `wp_options` (`option_name`, `option_value`, `autoload`)
               VALUES ('blogname', 'Website SMK\'s Baru', 'yes')
               ON DUPLICATE KEY UPDATE `option_value` = VALUES(`option_value`)"#,
        )
        .await
        .expect("wp_options upsert update");
        let blogname: Option<String> = conn
            .query_first("SELECT option_value FROM wp_options WHERE option_name = 'blogname'")
            .await
            .expect("select blogname");
        assert_eq!(blogname.as_deref(), Some("Website SMK's Baru"));

        // 6. INSERT ... SET syntax
        conn.query_drop(
            "INSERT INTO wp_posts SET post_title = 'Artikel 1', post_content = 'Isi 1', post_date = '2026-03-15 08:30:00', post_name = 'artikel-1'",
        )
        .await
        .expect("insert set 1");
        conn.query_drop(
            "INSERT INTO wp_posts SET post_title = 'Artikel 2', post_content = 'Isi 2', post_date = '2026-04-20 10:00:00', post_name = 'artikel-2'",
        )
        .await
        .expect("insert set 2");
        conn.query_drop(
            "INSERT INTO wp_posts SET post_title = 'Artikel 3', post_content = 'Isi 3', post_date = '2026-05-01 14:15:00', post_name = 'artikel-3'",
        )
        .await
        .expect("insert set 3");

        // 7. WP_Query: SQL_CALC_FOUND_ROWS + ORDER BY FIELD(...) + LIMIT 0, 2 + SELECT FOUND_ROWS()
        let page_rows: Vec<(i64, String)> = conn
            .query(
                "SELECT SQL_CALC_FOUND_ROWS ID, post_title
                 FROM wp_posts
                 WHERE post_status = 'publish' AND post_type = 'post'
                 ORDER BY FIELD(ID, 3, 1, 2)
                 LIMIT 0, 2",
            )
            .await
            .expect("wp_query");
        assert_eq!(
            page_rows,
            vec![
                (3, "Artikel 3".to_string()),
                (1, "Artikel 1".to_string()),
            ]
        );
        let found: Option<i64> = conn
            .query_first("SELECT FOUND_ROWS()")
            .await
            .expect("found_rows");
        assert_eq!(found, Some(3));

        // 8. Date, Interval, String, Hash, REGEXP, JSON, Locks
        let date_vals: Option<(i64, i64, String, i64)> = conn
            .query_first(
                "SELECT YEAR(post_date), MONTH(post_date), DATE_FORMAT(post_date, '%Y/%m/%d'), DATEDIFF('2026-04-20', '2026-03-15')
                 FROM wp_posts WHERE ID = 1",
            )
            .await
            .expect("date funcs");
        assert_eq!(date_vals, Some((2026, 3, "2026/03/15".to_string(), 36)));

        let sub_date: Option<String> = conn
            .query_first("SELECT DATE_SUB('2026-05-10 12:00:00', INTERVAL 10 DAY)")
            .await
            .expect("date_sub");
        assert_eq!(sub_date.as_deref(), Some("2026-04-30 12:00:00"));

        let add_infix: Option<String> = conn
            .query_first("SELECT '2026-01-31 00:00:00' + INTERVAL 1 MONTH")
            .await
            .expect("infix interval");
        assert_eq!(add_infix.as_deref(), Some("2026-02-28 00:00:00"));

        let md5_val: Option<String> = conn
            .query_first("SELECT MD5('rakoda')")
            .await
            .expect("md5");
        assert_eq!(md5_val.as_deref().map(str::len), Some(32));

        let json_val: Option<String> = conn
            .query_first(r#"SELECT '{"nama":"Budi","nilai":95}'->>'$.nama'"#)
            .await
            .expect("json arrow");
        assert_eq!(json_val.as_deref(), Some("Budi"));

        let rx_hits: Vec<String> = conn
            .query("SELECT post_name FROM wp_posts WHERE post_name REGEXP '^artikel-[13]$' ORDER BY ID")
            .await
            .expect("regexp");
        assert_eq!(rx_hits, vec!["artikel-1".to_string(), "artikel-3".to_string()]);

        let lock_ok: Option<i64> = conn
            .query_first("SELECT GET_LOCK('wp_cron', 0)")
            .await
            .expect("get_lock");
        assert_eq!(lock_ok, Some(1));

        // 9. DELETE ... LIMIT 1 & WordPress transient multi-alias DELETE a, b
        conn.query_drop("INSERT INTO wp_options (option_name, option_value) VALUES ('_transient_a', '1')")
            .await
            .expect("insert trans 1");
        conn.query_drop("INSERT INTO wp_options (option_name, option_value) VALUES ('_transient_timeout_a', '100')")
            .await
            .expect("insert trans 2");
        conn.query_drop(
            "DELETE a, b FROM wp_options a, wp_options b
             WHERE a.option_name LIKE '\\_transient\\_%'
               AND a.option_name NOT LIKE '\\_transient\\_timeout\\_%'
               AND b.option_name = CONCAT('_transient_timeout_', SUBSTR(a.option_name, 12))",
        )
        .await
        .expect("wp multi delete");
        let left_trans: Option<i64> = conn
            .query_first("SELECT COUNT(*) FROM wp_options WHERE option_name LIKE '_transient%'")
            .await
            .expect("count trans");
        assert_eq!(left_trans, Some(0));

        // 10. ALTER TABLE ADD INDEX / DROP INDEX
        conn.query_drop("ALTER TABLE wp_posts ADD INDEX idx_custom_title (post_title(100))")
            .await
            .expect("alter add index");
        conn.query_drop("ALTER TABLE wp_posts DROP INDEX idx_custom_title")
            .await
            .expect("alter drop index");

        let _ = conn.disconnect().await;
        let _ = shutdown_tx.send(true);
        let _ = handle.await;
        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn woocommerce_and_elementor_compatibility_end_to_end() {
        let tmp = std::env::temp_dir().join(format!(
            "rpl_wc_elementor_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();

        let (port, shutdown_tx, handle) =
            spawn_test_mysql_server(tmp.clone(), "root", "").await;

        let opts = OptsBuilder::default()
            .ip_or_hostname("127.0.0.1")
            .tcp_port(port)
            .user(Some("root"))
            .pass(Some(""));
        let mut conn = Conn::new(opts).await.expect("connect");

        conn.query_drop("CREATE DATABASE `shop`").await.expect("create shop db");
        conn.query_drop("USE `shop`").await.expect("use shop db");

        // 1. WooCommerce + Action Scheduler + Elementor core tables
        conn.query_drop(
            "CREATE TABLE wp_postmeta (
                meta_id bigint(20) unsigned NOT NULL auto_increment,
                post_id bigint(20) unsigned NOT NULL default '0',
                meta_key varchar(255) default NULL,
                meta_value longtext,
                PRIMARY KEY (meta_id),
                KEY post_id (post_id),
                KEY meta_key (meta_key(191))
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_520_ci",
        )
        .await
        .expect("create wp_postmeta");

        conn.query_drop(
            "CREATE TABLE wp_wc_product_meta_lookup (
                product_id bigint(20) NOT NULL,
                sku varchar(100) NULL default '',
                min_price decimal(19,4) NULL default NULL,
                max_price decimal(19,4) NULL default NULL,
                stock_status varchar(100) NULL default 'instock',
                PRIMARY KEY (product_id),
                KEY min_max_price (min_price, max_price)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        )
        .await
        .expect("create wp_wc_product_meta_lookup");

        conn.query_drop(
            "CREATE TABLE wp_woocommerce_sessions (
                session_id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
                session_key char(32) NOT NULL,
                session_value longtext NOT NULL,
                session_expiry bigint(20) unsigned NOT NULL,
                PRIMARY KEY (session_id),
                UNIQUE KEY session_key (session_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        )
        .await
        .expect("create wp_woocommerce_sessions");

        conn.query_drop(
            "CREATE TABLE wp_actionscheduler_actions (
                action_id bigint(20) unsigned NOT NULL auto_increment,
                hook varchar(191) NOT NULL,
                status varchar(20) NOT NULL,
                scheduled_date_gmt datetime NULL default '0000-00-00 00:00:00',
                PRIMARY KEY (action_id),
                KEY hook (hook(191))
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        )
        .await
        .expect("create wp_actionscheduler_actions");

        conn.query_drop(
            "CREATE TABLE wp_actionscheduler_logs (
                log_id bigint(20) unsigned NOT NULL auto_increment,
                action_id bigint(20) unsigned NOT NULL,
                message text NOT NULL,
                PRIMARY KEY (log_id),
                KEY action_id (action_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        )
        .await
        .expect("create wp_actionscheduler_logs");

        conn.query_drop(
            "CREATE TABLE wp_e_events (
                id bigint(20) unsigned auto_increment primary key,
                event_data text null,
                created_at datetime not null
            ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_520_ci",
        )
        .await
        .expect("create wp_e_events");

        // 2. Elementor INFORMATION_SCHEMA.TABLES existence check with COUNT(*) & TABLE_NAME filter
        let exists_cnt: Option<i64> = conn
            .query_first(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'shop' AND table_name = 'wp_e_events'",
            )
            .await
            .expect("info_schema count existing");
        assert_eq!(exists_cnt, Some(1));

        let missing_cnt: Option<i64> = conn
            .query_first(
                "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'shop' AND table_name = 'wp_e_nonexistent'",
            )
            .await
            .expect("info_schema count missing");
        assert_eq!(missing_cnt, Some(0));

        // 3. WooCommerce cart REPLACE INTO
        conn.query_drop(
            "REPLACE INTO wp_woocommerce_sessions (session_key, session_value, session_expiry) VALUES ('abc123', 'cart_v1', 999999)",
        )
        .await
        .expect("replace session 1");
        conn.query_drop(
            "REPLACE INTO wp_woocommerce_sessions (session_key, session_value, session_expiry) VALUES ('abc123', 'cart_v2', 999999)",
        )
        .await
        .expect("replace session 2");
        let sess_val: Option<String> = conn
            .query_first("SELECT session_value FROM wp_woocommerce_sessions WHERE session_key = 'abc123'")
            .await
            .expect("select session");
        assert_eq!(sess_val.as_deref(), Some("cart_v2"));

        // 4. WooCommerce INSERT ... SELECT ... ON DUPLICATE KEY UPDATE
        conn.query_drop(
            "INSERT INTO wp_postmeta (post_id, meta_key, meta_value) VALUES (101, '_price', '49500.50'), (102, '_price', '120000.00')",
        )
        .await
        .expect("seed postmeta");
        conn.query_drop(
            "INSERT INTO wp_wc_product_meta_lookup (product_id, sku)
             SELECT post_id, CONCAT('SKU-', post_id) FROM wp_postmeta
             ON DUPLICATE KEY UPDATE sku = VALUES(sku)",
        )
        .await
        .expect("insert select odku");

        // 5. WooCommerce UPDATE ... INNER JOIN ... SET ... with CAST(... AS DECIMAL(10,2))
        conn.query_drop(
            "UPDATE wp_wc_product_meta_lookup lookup
             INNER JOIN wp_postmeta meta ON lookup.product_id = meta.post_id
             SET lookup.min_price = CAST(meta.meta_value AS DECIMAL(10,2)),
                 lookup.max_price = CAST(meta.meta_value AS DECIMAL(10,2))
             WHERE meta.meta_key = '_price'",
        )
        .await
        .expect("update inner join");
        let prices: Vec<(i64, f64)> = conn
            .query(
                "SELECT product_id, min_price FROM wp_wc_product_meta_lookup
                 WHERE CAST(min_price AS UNSIGNED) >= 49000 && stock_status <=> 'instock'
                 ORDER BY product_id ASC",
            )
            .await
            .expect("select updated lookup");
        assert_eq!(prices, vec![(101, 49500.5), (102, 120000.0)]);

        // 6. Action Scheduler SELECT ... FOR UPDATE SKIP LOCKED
        conn.query_drop(
            "INSERT INTO wp_actionscheduler_actions (hook, status, scheduled_date_gmt) VALUES ('wc_send_email', 'pending', '2026-05-01 08:00:00')",
        )
        .await
        .expect("insert action");
        let pending_ids: Vec<i64> = conn
            .query(
                "SELECT action_id FROM wp_actionscheduler_actions
                 WHERE status = 'pending'
                 ORDER BY scheduled_date_gmt ASC
                 LIMIT 25 FOR UPDATE SKIP LOCKED",
            )
            .await
            .expect("select for update skip locked");
        assert_eq!(pending_ids, vec![1]);

        // 7. Action Scheduler DELETE alias FROM t1 alias LEFT JOIN t2 ON ... WHERE ...
        conn.query_drop(
            "INSERT INTO wp_actionscheduler_logs (action_id, message) VALUES (1, 'ok'), (999, 'orphan')",
        )
        .await
        .expect("insert logs");
        conn.query_drop(
            "DELETE logs FROM wp_actionscheduler_logs logs
             LEFT JOIN wp_actionscheduler_actions actions ON actions.action_id = logs.action_id
             WHERE actions.action_id IS NULL",
        )
        .await
        .expect("delete left join");
        let remaining_logs: Vec<i64> = conn
            .query("SELECT action_id FROM wp_actionscheduler_logs")
            .await
            .expect("select remaining logs");
        assert_eq!(remaining_logs, vec![1]);

        // 8. WooCommerce Analytics & Geolocation functions + CONVERT + SUBSTRING FROM FOR
        let analytics: Option<(String, i64, i64, String, String, i64, String)> = conn
            .query_first(
                "SELECT
                    CONVERT_TZ('2026-05-01 01:00:00', '+00:00', '+07:00'),
                    TIMESTAMPDIFF(HOUR, '2026-05-01 01:00:00', '2026-05-01 09:30:00'),
                    QUARTER('2026-05-01'),
                    LAST_DAY('2024-02-10'),
                    FORMAT(1250000.5, 2),
                    INET_ATON('192.168.1.1'),
                    SUBSTRING(CONVERT('WooCommerce' USING utf8mb4) FROM 1 FOR 3)",
            )
            .await
            .expect("wc analytics funcs");
        assert_eq!(
            analytics,
            Some((
                "2026-05-01 08:00:00".to_string(),
                8,
                2,
                "2024-02-29".to_string(),
                "1,250,000.50".to_string(),
                3232235777,
                "Woo".to_string(),
            ))
        );

        let ip_back: Option<String> = conn
            .query_first("SELECT INET_NTOA(3232235777)")
            .await
            .expect("inet_ntoa");
        assert_eq!(ip_back.as_deref(), Some("192.168.1.1"));

        // 9. Multi-action ALTER TABLE (ADD COLUMN + ADD INDEX + DROP INDEX in one query)
        conn.query_drop(
            "ALTER TABLE wp_wc_product_meta_lookup ADD COLUMN rating_count INT DEFAULT 0, ADD INDEX idx_rating (rating_count), DROP INDEX idx_rating",
        )
        .await
        .expect("multi-action alter table");

        // 10. Elementor large JSON (_elementor_data ~300 KB) roundtrip over TCP
        let big_payload = format!(
            r#"{{"elType":"section","title":"Beranda","padding":"{}"}}"#,
            "A".repeat(300_000)
        );
        conn.exec_drop(
            "INSERT INTO wp_postmeta (post_id, meta_key, meta_value) VALUES (?, ?, ?)",
            (200i64, "_elementor_data", &big_payload),
        )
        .await
        .expect("insert large elementor json");
        let extracted_type: Option<String> = conn
            .query_first(
                "SELECT meta_value->>'$.elType' FROM wp_postmeta WHERE post_id = 200 AND meta_key = '_elementor_data'",
            )
            .await
            .expect("extract elementor json");
        assert_eq!(extracted_type.as_deref(), Some("section"));

        let _ = conn.disconnect().await;
        let _ = shutdown_tx.send(true);
        let _ = handle.await;
        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn multi_user_and_privileges_end_to_end() {
        let tmp = std::env::temp_dir().join(format!(
            "rpl_multi_user_mysql_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();

        let (port, shutdown_tx, handle) =
            spawn_test_mysql_server(tmp.clone(), "root", "adminpass").await;

        let connect_as = |u: &str, p: &str| {
            let opts = OptsBuilder::default()
                .ip_or_hostname("127.0.0.1")
                .tcp_port(port)
                .user(Some(u))
                .pass(Some(p));
            Conn::new(opts)
        };

        // 1. Admin creates 2 databases & tables
        let mut root = connect_as("root", "adminpass").await.expect("root connect");
        root.query_drop("CREATE DATABASE db_siswa1").await.unwrap();
        root.query_drop("CREATE DATABASE db_rahasia").await.unwrap();
        root.query_drop("USE db_siswa1").await.unwrap();
        root.query_drop("CREATE TABLE tugas (id INT AUTO_INCREMENT PRIMARY KEY, judul VARCHAR(100))")
            .await
            .unwrap();
        root.query_drop("CREATE TABLE nilai (id INT AUTO_INCREMENT PRIMARY KEY, skor INT)")
            .await
            .unwrap();
        root.query_drop("INSERT INTO tugas (judul) VALUES ('Tugas 1')")
            .await
            .unwrap();
        root.query_drop("INSERT INTO nilai (skor) VALUES (95)")
            .await
            .unwrap();

        // 2. CREATE USER + GRANT scoped privileges
        root.query_drop("CREATE USER 'siswa1'@'localhost' IDENTIFIED BY 'siswa123'")
            .await
            .expect("create user siswa1");
        root.query_drop("CREATE USER 'remote_only'@'192.168.99.%' IDENTIFIED BY 'rem123'")
            .await
            .expect("create remote-only user");
        root.query_drop("GRANT SELECT, INSERT ON `db_siswa1`.`tugas` TO 'siswa1'@'localhost'")
            .await
            .expect("grant select insert on tugas");

        // Verify SELECT User, Host FROM mysql.user
        let user_rows: Vec<(String, String, String, String)> = root
            .query("SELECT User, Host, plugin, has_password FROM mysql.user")
            .await
            .expect("select mysql.user");
        assert!(user_rows.iter().any(|r| r.0 == "siswa1" && r.1 == "localhost" && r.3 == "YES"));
        assert!(user_rows.iter().any(|r| r.0 == "root"));

        // Verify SHOW GRANTS FOR 'siswa1'@'localhost'
        let grants: Vec<String> = root
            .query("SHOW GRANTS FOR 'siswa1'@'localhost'")
            .await
            .expect("show grants for siswa1");
        assert!(grants.iter().any(|g| g.contains("INSERT") && g.contains("SELECT") && g.contains("`db_siswa1`.`tugas`")));

        // 3. Host restriction: remote_only (192.168.99.%) must be rejected from 127.0.0.1
        assert!(connect_as("remote_only", "rem123").await.is_err());

        // 4. siswa1 connects with valid password (wrong password rejected)
        assert!(connect_as("siswa1", "salah").await.is_err());
        let mut s1 = connect_as("siswa1", "siswa123").await.expect("siswa1 connect");

        // CURRENT_USER() vs USER()
        let cur_user: Option<String> = s1.query_first("SELECT CURRENT_USER()").await.unwrap();
        assert_eq!(cur_user.as_deref(), Some("siswa1@localhost"));

        // SHOW DATABASES only reveals db_siswa1 (NOT db_rahasia or rpl_studio)
        let visible_dbs: Vec<String> = s1.query("SHOW DATABASES").await.unwrap();
        assert_eq!(visible_dbs, vec!["db_siswa1".to_string()]);

        // USE db_rahasia must fail (1044)
        assert!(s1.query_drop("USE db_rahasia").await.is_err());

        // USE db_siswa1 succeeds, SHOW TABLES only shows `tugas` (not `nilai`)
        s1.query_drop("USE db_siswa1").await.unwrap();
        let visible_tables: Vec<String> = s1.query("SHOW TABLES").await.unwrap();
        assert_eq!(visible_tables, vec!["tugas".to_string()]);

        // Allowed: SELECT & INSERT on `tugas`
        let rows: Vec<(i64, String)> = s1.query("SELECT id, judul FROM tugas").await.unwrap();
        assert_eq!(rows, vec![(1, "Tugas 1".to_string())]);
        s1.query_drop("INSERT INTO tugas (judul) VALUES ('Tugas 2')")
            .await
            .expect("siswa1 insert tugas");

        // Denied: SELECT on `nilai`, DELETE on `tugas`, DROP TABLE, CREATE USER
        assert!(s1.query::<(i64, i64), _>("SELECT id, skor FROM nilai").await.is_err());
        assert!(s1.query_drop("DELETE FROM tugas WHERE id = 1").await.is_err());
        assert!(s1.query_drop("DROP TABLE tugas").await.is_err());
        assert!(s1.query_drop("CREATE USER 'hacker'@'%' IDENTIFIED BY '123'").await.is_err());

        // 5. REVOKE INSERT immediately blocks further inserts on live connection
        root.query_drop("REVOKE INSERT ON `db_siswa1`.`tugas` FROM 'siswa1'@'localhost'")
            .await
            .expect("revoke insert");
        assert!(s1.query_drop("INSERT INTO tugas (judul) VALUES ('Tugas 3')").await.is_err());
        // SELECT still works
        let count: Option<i64> = s1.query_first("SELECT COUNT(*) FROM tugas").await.unwrap();
        assert_eq!(count, Some(2));

        // 6. ALTER USER password + reconnect with new password
        root.query_drop("ALTER USER 'siswa1'@'localhost' IDENTIFIED BY 'baru456'")
            .await
            .expect("alter user password");
        let _ = s1.disconnect().await;
        assert!(connect_as("siswa1", "siswa123").await.is_err());
        let s1_new = connect_as("siswa1", "baru456").await.expect("connect with new pw");
        let _ = s1_new.disconnect().await;

        // 7. DROP USER revokes future login
        root.query_drop("DROP USER 'siswa1'@'localhost'")
            .await
            .expect("drop user");
        assert!(connect_as("siswa1", "baru456").await.is_err());

        let _ = root.disconnect().await;
        let _ = shutdown_tx.send(true);
        let _ = handle.await;
        let _ = fs::remove_dir_all(&tmp);
    }
}
