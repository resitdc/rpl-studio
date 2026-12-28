use std::sync::Mutex;

use tauri::AppHandle;

use crate::core::error::AppResult;

#[cfg(desktop)]
mod platform {
    use std::path::PathBuf;
    use std::sync::mpsc::{self, RecvTimeoutError};
    use std::thread;
    use std::time::{Duration, Instant};

    use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
    use tauri::{AppHandle, Emitter};

    use crate::core::error::{AppError, AppResult};
    use crate::features::fs_explorer::models::FsChangedEvent;

    pub struct ActiveWatcher {
        _watcher: RecommendedWatcher,
        stop_tx: mpsc::Sender<()>,
    }

    impl Drop for ActiveWatcher {
        fn drop(&mut self) {
            let _ = self.stop_tx.send(());
        }
    }

    pub fn start_watcher(app: AppHandle, root_path: String) -> AppResult<ActiveWatcher> {
        let dir = PathBuf::from(&root_path);
        if !dir.is_dir() {
            return Err(AppError::InvalidInput(format!(
                "Folder watcher tidak valid: {root_path}"
            )));
        }

        let (event_tx, event_rx) = mpsc::channel::<()>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();

        let mut watcher = RecommendedWatcher::new(
            move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    // Ignore pure access/metadata noise
                    if matches!(
                        ev.kind,
                        notify::EventKind::Create(_)
                            | notify::EventKind::Modify(_)
                            | notify::EventKind::Remove(_)
                    ) {
                        let _ = event_tx.send(());
                    }
                }
            },
            Config::default(),
        )
        .map_err(|e| AppError::Internal(format!("Gagal memulai file watcher: {e}")))?;

        watcher
            .watch(&dir, RecursiveMode::Recursive)
            .map_err(|e| AppError::Internal(format!("Gagal memantau folder: {e}")))?;

        // Debounce bursts by 300ms (matching Flutter FileExplorer debounce)
        thread::spawn(move || {
            let debounce = Duration::from_millis(300);
            let mut pending_since: Option<Instant> = None;

            loop {
                if stop_rx.try_recv().is_ok() {
                    break;
                }

                let wait_time = match pending_since {
                    Some(since) => debounce.saturating_sub(since.elapsed()),
                    None => Duration::from_millis(250),
                };

                match event_rx.recv_timeout(wait_time) {
                    Ok(()) => {
                        pending_since = Some(Instant::now());
                    }
                    Err(RecvTimeoutError::Timeout) => {
                        if let Some(since) = pending_since {
                            if since.elapsed() >= debounce {
                                pending_since = None;
                                let _ = app.emit(
                                    "fs:changed",
                                    FsChangedEvent {
                                        root_path: root_path.clone(),
                                    },
                                );
                            }
                        }
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        Ok(ActiveWatcher {
            _watcher: watcher,
            stop_tx,
        })
    }
}

#[cfg(mobile)]
mod platform {
    use tauri::AppHandle;

    use crate::core::error::AppResult;

    pub struct ActiveWatcher;

    pub fn start_watcher(_app: AppHandle, _root_path: String) -> AppResult<ActiveWatcher> {
        Ok(ActiveWatcher)
    }
}

pub struct FsWatcherState {
    active: Mutex<Option<platform::ActiveWatcher>>,
}

impl FsWatcherState {
    pub fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub fn watch(&self, app: AppHandle, root_path: String) -> AppResult<()> {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
        let watcher = platform::start_watcher(app, root_path)?;
        *guard = Some(watcher);
        Ok(())
    }

    pub fn unwatch(&self) {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
    }
}

impl Default for FsWatcherState {
    fn default() -> Self {
        Self::new()
    }
}
