use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

use crate::core::error::{AppError, AppResult};
use crate::features::classroom::models::ClassroomPacket;

pub const MAX_ATTACHMENT_BYTES: usize = 20 * 1024 * 1024;

fn chat_db_path(project_path: &str) -> AppResult<PathBuf> {
    let root = Path::new(project_path);
    let rpl_dir = root.join(".rpl_studio");
    fs::create_dir_all(&rpl_dir)?;
    Ok(rpl_dir.join("chat.db"))
}

fn open_chat_db(project_path: &str) -> AppResult<Connection> {
    let db_path = chat_db_path(project_path)?;
    let conn = Connection::open(db_path)
        .map_err(|e| AppError::Internal(format!("Gagal membuka chat.db: {e}")))?;

    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA busy_timeout = 5000;
         CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            room_code TEXT NOT NULL,
            uuid TEXT NOT NULL,
            name TEXT NOT NULL,
            avatar TEXT NOT NULL,
            text TEXT NOT NULL,
            file_name TEXT,
            file_base64 TEXT,
            is_mine INTEGER NOT NULL DEFAULT 0,
            timestamp INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_code, timestamp);",
    )
    .map_err(|e| AppError::Internal(format!("Gagal inisialisasi tabel chat: {e}")))?;

    Ok(conn)
}

fn normalize_room_code(room_code: &str) -> String {
    room_code.trim().to_ascii_uppercase()
}

pub fn save_chat_message(
    project_path: &str,
    room_code: &str,
    packet: &ClassroomPacket,
) -> AppResult<()> {
    if project_path.trim().is_empty() {
        return Ok(());
    }
    let norm_code = normalize_room_code(room_code);
    let conn = open_chat_db(project_path)?;
    let ts = packet.timestamp.unwrap_or_else(current_epoch_ms) as i64;
    conn.execute(
        "INSERT INTO messages (room_code, uuid, name, avatar, text, file_name, file_base64, is_mine, timestamp)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            norm_code,
            packet.uuid,
            packet.name,
            packet.avatar,
            packet.text,
            packet.file_name,
            packet.file_base64,
            if packet.is_mine { 1 } else { 0 },
            ts,
        ],
    )
    .map_err(|e| AppError::Internal(format!("Gagal menyimpan pesan chat: {e}")))?;
    Ok(())
}

pub fn load_chat_history(project_path: &str, room_code: &str) -> AppResult<Vec<ClassroomPacket>> {
    if project_path.trim().is_empty() {
        return Ok(Vec::new());
    }
    let norm_code = normalize_room_code(room_code);
    let conn = open_chat_db(project_path)?;
    let mut stmt = conn
        .prepare(
            "SELECT uuid, name, avatar, text, file_name, file_base64, is_mine, timestamp
             FROM (
                 SELECT id, uuid, name, avatar, text, file_name, file_base64, is_mine, timestamp
                 FROM messages
                 WHERE UPPER(room_code) = ?1
                 ORDER BY id DESC
                 LIMIT 300
             )
             ORDER BY id ASC",
        )
        .map_err(|e| AppError::Internal(format!("Gagal query riwayat chat: {e}")))?;

    let rows = stmt
        .query_map(params![norm_code], |row| {
            let is_mine_int: i64 = row.get(6)?;
            let ts: i64 = row.get(7)?;
            Ok(ClassroomPacket {
                uuid: row.get(0)?,
                name: row.get(1)?,
                avatar: row.get(2)?,
                text: row.get(3)?,
                file_name: row.get(4)?,
                file_base64: row.get(5)?,
                is_mine: is_mine_int != 0,
                event_type: "chat".to_string(),
                selection_start: None,
                selection_end: None,
                selection_start_line: None,
                selection_start_column: None,
                selection_end_line: None,
                selection_end_column: None,
                timestamp: Some(ts.max(0) as u64),
                students: None,
            })
        })
        .map_err(|e| AppError::Internal(format!("Gagal membaca baris chat: {e}")))?;

    let mut messages = Vec::new();
    for item in rows {
        if let Ok(msg) = item {
            messages.push(msg);
        }
    }
    Ok(messages)
}

pub fn current_epoch_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn sqlite_chat_persists_and_loads_messages_by_room() {
        let dir = env::temp_dir().join(format!("rpl_chat_test_{}", current_epoch_ms()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let project = dir.to_string_lossy().to_string();

        let msg = ClassroomPacket {
            uuid: "u-1".into(),
            name: "Budi".into(),
            avatar: "Budi".into(),
            text: "Halo kelas!".into(),
            file_name: Some("catatan.txt".into()),
            file_base64: Some("aGFsbw==".into()),
            is_mine: true,
            event_type: "chat".into(),
            selection_start: None,
            selection_end: None,
            selection_start_line: None,
            selection_start_column: None,
            selection_end_line: None,
            selection_end_column: None,
            timestamp: Some(1_700_000_000_000),
            students: None,
        };

        save_chat_message(&project, "KELAS-A", &msg).unwrap();
        let loaded = load_chat_history(&project, "KELAS-A").unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].text, "Halo kelas!");
        assert_eq!(loaded[0].file_name.as_deref(), Some("catatan.txt"));
        assert!(loaded[0].is_mine);

        let other = load_chat_history(&project, "KELAS-B").unwrap();
        assert!(other.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
