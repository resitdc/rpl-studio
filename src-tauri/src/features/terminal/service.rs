use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::core::error::{AppError, AppResult};
use crate::features::terminal::models::{
    ConsoleCommandRequest, ConsoleCommandResponse, SpawnTerminalRequest, SpawnTerminalResponse,
};

#[cfg(all(desktop, not(feature = "playstore")))]
use std::io::{Read, Write};
#[cfg(all(desktop, not(feature = "playstore")))]
use std::sync::Mutex;
#[cfg(all(desktop, not(feature = "playstore")))]
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
#[cfg(all(desktop, not(feature = "playstore")))]
use tauri::{AppHandle, Emitter};
#[cfg(all(desktop, not(feature = "playstore")))]
use crate::features::terminal::models::{TerminalExitEvent, TerminalOutputEvent};

static SESSION_COUNTER: AtomicU64 = AtomicU64::new(1);

fn next_session_id() -> String {
    let n = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("term-{n}")
}

fn parse_semver_parts(s: &str) -> Vec<u64> {
    s.split(|c: char| !c.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse::<u64>().ok())
        .collect()
}

/// Collects installed runtime binary directories under `<app_data_dir>/runtimes`
/// sorted newest-version-first so desktop shells match the Run button's version preference.
pub fn collect_runtime_bin_dirs(app_data_dir: &Path) -> Vec<PathBuf> {
    let runtimes_dir = app_data_dir.join("runtimes");
    if !runtimes_dir.is_dir() {
        return Vec::new();
    }

    let mut dirs = Vec::new();
    let Ok(entries) = fs::read_dir(&runtimes_dir) else {
        return dirs;
    };

    let mut sorted_entries: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    sorted_entries.sort_by(|a, b| {
        let an = a.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let bn = b.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let (al, av) = an.split_once('-').unwrap_or((&an, ""));
        let (bl, bv) = bn.split_once('-').unwrap_or((&bn, ""));
        al.cmp(bl)
            .then_with(|| parse_semver_parts(bv).cmp(&parse_semver_parts(av)))
            .then_with(|| bn.cmp(&an))
    });

    for entry in sorted_entries {
        let dir_name = entry
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let lang = dir_name.split('-').next().unwrap_or("");

        let candidates = [
            entry.join("bin"),
            entry.join(lang).join("bin"),
            entry.clone(),
        ];
        for candidate in candidates {
            if candidate.is_dir() && !dirs.contains(&candidate) {
                dirs.push(candidate);
            }
        }
    }

    dirs
}

fn split_shell_tokens(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;

    for ch in input.chars() {
        if escaped {
            current.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' && quote != Some('\'') {
            escaped = true;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else {
                current.push(ch);
            }
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            continue;
        }
        if ch.is_whitespace() {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
        } else {
            current.push(ch);
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

/// Safe in-process console command runner used on Mobile / Play Store builds
/// (zero `execve`, runs built-in file commands & native Rakoda scripts).
pub fn run_console_command(req: &ConsoleCommandRequest) -> AppResult<ConsoleCommandResponse> {
    let cwd = PathBuf::from(&req.cwd);
    let trimmed = req.command.trim();
    if trimmed.is_empty() {
        return Ok(ConsoleCommandResponse {
            output: String::new(),
            cwd: req.cwd.clone(),
            clear: false,
        });
    }

    let tokens = split_shell_tokens(trimmed);
    let cmd = tokens.first().map(|s| s.as_str()).unwrap_or("");
    let rest: Vec<&str> = tokens.iter().skip(1).map(|s| s.as_str()).collect();

    match cmd {
        "help" => Ok(ConsoleCommandResponse {
            output: [
                "Perintah tersedia di Konsol RPL Studio:",
                "  help              Tampilkan bantuan ini",
                "  pwd               Tampilkan direktori aktif",
                "  ls                Daftar isi folder aktif",
                "  cd <folder>       Pindah direktori",
                "  cat <file>        Tampilkan isi file teks",
                "  rpl <file.rpl>    Jalankan program Rakoda secara native",
                "  clear             Bersihkan layar terminal",
            ]
            .join("\r\n")
                + "\r\n",
            cwd: req.cwd.clone(),
            clear: false,
        }),
        "clear" | "cls" => Ok(ConsoleCommandResponse {
            output: String::new(),
            cwd: req.cwd.clone(),
            clear: true,
        }),
        "pwd" => Ok(ConsoleCommandResponse {
            output: format!("{}\r\n", cwd.to_string_lossy()),
            cwd: req.cwd.clone(),
            clear: false,
        }),
        "ls" | "dir" => {
            let target = rest.first().map(|p| cwd.join(p)).unwrap_or_else(|| cwd.clone());
            let mut names: Vec<String> = fs::read_dir(&target)?
                .filter_map(|e| e.ok())
                .map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    if e.path().is_dir() {
                        format!("\x1b[36m{name}/\x1b[0m")
                    } else {
                        name
                    }
                })
                .collect();
            names.sort();
            Ok(ConsoleCommandResponse {
                output: if names.is_empty() {
                    "(folder kosong)\r\n".to_string()
                } else {
                    format!("{}\r\n", names.join("  "))
                },
                cwd: req.cwd.clone(),
                clear: false,
            })
        }
        "cd" => {
            let Some(arg) = rest.first() else {
                return Ok(ConsoleCommandResponse {
                    output: format!("{}\r\n", cwd.to_string_lossy()),
                    cwd: req.cwd.clone(),
                    clear: false,
                });
            };
            let next_dir = cwd.join(arg);
            let canonical = fs::canonicalize(&next_dir).map_err(|_| {
                AppError::InvalidInput(format!("Folder tidak ditemukan: {arg}"))
            })?;
            if !canonical.is_dir() {
                return Err(AppError::InvalidInput(format!(
                    "Bukan direktori: {arg}"
                )));
            }
            let next_str = canonical.to_string_lossy().to_string();
            Ok(ConsoleCommandResponse {
                output: String::new(),
                cwd: next_str,
                clear: false,
            })
        }
        "cat" => {
            let Some(arg) = rest.first() else {
                return Err(AppError::InvalidInput("Gunakan: cat <nama_file>".into()));
            };
            let target = cwd.join(arg);
            let content = fs::read_to_string(&target).map_err(|_| {
                AppError::InvalidInput(format!("File tidak dapat dibaca: {arg}"))
            })?;
            Ok(ConsoleCommandResponse {
                output: content.replace('\n', "\r\n") + "\r\n",
                cwd: req.cwd.clone(),
                clear: false,
            })
        }
        "rpl" | "rakoda" => {
            let Some(arg) = rest.first() else {
                return Err(AppError::InvalidInput(
                    "Gunakan: rpl <file.rpl>".into(),
                ));
            };
            let target = cwd.join(arg);
            let source = fs::read_to_string(&target).map_err(|_| {
                AppError::InvalidInput(format!("File Rakoda tidak ditemukan: {arg}"))
            })?;
            match runtime::execute_string(&source) {
                Ok(out) => Ok(ConsoleCommandResponse {
                    output: out.replace('\n', "\r\n")
                        + if out.ends_with('\n') || out.is_empty() {
                            ""
                        } else {
                            "\r\n"
                        },
                    cwd: req.cwd.clone(),
                    clear: false,
                }),
                Err(err) => Ok(ConsoleCommandResponse {
                    output: format!("\x1b[31mError: {err}\x1b[0m\r\n"),
                    cwd: req.cwd.clone(),
                    clear: false,
                }),
            }
        }
        other => Ok(ConsoleCommandResponse {
            output: format!(
                "\x1b[33mPerintah '{other}' tidak tersedia di mode konsol. Ketik 'help' untuk daftar perintah.\x1b[0m\r\n"
            ),
            cwd: req.cwd.clone(),
            clear: false,
        }),
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
struct ActivePtySession {
    session_id: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[cfg(all(desktop, not(feature = "playstore")))]
impl Drop for ActivePtySession {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
pub struct TerminalState {
    session: Mutex<Option<ActivePtySession>>,
}

#[cfg(all(desktop, not(feature = "playstore")))]
impl Default for TerminalState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
impl TerminalState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(None),
        }
    }

    pub fn spawn(
        &self,
        app: AppHandle,
        app_data_dir: &Path,
        req: &SpawnTerminalRequest,
    ) -> AppResult<SpawnTerminalResponse> {
        self.kill(None)?;

        let cwd = PathBuf::from(&req.cwd);
        if !cwd.is_dir() {
            return Err(AppError::InvalidInput(format!(
                "Folder kerja terminal tidak ditemukan: {}",
                req.cwd
            )));
        }

        let shell = resolve_default_shell();
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: req.rows.max(4),
                cols: req.cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka PTY: {e}")))?;

        let mut cmd = CommandBuilder::new(&shell);
        cmd.cwd(&cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        // Prepend installed RPL Studio runtimes to PATH (avoiding Windows Path/PATH duplicates)
        let runtime_dirs = collect_runtime_bin_dirs(app_data_dir);
        if !runtime_dirs.is_empty() {
            let mut paths = runtime_dirs;
            let existing_path_key = std::env::vars_os()
                .find(|(k, _)| k.to_string_lossy().eq_ignore_ascii_case("path"));
            if let Some((orig_key, existing)) = existing_path_key {
                paths.extend(std::env::split_paths(&existing));
                if let Ok(joined) = std::env::join_paths(paths) {
                    cmd.env(orig_key, joined);
                }
            } else if let Ok(joined) = std::env::join_paths(paths) {
                cmd.env("PATH", joined);
            }
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal menjalankan shell '{shell}': {e}")))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca output PTY: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuka input PTY: {e}")))?;

        let session_id = next_session_id();
        let emit_session_id = session_id.clone();

        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        if !pending.is_empty() {
                            let text = String::from_utf8_lossy(&pending).into_owned();
                            let _ = app.emit(
                                "terminal:output",
                                TerminalOutputEvent {
                                    session_id: emit_session_id.clone(),
                                    data: text,
                                },
                            );
                        }
                        break;
                    }
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let mut valid_out = String::new();
                        let mut consumed = 0;
                        while consumed < pending.len() {
                            match std::str::from_utf8(&pending[consumed..]) {
                                Ok(valid) => {
                                    valid_out.push_str(valid);
                                    consumed = pending.len();
                                    break;
                                }
                                Err(err) => {
                                    let valid_up_to = err.valid_up_to();
                                    if valid_up_to > 0 {
                                        if let Ok(s) = std::str::from_utf8(
                                            &pending[consumed..consumed + valid_up_to],
                                        ) {
                                            valid_out.push_str(s);
                                        }
                                        consumed += valid_up_to;
                                    }
                                    if let Some(err_len) = err.error_len() {
                                        valid_out.push('\u{FFFD}');
                                        consumed += err_len;
                                    } else {
                                        // Incomplete UTF-8 sequence at chunk boundary; keep for next read
                                        break;
                                    }
                                }
                            }
                        }
                        if consumed > 0 {
                            pending.drain(..consumed);
                        }
                        if !valid_out.is_empty() {
                            let _ = app.emit(
                                "terminal:output",
                                TerminalOutputEvent {
                                    session_id: emit_session_id.clone(),
                                    data: valid_out,
                                },
                            );
                        }
                    }
                    Err(_) => break,
                }
            }
            let _ = app.emit(
                "terminal:exit",
                TerminalExitEvent {
                    session_id: emit_session_id,
                },
            );
        });

        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::Internal("Terminal state lock poisoned".into()))?;
        *guard = Some(ActivePtySession {
            session_id: session_id.clone(),
            master: pair.master,
            writer,
            child,
        });

        Ok(SpawnTerminalResponse {
            session_id,
            mode: "pty".to_string(),
            shell,
        })
    }

    pub fn write(&self, session_id: &str, data: &str) -> AppResult<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::Internal("Terminal state lock poisoned".into()))?;
        let Some(active) = guard.as_mut() else {
            return Err(AppError::InvalidInput("Sesi terminal tidak aktif.".into()));
        };
        if active.session_id != session_id {
            return Ok(());
        }
        active.writer.write_all(data.as_bytes())?;
        active.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> AppResult<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::Internal("Terminal state lock poisoned".into()))?;
        let Some(active) = guard.as_mut() else {
            return Ok(());
        };
        if active.session_id != session_id {
            return Ok(());
        }
        active
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::ExecutionFailed(format!("Gagal mengubah ukuran PTY: {e}")))?;
        Ok(())
    }

    pub fn kill(&self, session_id: Option<&str>) -> AppResult<()> {
        let mut guard = self
            .session
            .lock()
            .map_err(|_| AppError::Internal("Terminal state lock poisoned".into()))?;
        let should_kill = match (guard.as_ref(), session_id) {
            (Some(active), Some(target)) => active.session_id == target,
            (Some(_), None) => true,
            (None, _) => false,
        };
        if should_kill {
            if let Some(mut active) = guard.take() {
                let _ = active.child.kill();
                let _ = active.child.wait();
            }
        }
        Ok(())
    }
}

#[cfg(all(desktop, not(feature = "playstore")))]
fn resolve_default_shell() -> String {
    if cfg!(windows) {
        // Prefer PowerShell when available on PATH, otherwise fall back cleanly to COMSPEC / cmd.exe
        if let Some(path_var) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_var) {
                if dir.join("powershell.exe").is_file() {
                    return "powershell.exe".to_string();
                }
            }
        }
        std::env::var("COMSPEC")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "cmd.exe".to_string())
    } else {
        std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "/bin/sh".to_string())
    }
}

#[cfg(any(mobile, feature = "playstore"))]
pub struct TerminalState;

#[cfg(any(mobile, feature = "playstore"))]
impl Default for TerminalState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(any(mobile, feature = "playstore"))]
impl TerminalState {
    pub fn new() -> Self {
        Self
    }

    pub fn spawn(
        &self,
        _app: tauri::AppHandle,
        _app_data_dir: &Path,
        _req: &SpawnTerminalRequest,
    ) -> AppResult<SpawnTerminalResponse> {
        Ok(SpawnTerminalResponse {
            session_id: next_session_id(),
            mode: "console".to_string(),
            shell: "rpl-console".to_string(),
        })
    }

    pub fn write(&self, _session_id: &str, _data: &str) -> AppResult<()> {
        Ok(())
    }

    pub fn resize(&self, _session_id: &str, _cols: u16, _rows: u16) -> AppResult<()> {
        Ok(())
    }

    pub fn kill(&self, _session_id: Option<&str>) -> AppResult<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("rpl_term_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn collect_runtime_bin_dirs_finds_installed_runtime_bins() {
        let root = make_temp_dir("runtime_bins");
        let node_bin = root.join("runtimes/node-22.0.0/bin");
        let php_root = root.join("runtimes/php-8.3.0");
        fs::create_dir_all(&node_bin).unwrap();
        fs::create_dir_all(&php_root).unwrap();

        let dirs = collect_runtime_bin_dirs(&root);
        assert!(dirs.contains(&node_bin));
        assert!(dirs.contains(&php_root));

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn console_runner_executes_builtin_and_native_rakoda_script() {
        let root = make_temp_dir("console_cmd");
        fs::write(root.join("halo.rpl"), "tampilkan \"Halo dari Konsol\"").unwrap();

        let cwd = root.to_string_lossy().to_string();

        let help = run_console_command(&ConsoleCommandRequest {
            cwd: cwd.clone(),
            command: "help".into(),
        })
        .unwrap();
        assert!(help.output.contains("rpl <file.rpl>"));

        let ls = run_console_command(&ConsoleCommandRequest {
            cwd: cwd.clone(),
            command: "ls".into(),
        })
        .unwrap();
        assert!(ls.output.contains("halo.rpl"));

        let rpl = run_console_command(&ConsoleCommandRequest {
            cwd: cwd.clone(),
            command: "rpl halo.rpl".into(),
        })
        .unwrap();
        assert!(rpl.output.contains("Halo dari Konsol"));

        let clear = run_console_command(&ConsoleCommandRequest {
            cwd,
            command: "clear".into(),
        })
        .unwrap();
        assert!(clear.clear);

        let _ = fs::remove_dir_all(root);
    }
}
