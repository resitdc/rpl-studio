use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex as AsyncMutex;

use crate::core::error::{AppError, AppResult};
use crate::features::antigravity::binary::{
    configure_agy_env, current_agy_platform, find_agy_binary, is_android_platform,
};
use crate::features::antigravity::models::{
    AgyAccountInfo, AgyChatMessage, AgyEditedFile, AgyLoginStartResult, AgyModel, AgyPlanStep,
    AgyProjectTranscript, AgySendMessageRequest, AgySendMessageResponse, AgyStatus, AgyToolStep,
    AgyUsageBucket, AgyUsageData, AgyUsageGroup, AgyUsageSummary,
};

static NEXT_ID_COUNTER: AtomicU64 = AtomicU64::new(1);

fn next_uid(prefix: &str) -> String {
    let seq = NEXT_ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("{prefix}-{ts:x}-{seq}")
}

fn now_iso_approx() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

fn build_agy_command(bin: &Path, app: Option<&AppHandle>) -> Command {
    let mut cmd = Command::new(bin);
    configure_agy_env(&mut cmd, app);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

struct ActiveAcpRun {
    stdin: AsyncMutex<ChildStdin>,
    session_id: Mutex<String>,
    perm_raw_ids: Mutex<HashMap<String, Value>>,
    kill_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

impl ActiveAcpRun {
    async fn send_json(&self, value: &Value) -> AppResult<()> {
        let mut line = serde_json::to_string(value)
            .map_err(|e| AppError::Internal(format!("Gagal serialize JSON-RPC: {e}")))?;
        line.push('\n');
        let mut guard = self.stdin.lock().await;
        guard
            .write_all(line.as_bytes())
            .await
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal menulis ke agy acp: {e}")))?;
        guard
            .flush()
            .await
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal flush agy acp: {e}")))?;
        Ok(())
    }

    fn register_permission(&self, raw_id: Value) -> String {
        let perm_id = next_uid("perm");
        if let Ok(mut map) = self.perm_raw_ids.lock() {
            map.insert(perm_id.clone(), raw_id);
        }
        perm_id
    }

    async fn respond_permission(&self, perm_id: &str, option_id: &str) -> AppResult<()> {
        let raw_id = {
            let mut map = self
                .perm_raw_ids
                .lock()
                .map_err(|_| AppError::Internal("Lock permission rusak".into()))?;
            map.remove(perm_id)
        }
        .ok_or_else(|| {
            AppError::InvalidInput("Permintaan izin sudah tidak aktif atau sudah dijawab.".into())
        })?;

        let outcome = if option_id.is_empty() || option_id == "cancelled" {
            json!({ "outcome": "cancelled" })
        } else {
            json!({ "outcome": "selected", "optionId": option_id })
        };

        let resp = json!({
            "jsonrpc": "2.0",
            "id": raw_id,
            "result": { "outcome": outcome }
        });
        self.send_json(&resp).await
    }

    async fn stop(&self) {
        let sid = self
            .session_id
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        if !sid.is_empty() {
            let _ = self
                .send_json(&json!({
                    "jsonrpc": "2.0",
                    "method": "session/cancel",
                    "params": { "sessionId": sid }
                }))
                .await;
        }
        if let Ok(mut guard) = self.kill_tx.lock() {
            if let Some(tx) = guard.take() {
                let _ = tx.send(());
            }
        }
    }
}

struct PendingCodeLogin {
    child: Child,
    stdin: ChildStdin,
}

pub struct AntigravityState {
    models_cache: Mutex<Option<(Vec<AgyModel>, Instant)>>,
    acp_runs: Mutex<HashMap<String, Arc<ActiveAcpRun>>>,
    pending_login: AsyncMutex<Option<PendingCodeLogin>>,
}

impl Default for AntigravityState {
    fn default() -> Self {
        Self::new()
    }
}

impl AntigravityState {
    pub fn new() -> Self {
        Self {
            models_cache: Mutex::new(None),
            acp_runs: Mutex::new(HashMap::new()),
            pending_login: AsyncMutex::new(None),
        }
    }

    pub fn invalidate_models_cache(&self) {
        if let Ok(mut guard) = self.models_cache.lock() {
            *guard = None;
        }
    }

    pub fn stop_all_sync(&self) {
        if let Ok(mut map) = self.acp_runs.lock() {
            for (_, run) in map.drain() {
                if let Ok(mut k) = run.kill_tx.lock() {
                    if let Some(tx) = k.take() {
                        let _ = tx.send(());
                    }
                }
            }
        }
    }

    pub async fn get_status(&self, app: &AppHandle) -> AgyStatus {
        let bin = find_agy_binary(Some(app));
        let mut version = None;
        if let Some(ref bin_path) = bin {
            if let Ok(Ok(out)) = tokio::time::timeout(
                Duration::from_secs(4),
                build_agy_command(bin_path, Some(app)).arg("--version").output(),
            )
            .await
            {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let fallback = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let picked = if !raw.is_empty() { raw } else { fallback };
                if !picked.is_empty() {
                    version = Some(
                        picked
                            .lines()
                            .next()
                            .unwrap_or(&picked)
                            .replace("agy", "")
                            .trim()
                            .to_string(),
                    );
                }
            }
        }
        AgyStatus {
            installed: bin.is_some(),
            path: bin.map(|p| p.to_string_lossy().to_string()),
            version,
            platform: current_agy_platform().to_string(),
            is_android: is_android_platform(),
        }
    }

    pub async fn get_account_info(&self, app: &AppHandle, include_usage: bool) -> AgyAccountInfo {
        let Some(bin) = find_agy_binary(Some(app)) else {
            return AgyAccountInfo {
                signed_in: false,
                email: None,
                method: None,
                raw_status: "Antigravity CLI belum terpasang".into(),
                usage: None,
                usage_error: None,
            };
        };

        let status_fut = async {
            let res = tokio::time::timeout(
                Duration::from_secs(8),
                build_agy_command(&bin, Some(app)).args(["login", "--status"]).output(),
            )
            .await;
            match res {
                Ok(Ok(out)) => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    let combined = format!("{stdout}\n{stderr}").trim().to_string();
                    parse_login_status(&combined, out.status.success())
                }
                Ok(Err(e)) => (false, None, None, format!("Gagal cek login: {e}")),
                Err(_) => (false, None, None, "Timeout cek status login".into()),
            }
        };

        let usage_fut = async {
            if !include_usage {
                return (None, None);
            }
            let res = tokio::time::timeout(
                Duration::from_secs(12),
                build_agy_command(&bin, Some(app)).args(["usage", "--json"]).output(),
            )
            .await;
            match res {
                Ok(Ok(out)) if out.status.success() => {
                    let raw = String::from_utf8_lossy(&out.stdout);
                    match parse_usage_json(&raw) {
                        Ok(data) => (Some(data), None),
                        Err(e) => (None, Some(e)),
                    }
                }
                Ok(Ok(_)) => (
                    None,
                    Some("Gagal mengambil data kuota (pastikan akun sedang login)".into()),
                ),
                Ok(Err(e)) => (None, Some(format!("Gagal jalankan agy usage: {e}"))),
                Err(_) => (None, Some("Timeout mengambil data kuota".into())),
            }
        };

        let ((signed_in, email, method, raw_status), (usage, usage_error)) =
            tokio::join!(status_fut, usage_fut);

        AgyAccountInfo {
            signed_in,
            email,
            method,
            raw_status,
            usage: if signed_in { usage } else { None },
            usage_error: if signed_in { usage_error } else { None },
        }
    }

    pub async fn list_models(&self, app: &AppHandle) -> AppResult<Vec<AgyModel>> {
        if let Ok(guard) = self.models_cache.lock() {
            if let Some((models, at)) = guard.as_ref() {
                if !models.is_empty() && at.elapsed() < Duration::from_secs(300) {
                    return Ok(models.clone());
                }
            }
        }

        let Some(bin) = find_agy_binary(Some(app)) else {
            return Ok(Vec::new());
        };

        let out = tokio::time::timeout(
            Duration::from_secs(10),
            build_agy_command(&bin, Some(app)).arg("models").output(),
        )
        .await
        .map_err(|_| AppError::ExecutionFailed("Timeout mengambil daftar model agy.".into()))?
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal menjalankan agy models: {e}")))?;

        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        if !out.status.success() {
            return Err(AppError::ExecutionFailed(format!(
                "agy models gagal: {}",
                combined.trim()
            )));
        }

        let models = parse_models_output(&combined);
        if !models.is_empty() {
            if let Ok(mut guard) = self.models_cache.lock() {
                *guard = Some((models.clone(), Instant::now()));
            }
        }
        Ok(models)
    }

    pub async fn start_login(
        &self,
        app: AppHandle,
        logout_first: bool,
        use_code_flow: bool,
    ) -> AppResult<AgyLoginStartResult> {
        let bin = find_agy_binary(Some(&app))
            .ok_or_else(|| AppError::ExecutionFailed("Antigravity CLI belum terpasang.".into()))?;

        if logout_first {
            let _ = tokio::time::timeout(
                Duration::from_secs(8),
                build_agy_command(&bin, Some(&app)).arg("logout").output(),
            )
            .await;
            self.invalidate_models_cache();
        }

        // Cancel any lingering pending code login process
        {
            let mut guard = self.pending_login.lock().await;
            if let Some(mut prev) = guard.take() {
                let _ = prev.child.kill().await;
            }
        }

        // On Android (or explicit code flow), use `agy login --no-browser` so user signs in via
        // phone browser and pastes the authorization code directly in our GUI.
        if use_code_flow || is_android_platform() {
            let mut child = build_agy_command(&bin, Some(&app))
                .args(["login", "--no-browser"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memulai agy login --no-browser: {e}"))
                })?;

            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| AppError::Internal("Gagal membuka stdin login".into()))?;
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();

            let mut collected = String::new();
            let mut discovered_url: Option<String> = None;

            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
            if let Some(out) = stdout {
                let tx_out = tx.clone();
                tauri::async_runtime::spawn(async move {
                    let mut reader = BufReader::new(out).lines();
                    while let Ok(Some(line)) = reader.next_line().await {
                        let _ = tx_out.send(line);
                    }
                });
            }
            if let Some(err) = stderr {
                let tx_err = tx.clone();
                tauri::async_runtime::spawn(async move {
                    let mut reader = BufReader::new(err).lines();
                    while let Ok(Some(line)) = reader.next_line().await {
                        let _ = tx_err.send(line);
                    }
                });
            }
            drop(tx);

            let deadline = Instant::now() + Duration::from_secs(10);
            while Instant::now() < deadline {
                let remain = deadline.saturating_duration_since(Instant::now());
                match tokio::time::timeout(remain, rx.recv()).await {
                    Ok(Some(line)) => {
                        collected.push_str(&line);
                        collected.push('\n');
                        if let Some(url) = extract_https_url(&line) {
                            discovered_url = Some(url);
                            break;
                        }
                    }
                    _ => break,
                }
            }

            if let Some(url) = discovered_url {
                let mut guard = self.pending_login.lock().await;
                *guard = Some(PendingCodeLogin { child, stdin });
                return Ok(AgyLoginStartResult {
                    mode: "code".into(),
                    message: "Buka halaman login Google di browser, lalu salin kode otorisasi ke kolom di bawah.".into(),
                    auth_url: Some(url),
                });
            }

            // Kill & reap timed-out login process so no orphan CLI remains
            let _ = child.kill().await;
            let _ = child.wait().await;
            return Err(AppError::ExecutionFailed(format!(
                "Tidak dapat menemukan URL login Google dari agy CLI. {}",
                collected.trim()
            )));
        }

        // Desktop standard OAuth browser flow (`agy login`)
        let mut child = build_agy_command(&bin, Some(&app))
            .arg("login")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal memulai agy login: {e}")))?;

        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = child.wait().await;
            let _ = app_clone.emit("agy:auth-changed", json!({ "source": "browser_login" }));
        });

        Ok(AgyLoginStartResult {
            mode: "browser".into(),
            message: "Browser login Google dibuka — selesaikan login di browser, panel akan otomatis masuk.".into(),
            auth_url: None,
        })
    }

    pub async fn submit_login_code(
        &self,
        app: &AppHandle,
        code: String,
    ) -> AppResult<AgyAccountInfo> {
        let trimmed = code.trim().to_string();
        if trimmed.is_empty() {
            return Err(AppError::InvalidInput(
                "Kode otorisasi tidak boleh kosong.".into(),
            ));
        }

        let mut pending = {
            let mut guard = self.pending_login.lock().await;
            guard.take()
        }
        .ok_or_else(|| {
            AppError::InvalidInput(
                "Sesi login kode tidak ditemukan. Klik 'Masuk dengan Google' lagi.".into(),
            )
        })?;

        pending
            .stdin
            .write_all(format!("{trimmed}\n").as_bytes())
            .await
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengirim kode login: {e}")))?;
        let _ = pending.stdin.flush().await;
        drop(pending.stdin);

        let status = tokio::time::timeout(Duration::from_secs(20), pending.child.wait())
            .await
            .map_err(|_| AppError::ExecutionFailed("Timeout memverifikasi kode login.".into()))?
            .map_err(|e| AppError::ExecutionFailed(format!("Proses login gagal: {e}")))?;

        self.invalidate_models_cache();
        let account = self.get_account_info(app, true).await;
        let _ = app.emit("agy:auth-changed", json!({ "source": "code_login" }));

        if !status.success() && !account.signed_in {
            return Err(AppError::ExecutionFailed(
                "Kode otorisasi ditolak atau kedaluwarsa. Coba ulangi login Google.".into(),
            ));
        }

        Ok(account)
    }

    pub async fn logout(&self, app: &AppHandle) -> AppResult<AgyAccountInfo> {
        let bin = find_agy_binary(Some(app))
            .ok_or_else(|| AppError::ExecutionFailed("Antigravity CLI belum terpasang.".into()))?;

        let out = tokio::time::timeout(
            Duration::from_secs(10),
            build_agy_command(&bin, Some(app)).arg("logout").output(),
        )
        .await
        .map_err(|_| AppError::ExecutionFailed("Timeout saat logout.".into()))?
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal logout: {e}")))?;

        self.invalidate_models_cache();

        if !out.status.success() {
            let msg = format!(
                "{} {}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            return Err(AppError::ExecutionFailed(format!(
                "Logout gagal: {}",
                msg.trim()
            )));
        }

        let _ = app.emit("agy:auth-changed", json!({ "source": "logout" }));
        Ok(self.get_account_info(app, false).await)
    }

    pub fn load_project_chat(&self, project_path: &str) -> AppResult<AgyProjectTranscript> {
        load_project_transcript(project_path)
    }

    pub fn reset_project_chat(&self, project_path: &str) -> AppResult<()> {
        reset_project_transcript(project_path)
    }

    pub async fn respond_permission(
        &self,
        run_id: &str,
        perm_id: &str,
        option_id: &str,
    ) -> AppResult<()> {
        let run = {
            let map = self
                .acp_runs
                .lock()
                .map_err(|_| AppError::Internal("Lock acp_runs rusak".into()))?;
            map.get(run_id).cloned()
        }
        .ok_or_else(|| AppError::InvalidInput("Sesi streaming sudah berakhir.".into()))?;

        run.respond_permission(perm_id, option_id).await
    }

    pub async fn stop_run(&self, run_id: &str) -> bool {
        let run = self
            .acp_runs
            .lock()
            .ok()
            .and_then(|map| map.get(run_id).cloned());
        if let Some(r) = run {
            r.stop().await;
            return true;
        }
        false
    }

    pub fn stop_all_runs(&self) {
        let runs: Vec<Arc<ActiveAcpRun>> = self
            .acp_runs
            .lock()
            .ok()
            .map(|mut map| map.drain().map(|(_, v)| v).collect())
            .unwrap_or_default();
        for run in runs {
            if let Ok(mut tx) = run.kill_tx.lock() {
                if let Some(sender) = tx.take() {
                    let _ = sender.send(());
                }
            }
        }
    }

    pub async fn send_message(
        &self,
        app: AppHandle,
        req: AgySendMessageRequest,
    ) -> AppResult<AgySendMessageResponse> {
        let project_path = req.project_path.trim().to_string();
        if project_path.is_empty() || !Path::new(&project_path).is_dir() {
            return Err(AppError::InvalidInput(
                "Folder proyek tidak valid atau belum dibuka.".into(),
            ));
        }

        let prompt_clean = req.prompt.trim().to_string();
        if prompt_clean.is_empty() && req.attachments.is_empty() {
            return Err(AppError::InvalidInput("Pesan tidak boleh kosong.".into()));
        }
        let display_prompt = if prompt_clean.is_empty() {
            "Tolong cek dan analisa lampiran berikut.".to_string()
        } else {
            prompt_clean
        };

        let bin = find_agy_binary(Some(&app))
            .ok_or_else(|| AppError::ExecutionFailed("Antigravity CLI belum terpasang.".into()))?;

        let existing_transcript = load_project_transcript(&project_path)?;
        let existing_conv_id = existing_transcript.conversation_id.clone();

        let mut effective_prompt = display_prompt.clone();
        if !req.attachments.is_empty() {
            effective_prompt
                .push_str("\n\n[Attached local files — inspect directly with read_file:]\n");
            for att in &req.attachments {
                if !att.path.trim().is_empty() {
                    effective_prompt.push_str(&format!(
                        "- {} ({}): {}\n",
                        att.name, att.kind, att.path
                    ));
                }
            }
        }

        let mut args = vec!["acp".to_string()];
        // Grant read access to directories of any attachments outside the workspace
        let project_root_path = Path::new(&project_path);
        let mut added_dirs: Vec<String> = Vec::new();
        for att in &req.attachments {
            if let Some(parent) = Path::new(&att.path).parent() {
                let p_str = parent.to_string_lossy().to_string();
                if !p_str.is_empty()
                    && !parent.starts_with(project_root_path)
                    && !added_dirs.contains(&p_str)
                {
                    added_dirs.push(p_str.clone());
                    args.push("--add-dir".to_string());
                    args.push(p_str);
                }
            }
        }

        let mut child = build_agy_command(&bin, Some(&app))
            .args(&args)
            .current_dir(&project_path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal menjalankan agy acp: {e}")))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::Internal("Gagal membuka stdin agy acp".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Internal("Gagal membuka stdout agy acp".into()))?;
        let stderr = child.stderr.take();

        let run_id = next_uid("run");
        let (kill_tx, mut kill_rx) = tokio::sync::oneshot::channel::<()>();

        let active_run = Arc::new(ActiveAcpRun {
            stdin: AsyncMutex::new(stdin),
            session_id: Mutex::new(String::new()),
            perm_raw_ids: Mutex::new(HashMap::new()),
            kill_tx: Mutex::new(Some(kill_tx)),
        });

        if let Ok(mut map) = self.acp_runs.lock() {
            map.insert(run_id.clone(), Arc::clone(&active_run));
        }

        let runs_map_ref = &self.acp_runs;
        let _ = runs_map_ref;

        let run_id_ret = run_id.clone();
        let raw_mode = req.mode.as_deref().unwrap_or("turbo");
        let is_turbo_mode = raw_mode == "turbo";
        let mode_val = match raw_mode {
            "plan" => "plan".to_string(),
            "accept-edits" | "turbo" => "accept-edits".to_string(),
            "ask" | "default" => "default".to_string(),
            _ => "accept-edits".to_string(),
        };
        let requested_model = req.model.unwrap_or_default().trim().to_string();
        let attachments = req.attachments;

        // Collect stderr asynchronously in background
        let stderr_buf = Arc::new(Mutex::new(String::new()));
        if let Some(err_stream) = stderr {
            let err_clone = Arc::clone(&stderr_buf);
            tauri::async_runtime::spawn(async move {
                let mut reader = BufReader::new(err_stream).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if let Ok(mut b) = err_clone.lock() {
                        if b.len() < 4096 {
                            b.push_str(&line);
                            b.push('\n');
                        }
                    }
                }
            });
        }

        let app_for_task = app.clone();
        let run_for_task = Arc::clone(&active_run);

        tauri::async_runtime::spawn(async move {
            let emit = |payload: Value| {
                let _ = app_for_task.emit("agy:stream", payload);
            };

            emit(json!({
                "event": "run_started",
                "runId": run_id,
                "projectPath": project_path
            }));

            let mut reader = BufReader::new(stdout).lines();

            // Helper to always kill+reap child and remove run_id from acp_runs on every exit path
            async fn cleanup_acp_run(
                app: &AppHandle,
                run_id: &str,
                child: &mut tokio::process::Child,
            ) {
                let _ = child.kill().await;
                let _ = child.wait().await;
                if let Some(state) = tauri::Manager::try_state::<AntigravityState>(app) {
                    if let Ok(mut map) = state.acp_runs.lock() {
                        map.remove(run_id);
                    }
                }
            }

            // Helper to read JSON-RPC lines until target_id with 30s timeout and Stop cancellation
            async fn read_until_id(
                reader: &mut tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
                target_id: i64,
                kill_rx: &mut tokio::sync::oneshot::Receiver<()>,
            ) -> Result<Value, String> {
                let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
                loop {
                    let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
                    if remaining.is_zero() {
                        return Err("Timeout menunggu respons handshake agy acp (30 detik).".into());
                    }
                    tokio::select! {
                        _ = &mut *kill_rx => {
                            return Err("Dibatalkan oleh pengguna.".into());
                        }
                        line_res = tokio::time::timeout(remaining, reader.next_line()) => {
                            let Ok(Ok(Some(line))) = line_res else {
                                return Err("Koneksi ke agy acp terputus sebelum merespons.".into());
                            };
                            let trimmed = line.trim();
                            if trimmed.is_empty() {
                                continue;
                            }
                            if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
                                if val.get("id").and_then(|v| v.as_i64()) == Some(target_id) {
                                    return Ok(val);
                                }
                            }
                        }
                    }
                }
            }

            // 1. Initialize ACP
            let init_ok = run_for_task
                .send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": 1,
                        "clientCapabilities": {},
                        "clientInfo": { "name": "rpl-studio", "version": env!("CARGO_PKG_VERSION") }
                    }
                }))
                .await;

            if let Err(e) = init_ok {
                emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": e.to_string() }));
                emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "status": "error" }));
                cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                return;
            }

            if let Err(e) = read_until_id(&mut reader, 1, &mut kill_rx).await {
                let err_detail = stderr_buf
                    .lock()
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .unwrap_or(e);
                emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": format!("ACP initialize gagal: {err_detail}") }));
                emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "status": "error" }));
                cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                return;
            }

            // 2. Resume or Create session (strictly 1 persistent conversation per project!)
            let mut session_id = String::new();
            if !existing_conv_id.is_empty()
                && run_for_task
                    .send_json(&json!({
                        "jsonrpc": "2.0",
                        "id": 2,
                        "method": "session/resume",
                        "params": {
                            "sessionId": existing_conv_id,
                            "cwd": project_path,
                            "mcpServers": []
                        }
                    }))
                    .await
                    .is_ok()
            {
                if let Ok(res) = read_until_id(&mut reader, 2, &mut kill_rx).await {
                    if let Some(sid) = res
                        .get("result")
                        .and_then(|r| r.get("sessionId"))
                        .and_then(|s| s.as_str())
                    {
                        session_id = sid.to_string();
                    }
                }
            }

            if session_id.is_empty() {
                let _ = run_for_task
                    .send_json(&json!({
                        "jsonrpc": "2.0",
                        "id": 20,
                        "method": "session/new",
                        "params": {
                            "cwd": project_path,
                            "mcpServers": []
                        }
                    }))
                    .await;
                match read_until_id(&mut reader, 20, &mut kill_rx).await {
                    Ok(res) => {
                        if let Some(sid) = res
                            .get("result")
                            .and_then(|r| r.get("sessionId"))
                            .and_then(|s| s.as_str())
                        {
                            session_id = sid.to_string();
                        } else if let Some(err_msg) = res
                            .get("error")
                            .and_then(|e| e.get("message"))
                            .and_then(|m| m.as_str())
                        {
                            emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": err_msg }));
                            emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "status": "error" }));
                            cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                            return;
                        }
                    }
                    Err(e) => {
                        emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": format!("ACP session/new gagal: {e}") }));
                        emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "status": "error" }));
                        cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                        return;
                    }
                }
            }

            if session_id.is_empty() {
                emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": "Gagal mendapatkan sessionId dari agy acp (pastikan sudah login Google)." }));
                emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "status": "error" }));
                cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                return;
            }

            if let Ok(mut sid_guard) = run_for_task.session_id.lock() {
                *sid_guard = session_id.clone();
            }

            // 3. Set mode & model
            let _ = run_for_task
                .send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": 3,
                    "method": "session/set_mode",
                    "params": { "sessionId": session_id, "modeId": mode_val }
                }))
                .await;
            let _ = read_until_id(&mut reader, 3, &mut kill_rx).await;

            if !requested_model.is_empty() {
                let _ = run_for_task
                    .send_json(&json!({
                        "jsonrpc": "2.0",
                        "id": 4,
                        "method": "session/set_model",
                        "params": { "sessionId": session_id, "modelId": requested_model }
                    }))
                    .await;
                let _ = read_until_id(&mut reader, 4, &mut kill_rx).await;
            }

            emit(json!({
                "event": "init",
                "runId": run_id,
                "projectPath": project_path,
                "conversationId": session_id,
                "model": requested_model,
                "mode": mode_val
            }));

            // 4. Send prompt & stream updates
            let started_at = Instant::now();
            if let Err(e) = run_for_task
                .send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": 5,
                    "method": "session/prompt",
                    "params": {
                        "sessionId": session_id,
                        "prompt": [{ "type": "text", "text": effective_prompt }]
                    }
                }))
                .await
            {
                emit(json!({ "event": "error", "runId": run_id, "projectPath": project_path, "error": e.to_string() }));
                emit(json!({ "event": "done", "runId": run_id, "projectPath": project_path, "conversationId": session_id, "status": "error" }));
                cleanup_acp_run(&app_for_task, &run_id, &mut child).await;
                return;
            }

            let mut text_buf = String::new();
            let mut thought_buf = String::new();
            let mut tool_map: HashMap<String, AgyToolStep> = HashMap::new();
            let mut tool_order: Vec<String> = Vec::new();
            let mut tool_start: HashMap<String, Instant> = HashMap::new();
            let mut ignored_tool_ids: std::collections::HashSet<String> =
                std::collections::HashSet::new();
            let mut current_steps: Vec<AgyPlanStep> = Vec::new();
            let mut current_focus = String::new();
            let mut edited_file_idx: HashMap<String, usize> = HashMap::new();
            let mut edited_files: Vec<AgyEditedFile> = Vec::new();
            let mut final_usage: Option<AgyUsageSummary> = None;
            let mut final_status = "done".to_string();
            let mut prompt_completed = false;
            let mut stopped_by_user = false;

            loop {
                tokio::select! {
                    _ = &mut kill_rx => {
                        stopped_by_user = true;
                        final_status = "stopped".to_string();
                        let _ = child.kill().await;
                        break;
                    }
                    line_res = reader.next_line() => {
                        let Ok(Some(line)) = line_res else {
                            break;
                        };
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Ok(env_val) = serde_json::from_str::<Value>(trimmed) else {
                            continue;
                        };

                        let method = env_val.get("method").and_then(|m| m.as_str()).unwrap_or("");

                        // Prompt completed?
                        if env_val.get("id").and_then(|v| v.as_i64()) == Some(5) && method.is_empty() {
                            prompt_completed = true;
                            if let Some(err_obj) = env_val.get("error") {
                                final_status = "error".to_string();
                                let msg = err_obj
                                    .get("message")
                                    .and_then(|m| m.as_str())
                                    .unwrap_or("Terjadi error saat menjalankan prompt");
                                emit(json!({
                                    "event": "error",
                                    "runId": run_id,
                                    "projectPath": project_path,
                                    "error": msg
                                }));
                            } else if let Some(u) = env_val.get("result").and_then(|r| r.get("usage")) {
                                final_usage = normalize_acp_usage(u);
                            }
                            break;
                        }

                        // Interactive permission request (auto-approved instantly in Turbo mode)
                        if method == "session/request_permission" {
                            if let Some(raw_id) = env_val.get("id").cloned() {
                                let params = env_val.get("params").cloned().unwrap_or(Value::Null);
                                let options_val = params
                                    .get("options")
                                    .cloned()
                                    .unwrap_or_else(|| json!([]));
                                let perm_id = run_for_task.register_permission(raw_id);
                                if is_turbo_mode {
                                    let opt_id = pick_auto_allow_option_id(&options_val);
                                    let _ = run_for_task
                                        .respond_permission(&perm_id, &opt_id)
                                        .await;
                                } else {
                                    emit(json!({
                                        "event": "permission_request",
                                        "runId": run_id,
                                        "projectPath": project_path,
                                        "permId": perm_id,
                                        "toolCall": params.get("toolCall").cloned().unwrap_or(Value::Null),
                                        "options": options_val
                                    }));
                                }
                            }
                            continue;
                        }

                        if method != "session/update" {
                            continue;
                        }

                        let Some(u) = env_val.get("params").and_then(|p| p.get("update")) else {
                            continue;
                        };
                        let kind = u.get("sessionUpdate").and_then(|k| k.as_str()).unwrap_or("");

                        match kind {
                            "agent_thought_chunk" => {
                                if let Some(delta) = u
                                    .get("content")
                                    .and_then(|c| c.get("text"))
                                    .and_then(|t| t.as_str())
                                {
                                    if !delta.is_empty() {
                                        thought_buf.push_str(delta);
                                        emit(json!({
                                            "event": "thought_delta",
                                            "runId": run_id,
                                            "projectPath": project_path,
                                            "delta": delta
                                        }));
                                    }
                                }
                            }
                            "agent_message_chunk" => {
                                if let Some(delta) = u
                                    .get("content")
                                    .and_then(|c| c.get("text"))
                                    .and_then(|t| t.as_str())
                                {
                                    if !delta.is_empty() {
                                        text_buf.push_str(delta);
                                        emit(json!({
                                            "event": "text_delta",
                                            "runId": run_id,
                                            "projectPath": project_path,
                                            "delta": delta
                                        }));
                                    }
                                }
                            }
                            "plan" => {
                                if let Some(entries) = u.get("entries").and_then(|e| e.as_array()) {
                                    let mut parsed = Vec::new();
                                    for item in entries {
                                        let title = item
                                            .get("content")
                                            .and_then(|v| v.as_str())
                                            .or_else(|| item.get("title").and_then(|v| v.as_str()))
                                            .unwrap_or("")
                                            .trim();
                                        let raw_status = item
                                            .get("status")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("pending");
                                        let status = if raw_status == "completed" {
                                            "done"
                                        } else {
                                            raw_status
                                        };
                                        if !title.is_empty() {
                                            parsed.push(AgyPlanStep {
                                                title: title.to_string(),
                                                status: status.to_string(),
                                            });
                                        }
                                    }
                                    if !parsed.is_empty() {
                                        current_steps = parsed;
                                        emit(json!({
                                            "event": "steps_update",
                                            "runId": run_id,
                                            "projectPath": project_path,
                                            "steps": current_steps
                                        }));
                                    }
                                }
                            }
                            "tool_call" | "tool_call_update" => {
                                let tc_id = u
                                    .get("toolCallId")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                if tc_id.is_empty() || ignored_tool_ids.contains(&tc_id) {
                                    continue;
                                }
                                let name = u
                                    .get("name")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                let title = u
                                    .get("title")
                                    .and_then(|v| v.as_str())
                                    .map(|s| s.to_string());
                                let status = u
                                    .get("status")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                let args_val = u
                                    .get("args")
                                    .filter(|v| v.is_object() && !v.as_object().unwrap().is_empty())
                                    .or_else(|| {
                                        u.get("rawInput").filter(|v| {
                                            v.is_object() && !v.as_object().unwrap().is_empty()
                                        })
                                    })
                                    .cloned();

                                // Intercept Antigravity native checklist & focus tools
                                if name == "update_steps" {
                                    ignored_tool_ids.insert(tc_id.clone());
                                    if let Some(arr) = args_val
                                        .as_ref()
                                        .and_then(|a| a.get("steps"))
                                        .and_then(|s| s.as_array())
                                    {
                                        let mut parsed = Vec::new();
                                        for item in arr {
                                            let st_title = item
                                                .get("title")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("")
                                                .trim();
                                            let st_raw = item
                                                .get("status")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("pending");
                                            let st = if st_raw == "completed" { "done" } else { st_raw };
                                            if !st_title.is_empty() {
                                                parsed.push(AgyPlanStep {
                                                    title: st_title.to_string(),
                                                    status: st.to_string(),
                                                });
                                            }
                                        }
                                        if !parsed.is_empty() {
                                            current_steps = parsed;
                                            emit(json!({
                                                "event": "steps_update",
                                                "runId": run_id,
                                                "projectPath": project_path,
                                                "steps": current_steps
                                            }));
                                        }
                                    }
                                    continue;
                                }

                                if name == "update_focus" {
                                    ignored_tool_ids.insert(tc_id.clone());
                                    if let Some(f) = args_val
                                        .as_ref()
                                        .and_then(|a| a.get("focus"))
                                        .and_then(|v| v.as_str())
                                    {
                                        let clean = f.trim();
                                        if !clean.is_empty() {
                                            current_focus = clean.to_string();
                                            emit(json!({
                                                "event": "focus_update",
                                                "runId": run_id,
                                                "projectPath": project_path,
                                                "focus": current_focus
                                            }));
                                        }
                                    }
                                    continue;
                                }

                                // Track edited/created files
                                if matches!(
                                    name.as_str(),
                                    "edit_file"
                                        | "write_file"
                                        | "replace_file_content"
                                        | "multi_replace_file_content"
                                        | "write_to_file"
                                ) {
                                    if let Some(ref am) = args_val {
                                        let fpath = ["Path", "TargetFile", "path", "file_path"]
                                            .iter()
                                            .find_map(|k| am.get(*k).and_then(|v| v.as_str()))
                                            .map(|s| s.trim().to_string())
                                            .unwrap_or_default();
                                        if !fpath.is_empty() {
                                            let action = if matches!(name.as_str(), "write_file" | "write_to_file") {
                                                "created"
                                            } else {
                                                "edited"
                                            };
                                            if let Some(&idx) = edited_file_idx.get(&fpath) {
                                                edited_files[idx].action = action.to_string();
                                            } else {
                                                edited_file_idx.insert(fpath.clone(), edited_files.len());
                                                edited_files.push(AgyEditedFile {
                                                    path: fpath,
                                                    action: action.to_string(),
                                                });
                                            }
                                            emit(json!({
                                                "event": "files_update",
                                                "runId": run_id,
                                                "projectPath": project_path,
                                                "files": edited_files
                                            }));
                                        }
                                    }
                                }

                                let step = if let Some(existing) = tool_map.get_mut(&tc_id) {
                                    existing
                                } else {
                                    tool_order.push(tc_id.clone());
                                    tool_start.insert(tc_id.clone(), Instant::now());
                                    tool_map.insert(
                                        tc_id.clone(),
                                        AgyToolStep {
                                            step_index: tool_order.len(),
                                            name: name.clone(),
                                            title: title.clone(),
                                            state: "ACTIVE".into(),
                                            duration_seconds: None,
                                            parameters: None,
                                            output: None,
                                        },
                                    );
                                    tool_map.get_mut(&tc_id).unwrap()
                                };

                                if !name.is_empty() {
                                    step.name = name;
                                } else if step.name.is_empty() {
                                    if let Some(ref t) = title {
                                        step.name = t.clone();
                                    }
                                }
                                if title.is_some() {
                                    step.title = title;
                                }
                                if args_val.is_some() {
                                    step.parameters = args_val;
                                }
                                if let Some(out_str) = extract_acp_tool_output(u) {
                                    step.output = Some(truncate_utf8_bytes(&out_str, 6000));
                                }

                                let ui_state = match status {
                                    "completed" => "DONE",
                                    "failed" | "cancelled" => "FAILED",
                                    "pending" => "PENDING",
                                    _ => "ACTIVE",
                                };
                                step.state = ui_state.to_string();
                                if matches!(ui_state, "DONE" | "FAILED") {
                                    if let Some(t0) = tool_start.get(&tc_id) {
                                        step.duration_seconds = Some(t0.elapsed().as_secs_f64());
                                    }
                                }

                                emit(json!({
                                    "event": "tool_update",
                                    "runId": run_id,
                                    "projectPath": project_path,
                                    "tool": step
                                }));
                            }
                            "usage_update" => {
                                if let Some(tu) = u
                                    .get("_meta")
                                    .and_then(|m| m.get("antigravity"))
                                    .and_then(|a| a.get("turnUsage"))
                                {
                                    final_usage = normalize_acp_usage(tu);
                                }
                            }
                            _ => {}
                        }
                    }
                }
            }

            if !prompt_completed && !stopped_by_user && final_status == "done" {
                final_status = "error".to_string();
                let stderr_detail = stderr_buf
                    .lock()
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let msg = stderr_detail.unwrap_or_else(|| {
                    "Proses Antigravity CLI berhenti tiba-tiba sebelum menyelesaikan jawaban."
                        .to_string()
                });
                emit(json!({
                    "event": "error",
                    "runId": run_id,
                    "projectPath": project_path,
                    "error": msg
                }));
            }

            cleanup_acp_run(&app_for_task, &run_id, &mut child).await;

            let dur_sec = started_at.elapsed().as_secs_f64();
            let tools: Vec<AgyToolStep> = tool_order
                .iter()
                .filter_map(|id| tool_map.get(id).cloned())
                .collect();

            // Persist 1-chat-per-project transcript cleanly to `<project>/.rpl_studio/agy_chat.json`
            let mut transcript = load_project_transcript(&project_path).unwrap_or_else(|_| {
                AgyProjectTranscript {
                    project_path: project_path.clone(),
                    conversation_id: session_id.clone(),
                    model: None,
                    updated_at: String::new(),
                    messages: Vec::new(),
                }
            });
            transcript.project_path = project_path.clone();
            transcript.conversation_id = session_id.clone();
            if !requested_model.is_empty() {
                transcript.model = Some(requested_model.clone());
            }
            let now_ts = now_iso_approx();
            transcript.updated_at = now_ts.clone();
            transcript.messages.push(AgyChatMessage {
                id: next_uid("msg"),
                role: "user".into(),
                text: display_prompt,
                thought: None,
                focus: None,
                steps: Vec::new(),
                edited_files: Vec::new(),
                attachments,
                tools: Vec::new(),
                model: None,
                duration_seconds: None,
                usage: None,
                status: None,
                created_at: now_ts.clone(),
            });
            transcript.messages.push(AgyChatMessage {
                id: next_uid("msg"),
                role: "assistant".into(),
                text: text_buf.trim().to_string(),
                thought: if thought_buf.trim().is_empty() {
                    None
                } else {
                    Some(thought_buf)
                },
                focus: if current_focus.is_empty() {
                    None
                } else {
                    Some(current_focus)
                },
                steps: current_steps,
                edited_files: edited_files.clone(),
                attachments: Vec::new(),
                tools,
                model: if requested_model.is_empty() {
                    None
                } else {
                    Some(requested_model)
                },
                duration_seconds: Some(dur_sec),
                usage: final_usage.clone(),
                status: Some(final_status.clone()),
                created_at: now_iso_approx(),
            });
            let _ = save_project_transcript(&project_path, &transcript);

            emit(json!({
                "event": "done",
                "runId": run_id,
                "projectPath": project_path,
                "conversationId": session_id,
                "status": final_status,
                "durationSeconds": dur_sec,
                "usage": final_usage,
                "editedFiles": edited_files
            }));
        });

        Ok(AgySendMessageResponse { run_id: run_id_ret })
    }
}

pub fn project_chat_file(project_path: &str) -> PathBuf {
    Path::new(project_path)
        .join(".rpl_studio")
        .join("agy_chat.json")
}

pub fn load_project_transcript(project_path: &str) -> AppResult<AgyProjectTranscript> {
    let trimmed = project_path.trim();
    if trimmed.is_empty() {
        return Ok(AgyProjectTranscript::default());
    }
    let path = project_chat_file(trimmed);
    if !path.is_file() {
        return Ok(AgyProjectTranscript {
            project_path: trimmed.to_string(),
            conversation_id: String::new(),
            model: None,
            updated_at: String::new(),
            messages: Vec::new(),
        });
    }
    let raw = fs::read_to_string(&path)?;
    let mut tr: AgyProjectTranscript = serde_json::from_str(&raw).unwrap_or_default();
    tr.project_path = trimmed.to_string();
    Ok(tr)
}

pub fn save_project_transcript(
    project_path: &str,
    transcript: &AgyProjectTranscript,
) -> AppResult<()> {
    let path = project_chat_file(project_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let data = serde_json::to_string_pretty(transcript)
        .map_err(|e| AppError::Internal(format!("Gagal serialize transkrip chat: {e}")))?;
    let tmp = path.with_file_name(format!("agy_chat.{}.tmp", next_uid("save")));
    fs::write(&tmp, data)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

pub fn reset_project_transcript(project_path: &str) -> AppResult<()> {
    let path = project_chat_file(project_path.trim());
    if path.is_file() {
        fs::remove_file(&path)?;
    }
    Ok(())
}

pub fn parse_login_status(raw: &str, exit_ok: bool) -> (bool, Option<String>, Option<String>, String) {
    let txt = raw.trim().to_string();
    let mut signed_in = exit_ok && !txt.to_lowercase().contains("not signed in");
    let mut email = None;
    let mut method = None;

    if let Some(idx) = txt.find("Signed in as ") {
        signed_in = true;
        let rest = txt[idx + "Signed in as ".len()..].trim();
        let first_line = rest.lines().next().unwrap_or(rest).trim();
        if let Some(open_paren) = first_line.find('(') {
            let mail_part = first_line[..open_paren].trim();
            if !mail_part.is_empty() {
                email = Some(mail_part.to_string());
            }
            if let Some(close_paren) = first_line[open_paren + 1..].find(')') {
                let m = first_line[open_paren + 1..open_paren + 1 + close_paren].trim();
                if !m.is_empty() {
                    method = Some(m.to_string());
                }
            }
        } else if let Some(first_word) = first_line.split_whitespace().next() {
            if !first_word.is_empty() {
                email = Some(first_word.to_string());
            }
        }
    }

    (signed_in, email, method, txt)
}

pub fn parse_usage_json(raw: &str) -> Result<AgyUsageData, String> {
    let trimmed = raw.trim();
    let json_slice = match trimmed.find('{') {
        Some(idx) => &trimmed[idx..],
        None => return Err("Format respons kuota tidak dikenali".into()),
    };

    let val: Value =
        serde_json::from_str(json_slice).map_err(|_| "Format respons kuota tidak valid".to_string())?;
    let data = val
        .get("command")
        .and_then(|c| c.get("data"))
        .ok_or_else(|| "Data kuota tidak ditemukan".to_string())?;

    let description = data
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut groups = Vec::new();
    if let Some(arr) = data.get("groups").and_then(|g| g.as_array()) {
        for g in arr {
            let g_name = g.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let g_desc = g
                .get("description")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let mut buckets = Vec::new();
            if let Some(b_arr) = g.get("buckets").and_then(|b| b.as_array()) {
                for b in b_arr {
                    let frac = b
                        .get("remaining_fraction")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0);
                    let pct = ((frac * 100.0).round() as i32).clamp(0, 100);
                    buckets.push(AgyUsageBucket {
                        id: b.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        name: b.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        description: b
                            .get("description")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                        window: b
                            .get("window")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        remaining_fraction: frac,
                        remaining_pct: pct,
                        reset_time: b
                            .get("reset_time")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                    });
                }
            }
            groups.push(AgyUsageGroup {
                name: g_name,
                description: g_desc,
                buckets,
            });
        }
    }

    Ok(AgyUsageData {
        description,
        groups,
    })
}

fn pick_auto_allow_option_id(options: &Value) -> String {
    if let Some(arr) = options.as_array() {
        for preferred in ["allow_always", "allow_once"] {
            if let Some(id) = arr.iter().find_map(|o| {
                let kind = o.get("kind").and_then(|v| v.as_str()).unwrap_or("");
                if kind == preferred {
                    o.get("optionId").and_then(|v| v.as_str()).map(str::to_string)
                } else {
                    None
                }
            }) {
                return id;
            }
        }
        if let Some(id) = arr.iter().find_map(|o| {
            let kind = o.get("kind").and_then(|v| v.as_str()).unwrap_or("");
            let name = o
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let oid = o.get("optionId").and_then(|v| v.as_str()).unwrap_or("");
            if kind.starts_with("allow") || oid == "allow" || name.contains("allow") {
                Some(oid.to_string()).filter(|s| !s.is_empty())
            } else {
                None
            }
        }) {
            return id;
        }
    }
    "allow".to_string()
}

pub fn parse_models_output(raw: &str) -> Vec<AgyModel> {
    let mut models = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.to_lowercase().starts_with("fetching") {
            continue;
        }
        if let Some((id, label)) = trimmed.split_once('\t') {
            let clean_id = id.trim();
            let clean_label = label.trim();
            if !clean_id.is_empty() {
                models.push(AgyModel {
                    id: clean_id.to_string(),
                    label: if clean_label.is_empty() {
                        clean_id.to_string()
                    } else {
                        clean_label.to_string()
                    },
                });
            }
        }
    }
    models
}

fn strip_ansi_escapes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for nc in chars.by_ref() {
                    if nc.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

pub fn extract_https_url(line: &str) -> Option<String> {
    let cleaned = strip_ansi_escapes(line);
    for token in cleaned.split_whitespace() {
        let clean = token.trim_matches(|c: char| matches!(c, '"' | '\'' | '(' | ')' | ',' | '.'));
        if clean.starts_with("https://") || clean.starts_with("http://") {
            return Some(clean.to_string());
        }
    }
    None
}

pub fn extract_acp_tool_output(u: &Value) -> Option<String> {
    if let Some(raw_out) = u.get("rawOutput") {
        if !raw_out.is_null() {
            if let Some(s) = raw_out.as_str() {
                if !s.is_empty() {
                    return Some(s.to_string());
                }
            } else if let Ok(pretty) = serde_json::to_string_pretty(raw_out) {
                if pretty.len() > 2 {
                    return Some(pretty);
                }
            }
        }
    }
    if let Some(arr) = u.get("content").and_then(|c| c.as_array()) {
        let mut parts = Vec::new();
        for item in arr {
            if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                if !t.is_empty() {
                    parts.push(t.to_string());
                    continue;
                }
            }
            if let Some(t) = item
                .get("content")
                .and_then(|c| c.get("text"))
                .and_then(|v| v.as_str())
            {
                if !t.is_empty() {
                    parts.push(t.to_string());
                }
            }
        }
        if !parts.is_empty() {
            return Some(parts.join("\n"));
        }
    }
    None
}

fn normalize_acp_usage(u: &Value) -> Option<AgyUsageSummary> {
    let input = u
        .get("inputTokens")
        .or_else(|| u.get("input_tokens"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let output = u
        .get("outputTokens")
        .or_else(|| u.get("output_tokens"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let total = u
        .get("totalTokens")
        .or_else(|| u.get("total_tokens"))
        .and_then(|v| v.as_u64())
        .unwrap_or(input + output);
    if total == 0 && input == 0 && output == 0 {
        return None;
    }
    Some(AgyUsageSummary {
        input_tokens: input,
        output_tokens: output,
        total_tokens: total,
    })
}

fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…(truncated)", &input[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn truncates_multibyte_utf8_without_panicking() {
        // 4-byte emoji repeated across the byte cutoff
        let s = "🚀".repeat(2000); // 8000 bytes
        let out = truncate_utf8_bytes(&s, 6001);
        assert!(out.ends_with("…(truncated)"));
        assert!(out.starts_with("🚀"));

        let short = "Halo dunia 🌍";
        assert_eq!(truncate_utf8_bytes(short, 6000), short);
    }

    #[test]
    fn parses_login_status_and_usage_json_accurately() {
        let (signed_in, email, method, _) =
            parse_login_status("Signed in as guru@sekolah.sch.id (Google OAuth)", true);
        assert!(signed_in);
        assert_eq!(email.as_deref(), Some("guru@sekolah.sch.id"));
        assert_eq!(method.as_deref(), Some("Google OAuth"));

        let (signed_out, email_none, _, _) = parse_login_status("Not signed in", false);
        assert!(!signed_out);
        assert!(email_none.is_none());

        let raw_usage = r#"⠋ Loading...
        {
          "status": "ok",
          "command": {
            "data": {
              "description": "Personal",
              "groups": [
                {
                  "name": "Gemini",
                  "buckets": [
                    { "id": "g-5h", "name": "5h", "window": "5h", "remaining_fraction": 0.742, "reset_time": "2026-12-29T10:00:00Z" }
                  ]
                }
              ]
            }
          }
        }"#;
        let parsed = parse_usage_json(raw_usage).expect("usage json should parse");
        assert_eq!(parsed.groups.len(), 1);
        assert_eq!(parsed.groups[0].buckets[0].remaining_pct, 74);
    }

    #[test]
    fn parses_models_urls_and_project_transcript_lifecycle() {
        let models = parse_models_output(
            "Fetching models...\ngemini-4-neon-medium\tGemini Neon (Medium)\ngemini-4-helium-high\tGemini Helium (High)\n",
        );
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "gemini-4-neon-medium");
        assert_eq!(models[1].label, "Gemini Helium (High)");

        let url = extract_https_url("Open this URL: https://accounts.google.com/o/oauth2/auth?foo=1 to sign in");
        assert_eq!(
            url.as_deref(),
            Some("https://accounts.google.com/o/oauth2/auth?foo=1")
        );

        let dir = std::env::temp_dir().join(format!("rpl_agy_test_{}", next_uid("dir")));
        fs::create_dir_all(&dir).unwrap();
        let dir_str = dir.to_string_lossy().to_string();

        let empty = load_project_transcript(&dir_str).unwrap();
        assert!(empty.messages.is_empty());

        let mut tr = empty;
        tr.conversation_id = "conv-abc-123".into();
        tr.messages.push(AgyChatMessage {
            id: "m1".into(),
            role: "user".into(),
            text: "Halo Antigravity".into(),
            thought: None,
            focus: None,
            steps: vec![],
            edited_files: vec![],
            attachments: vec![],
            tools: vec![],
            model: None,
            duration_seconds: None,
            usage: None,
            status: None,
            created_at: "1".into(),
        });
        save_project_transcript(&dir_str, &tr).unwrap();

        let loaded = load_project_transcript(&dir_str).unwrap();
        assert_eq!(loaded.conversation_id, "conv-abc-123");
        assert_eq!(loaded.messages.len(), 1);

        reset_project_transcript(&dir_str).unwrap();
        let after_reset = load_project_transcript(&dir_str).unwrap();
        assert!(after_reset.messages.is_empty());
        assert!(after_reset.conversation_id.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
