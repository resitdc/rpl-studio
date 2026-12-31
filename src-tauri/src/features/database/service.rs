use std::collections::HashSet;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use mysql_async::prelude::*;
use mysql_async::{Conn as MysqlConn, OptsBuilder, Value as MysqlValue};
use rusqlite::types::{Value as SqliteValue, ValueRef as SqliteValueRef};
use rusqlite::{params_from_iter, Connection as SqliteConn};
use serde_json::{Number, Value as JsonValue};
use tokio_postgres::types::Type as PgType;
use tokio_postgres::{Config as PgConfig, NoTls, SimpleQueryMessage};

use crate::core::error::{AppError, AppResult};
use crate::features::database::models::{
    AlterColumnSpec, ColumnInfo, CreateColumnSpec, DbConnectionConfig, DbEngine, QueryResult,
    RowMap,
};

fn quote_double(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn quote_backtick(ident: &str) -> String {
    format!("`{}`", ident.replace('`', "``"))
}

fn validate_identifier(name: &str, label: &str) -> AppResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(format!("{label} tidak boleh kosong.")));
    }
    if trimmed.contains('\0') {
        return Err(AppError::InvalidInput(format!("{label} tidak valid.")));
    }
    Ok(trimmed.to_string())
}

fn sqlite_path_from_config(cfg: &DbConnectionConfig) -> AppResult<String> {
    let path = cfg
        .file_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::InvalidInput("Path file SQLite tidak boleh kosong.".into()))?;
    Ok(path.to_string())
}

fn sqlite_value_ref_to_json(val: SqliteValueRef<'_>) -> JsonValue {
    match val {
        SqliteValueRef::Null => JsonValue::Null,
        SqliteValueRef::Integer(i) => JsonValue::Number(Number::from(i)),
        SqliteValueRef::Real(f) => Number::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        SqliteValueRef::Text(bytes) => {
            JsonValue::String(String::from_utf8_lossy(bytes).to_string())
        }
        SqliteValueRef::Blob(bytes) => JsonValue::String(format!("<BLOB {} B>", bytes.len())),
    }
}

fn json_to_sqlite_value(val: &JsonValue) -> SqliteValue {
    match val {
        JsonValue::Null => SqliteValue::Null,
        JsonValue::Bool(b) => SqliteValue::Integer(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqliteValue::Integer(i)
            } else if let Some(f) = n.as_f64() {
                SqliteValue::Real(f)
            } else {
                SqliteValue::Text(n.to_string())
            }
        }
        JsonValue::String(s) => SqliteValue::Text(s.clone()),
        other => SqliteValue::Text(other.to_string()),
    }
}

fn mysql_value_to_json(val: MysqlValue) -> JsonValue {
    match val {
        MysqlValue::NULL => JsonValue::Null,
        MysqlValue::Bytes(bytes) => JsonValue::String(String::from_utf8_lossy(&bytes).to_string()),
        MysqlValue::Int(i) => JsonValue::Number(Number::from(i)),
        MysqlValue::UInt(u) => JsonValue::Number(Number::from(u)),
        MysqlValue::Float(f) => Number::from_f64(f as f64)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        MysqlValue::Double(d) => Number::from_f64(d)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        MysqlValue::Date(y, m, d, h, min, s, _) => {
            if h == 0 && min == 0 && s == 0 {
                JsonValue::String(format!("{y:04}-{m:02}-{d:02}"))
            } else {
                JsonValue::String(format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}:{s:02}"))
            }
        }
        MysqlValue::Time(neg, days, h, m, s, _) => {
            let sign = if neg { "-" } else { "" };
            let total_h = days * 24 + (h as u32);
            JsonValue::String(format!("{sign}{total_h:02}:{m:02}:{s:02}"))
        }
    }
}

fn json_to_mysql_value(val: &JsonValue) -> MysqlValue {
    match val {
        JsonValue::Null => MysqlValue::NULL,
        JsonValue::Bool(b) => MysqlValue::Int(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                MysqlValue::Int(i)
            } else if let Some(u) = n.as_u64() {
                MysqlValue::UInt(u)
            } else if let Some(f) = n.as_f64() {
                MysqlValue::Double(f)
            } else {
                MysqlValue::Bytes(n.to_string().into_bytes())
            }
        }
        JsonValue::String(s) => MysqlValue::Bytes(s.as_bytes().to_vec()),
        other => MysqlValue::Bytes(other.to_string().into_bytes()),
    }
}

fn validate_data_type(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(AppError::InvalidInput("Tipe data kolom tidak valid.".into()));
    }
    if trimmed.contains("--") || trimmed.contains("/*") || trimmed.contains(';') {
        return Err(AppError::InvalidInput(
            "Tipe data mengandung karakter terlarang.".into(),
        ));
    }
    let mut depth = 0i32;
    for ch in trimmed.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, ' ' | '_' | ',') {
            continue;
        }
        if ch == '(' {
            depth += 1;
            if depth > 1 {
                return Err(AppError::InvalidInput("Tipe data tidak valid.".into()));
            }
            continue;
        }
        if ch == ')' {
            depth -= 1;
            if depth < 0 {
                return Err(AppError::InvalidInput("Tipe data tidak valid.".into()));
            }
            continue;
        }
        return Err(AppError::InvalidInput(format!(
            "Tipe data tidak valid: karakter '{ch}' tidak diizinkan."
        )));
    }
    if depth != 0 {
        return Err(AppError::InvalidInput(
            "Tanda kurung pada tipe data tidak seimbang.".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn sanitize_default_value(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.contains('\0')
        || trimmed.contains(';')
        || trimmed.contains("--")
        || trimmed.contains("/*")
    {
        return Err(AppError::InvalidInput(
            "Nilai DEFAULT mengandung karakter terlarang.".into(),
        ));
    }
    let upper = trimmed.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "NULL"
            | "TRUE"
            | "FALSE"
            | "CURRENT_TIMESTAMP"
            | "CURRENT_DATE"
            | "CURRENT_TIME"
            | "NOW()"
    ) {
        return Ok(upper);
    }
    if trimmed.parse::<f64>().is_ok() {
        return Ok(trimmed.to_string());
    }
    let inner = if trimmed.len() >= 2 && trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        &trimmed[1..trimmed.len() - 1]
    } else {
        trimmed
    };
    Ok(format!("'{}'", inner.replace('\'', "''")))
}

/// Parameterized PostgreSQL text-format parameter safe for ANY column type
/// (`TEXT`, `INT`, `NUMERIC`, `DATE`, `TIMESTAMP`, `UUID`, `JSONB`, `BOOL`, etc.) via `$1..$N`.
#[derive(Debug)]
struct PgTextParam(String);

impl tokio_postgres::types::ToSql for PgTextParam {
    fn to_sql(
        &self,
        _ty: &PgType,
        out: &mut tokio_postgres::types::private::BytesMut,
    ) -> Result<tokio_postgres::types::IsNull, Box<dyn std::error::Error + Sync + Send>> {
        out.extend_from_slice(self.0.as_bytes());
        Ok(tokio_postgres::types::IsNull::No)
    }

    fn accepts(_ty: &PgType) -> bool {
        true
    }

    fn encode_format(&self, _ty: &PgType) -> tokio_postgres::types::Format {
        tokio_postgres::types::Format::Text
    }

    tokio_postgres::types::to_sql_checked!();
}

fn json_to_pg_param(val: &JsonValue) -> Option<PgTextParam> {
    match val {
        JsonValue::Null => None,
        JsonValue::Bool(b) => Some(PgTextParam(
            if *b { "true" } else { "false" }.to_string(),
        )),
        JsonValue::Number(n) => Some(PgTextParam(n.to_string())),
        JsonValue::String(s) => Some(PgTextParam(s.clone())),
        other => Some(PgTextParam(other.to_string())),
    }
}

fn pg_simple_cell_to_json(raw: Option<&str>) -> JsonValue {
    let Some(s) = raw else {
        return JsonValue::Null;
    };
    if let Some(hex) = s.strip_prefix("\\x") {
        if hex.len() >= 128 && hex.len() % 2 == 0 && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return JsonValue::String(format!("<BYTEA {} B>", hex.len() / 2));
        }
    }
    JsonValue::String(s.to_string())
}

async fn open_mysql_conn(cfg: &DbConnectionConfig, database: Option<&str>) -> AppResult<MysqlConn> {
    let host = cfg
        .host
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("127.0.0.1");
    let port = cfg.port.unwrap_or(3306);
    let user = cfg.username.as_deref().unwrap_or("root");
    let pass = cfg.password.as_deref().unwrap_or("");
    let db_name = database
        .filter(|s| !s.trim().is_empty())
        .or_else(|| cfg.database.as_deref().filter(|s| !s.trim().is_empty()));

    let mut builder = OptsBuilder::default()
        .ip_or_hostname(host)
        .tcp_port(port)
        .user(Some(user))
        .pass(if pass.is_empty() { None } else { Some(pass) });

    if let Some(db) = db_name {
        builder = builder.db_name(Some(db));
    }

    tokio::time::timeout(Duration::from_secs(8), MysqlConn::new(builder))
        .await
        .map_err(|_| AppError::ExecutionFailed("Timeout koneksi MySQL (8 detik).".into()))?
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal terhubung ke MySQL: {e}")))
}

async fn open_pg_client(
    cfg: &DbConnectionConfig,
    database: Option<&str>,
) -> AppResult<tokio_postgres::Client> {
    let host = cfg
        .host
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("localhost");
    let port = cfg.port.unwrap_or(5432);
    let user = cfg.username.as_deref().unwrap_or("postgres");
    let pass = cfg.password.as_deref().unwrap_or("");
    let db = database
        .filter(|s| !s.trim().is_empty())
        .or_else(|| cfg.database.as_deref().filter(|s| !s.trim().is_empty()))
        .unwrap_or("postgres");

    let mut pg_cfg = PgConfig::new();
    pg_cfg.host(host).port(port).user(user).dbname(db);
    if !pass.is_empty() {
        pg_cfg.password(pass);
    }

    let (client, connection) = tokio::time::timeout(Duration::from_secs(8), pg_cfg.connect(NoTls))
        .await
        .map_err(|_| AppError::ExecutionFailed("Timeout koneksi PostgreSQL (8 detik).".into()))?
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal terhubung ke PostgreSQL: {e}")))?;

    tokio::spawn(async move {
        let _ = connection.await;
    });

    Ok(client)
}

pub async fn test_connection(cfg: &DbConnectionConfig) -> AppResult<String> {
    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path).map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal membuka SQLite: {e}"))
                })?;
                let _: i64 = conn
                    .query_row("SELECT 1", [], |r| r.get(0))
                    .map_err(|e| AppError::ExecutionFailed(format!("Tes SQLite gagal: {e}")))?;
                Ok::<String, AppError>("Koneksi SQLite berhasil.".into())
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let mut conn = open_mysql_conn(cfg, None).await?;
            let _: Option<i64> = conn
                .query_first("SELECT 1")
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Tes MySQL gagal: {e}")))?;
            let _ = conn.disconnect().await;
            Ok("Koneksi MySQL berhasil.".into())
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, None).await?;
            client
                .simple_query("SELECT 1")
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Tes PostgreSQL gagal: {e}")))?;
            Ok("Koneksi PostgreSQL berhasil.".into())
        }
    }
}

pub async fn create_database(cfg: &DbConnectionConfig, raw_name: &str) -> AppResult<String> {
    let name = raw_name.trim();
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(AppError::InvalidInput(
            "Nama database hanya boleh berisi huruf, angka, underscore (_), atau tanda hubung (-), maksimal 64 karakter.".into(),
        ));
    }

    match cfg.engine {
        DbEngine::Sqlite => Err(AppError::InvalidInput(
            "SQLite menggunakan file .db terpisah. Tambahkan koneksi SQLite baru untuk membuat file database baru.".into(),
        )),
        DbEngine::Mysql => {
            let mut conn = open_mysql_conn(cfg, None).await?;
            let sql = format!("CREATE DATABASE `{}`", name.replace('`', "``"));
            conn.query_drop(&sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuat database MySQL '{name}': {e}")))?;
            let _ = conn.disconnect().await;
            Ok(name.to_string())
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, None).await?;
            let sql = format!("CREATE DATABASE \"{}\"", name.replace('"', "\"\""));
            client
                .batch_execute(&sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal membuat database PostgreSQL '{name}': {e}")))?;
            Ok(name.to_string())
        }
    }
}

pub async fn drop_database(cfg: &DbConnectionConfig, raw_name: &str) -> AppResult<()> {
    let name = raw_name.trim();
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(AppError::InvalidInput("Nama database tidak valid.".into()));
    }

    let lower = name.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "information_schema" | "mysql" | "performance_schema" | "sys" | "postgres" | "template0" | "template1"
    ) {
        return Err(AppError::InvalidInput(format!(
            "Database sistem '{name}' tidak boleh dihapus."
        )));
    }

    match cfg.engine {
        DbEngine::Sqlite => Err(AppError::InvalidInput(
            "Hapus file SQLite melalui File Explorer atau hapus koneksinya.".into(),
        )),
        DbEngine::Mysql => {
            let mut conn = open_mysql_conn(cfg, None).await?;
            let sql = format!("DROP DATABASE `{}`", name.replace('`', "``"));
            conn.query_drop(&sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal menghapus database MySQL '{name}': {e}")))?;
            let _ = conn.disconnect().await;
            Ok(())
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, None).await?;
            let sql = format!("DROP DATABASE \"{}\"", name.replace('"', "\"\""));
            client
                .batch_execute(&sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal menghapus database PostgreSQL '{name}': {e}")))?;
            Ok(())
        }
    }
}

pub async fn list_databases(cfg: &DbConnectionConfig) -> AppResult<Vec<String>> {
    match cfg.engine {
        DbEngine::Sqlite => {
            let _ = sqlite_path_from_config(cfg)?;
            Ok(vec!["main".to_string()])
        }
        DbEngine::Mysql => {
            let mut conn = open_mysql_conn(cfg, None).await?;
            let dbs: Vec<String> = conn
                .query("SHOW DATABASES")
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal memuat database MySQL: {e}")))?;
            let _ = conn.disconnect().await;
            Ok(dbs)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, None).await?;
            let rows = client
                .query(
                    "SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname",
                    &[],
                )
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat database PostgreSQL: {e}"))
                })?;
            Ok(rows.into_iter().map(|r| r.get::<_, String>(0)).collect())
        }
    }
}

pub async fn list_schemas(cfg: &DbConnectionConfig, database: &str) -> AppResult<Vec<String>> {
    match cfg.engine {
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let rows = client
                .query(
                    "SELECT schema_name FROM information_schema.schemata
                     WHERE schema_name NOT IN ('pg_catalog', 'information_schema')
                       AND schema_name NOT LIKE 'pg_toast%'
                     ORDER BY schema_name",
                    &[],
                )
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat schema PostgreSQL: {e}"))
                })?;
            Ok(rows.into_iter().map(|r| r.get::<_, String>(0)).collect())
        }
        DbEngine::Sqlite | DbEngine::Mysql => Ok(Vec::new()),
    }
}

pub async fn list_tables(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
) -> AppResult<Vec<String>> {
    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path).map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal membuka SQLite: {e}"))
                })?;
                let mut stmt = conn
                    .prepare(
                        "SELECT name FROM sqlite_master
                         WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
                         ORDER BY name",
                    )
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                let mut tables = Vec::new();
                for name in rows.flatten() {
                    tables.push(name);
                }
                Ok::<Vec<String>, AppError>(tables)
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;
            let sql = format!("SHOW TABLES FROM {}", quote_backtick(&db));
            let tables: Vec<String> = conn
                .query(sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal memuat tabel MySQL: {e}")))?;
            let _ = conn.disconnect().await;
            Ok(tables)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let rows = client
                .query(
                    "SELECT table_name FROM information_schema.tables
                     WHERE table_schema = $1 AND table_type IN ('BASE TABLE', 'VIEW')
                     ORDER BY table_name",
                    &[&target_schema],
                )
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat tabel PostgreSQL: {e}"))
                })?;
            Ok(rows.into_iter().map(|r| r.get::<_, String>(0)).collect())
        }
    }
}

pub async fn get_table_structure(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
) -> AppResult<Vec<ColumnInfo>> {
    let table_name = validate_identifier(table, "Nama tabel")?;

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path).map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal membuka SQLite: {e}"))
                })?;

                let create_sql: String = conn
                    .query_row(
                        "SELECT COALESCE(sql, '') FROM sqlite_master WHERE type = 'table' AND name = ?1",
                        [&table_name],
                        |r| r.get(0),
                    )
                    .unwrap_or_default();
                let has_autoinc = create_sql.to_ascii_uppercase().contains("AUTOINCREMENT");

                let mut unique_cols = HashSet::new();
                if let Ok(mut idx_stmt) =
                    conn.prepare(&format!("PRAGMA index_list({})", quote_double(&table_name)))
                {
                    let idx_names: Vec<String> = idx_stmt
                        .query_map([], |r| {
                            let name: String = r.get(1)?;
                            let unique: i64 = r.get(2)?;
                            Ok((name, unique))
                        })
                        .ok()
                        .into_iter()
                        .flatten()
                        .filter_map(|res| res.ok())
                        .filter(|(_, u)| *u != 0)
                        .map(|(n, _)| n)
                        .collect();

                    for idx_name in idx_names {
                        if let Ok(mut info_stmt) =
                            conn.prepare(&format!("PRAGMA index_info({})", quote_double(&idx_name)))
                        {
                            if let Ok(cols) = info_stmt.query_map([], |r| r.get::<_, String>(2)) {
                                let col_vec: Vec<String> = cols.filter_map(|c| c.ok()).collect();
                                if col_vec.len() == 1 {
                                    unique_cols.insert(col_vec[0].clone());
                                }
                            }
                        }
                    }
                }

                let mut stmt = conn
                    .prepare(&format!("PRAGMA table_info({})", quote_double(&table_name)))
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;

                let rows = stmt
                    .query_map([], |r| {
                        let name: String = r.get(1)?;
                        let data_type: String = r.get(2)?;
                        let not_null: i64 = r.get(3)?;
                        let default_value: Option<String> = r.get(4)?;
                        let pk: i64 = r.get(5)?;
                        Ok(ColumnInfo {
                            unique: unique_cols.contains(&name),
                            auto_increment: pk > 0
                                && has_autoinc
                                && data_type.to_ascii_uppercase().contains("INT"),
                            name,
                            data_type,
                            not_null: not_null != 0,
                            default_value,
                            primary_key: pk > 0,
                        })
                    })
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;

                let mut result = Vec::new();
                for c in rows.flatten() {
                    result.push(c);
                }
                Ok::<Vec<ColumnInfo>, AppError>(result)
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;
            let sql = format!("DESCRIBE {}", quote_backtick(&table_name));
            let rows: Vec<mysql_async::Row> = conn
                .query(sql)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal DESCRIBE tabel: {e}")))?;
            let _ = conn.disconnect().await;

            let cols = rows
                .into_iter()
                .map(|r| {
                    let name: String = r.get(0).unwrap_or_default();
                    let data_type: String = r.get(1).unwrap_or_default();
                    let null_str: String = r.get(2).unwrap_or_default();
                    let key_str: String = r.get(3).unwrap_or_default();
                    let default_value: Option<String> = r.get(4).unwrap_or(None);
                    let extra: String = r.get(5).unwrap_or_default();
                    ColumnInfo {
                        name,
                        data_type,
                        not_null: null_str.eq_ignore_ascii_case("NO"),
                        default_value,
                        primary_key: key_str.eq_ignore_ascii_case("PRI"),
                        auto_increment: extra.to_ascii_lowercase().contains("auto_increment"),
                        unique: key_str.eq_ignore_ascii_case("UNI"),
                    }
                })
                .collect();
            Ok(cols)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let pk_rows = client
                .query(
                    "SELECT kcu.column_name
                     FROM information_schema.table_constraints tc
                     JOIN information_schema.key_column_usage kcu
                       ON tc.constraint_name = kcu.constraint_name
                      AND tc.table_schema = kcu.table_schema
                     WHERE tc.constraint_type = 'PRIMARY KEY'
                       AND tc.table_schema = $1
                       AND tc.table_name = $2",
                    &[&target_schema, &table_name],
                )
                .await
                .unwrap_or_default();
            let pk_set: HashSet<String> = pk_rows.into_iter().map(|r| r.get(0)).collect();

            let rows = client
                .query(
                    "SELECT column_name, data_type, is_nullable, column_default
                     FROM information_schema.columns
                     WHERE table_schema = $1 AND table_name = $2
                     ORDER BY ordinal_position",
                    &[&target_schema, &table_name],
                )
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat struktur PostgreSQL: {e}"))
                })?;

            let cols = rows
                .into_iter()
                .map(|r| {
                    let name: String = r.get(0);
                    let data_type: String = r.get(1);
                    let is_nullable: String = r.get(2);
                    let default_value: Option<String> = r.get(3);
                    let auto_increment = default_value
                        .as_deref()
                        .map(|d| d.contains("nextval("))
                        .unwrap_or(false);
                    ColumnInfo {
                        primary_key: pk_set.contains(&name),
                        not_null: is_nullable.eq_ignore_ascii_case("NO"),
                        auto_increment,
                        unique: false,
                        name,
                        data_type,
                        default_value,
                    }
                })
                .collect();
            Ok(cols)
        }
    }
}

pub async fn get_table_data(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
    limit: u32,
    offset: u32,
) -> AppResult<QueryResult> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    let safe_limit = limit.clamp(1, 500);
    let fetch_limit = safe_limit + 1;
    let started = Instant::now();

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path).map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal membuka SQLite: {e}"))
                })?;
                let qtable = quote_double(&table_name);
                let total_count: Option<u64> = conn
                    .query_row(&format!("SELECT COUNT(*) FROM {qtable}"), [], |r| {
                        r.get::<_, i64>(0)
                    })
                    .ok()
                    .map(|c| c.max(0) as u64);

                let sql = format!(
                    "SELECT * FROM {qtable} LIMIT {} OFFSET {}",
                    fetch_limit, offset
                );
                let mut stmt = conn
                    .prepare(&sql)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                let columns: Vec<String> = stmt
                    .column_names()
                    .into_iter()
                    .map(str::to_string)
                    .collect();
                let col_len = columns.len();

                let mut rows_out = Vec::new();
                let mut rows = stmt
                    .query([])
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                while let Some(row) = rows
                    .next()
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?
                {
                    let mut vals = Vec::with_capacity(col_len);
                    for i in 0..col_len {
                        let cell = row
                            .get_ref(i)
                            .map(sqlite_value_ref_to_json)
                            .unwrap_or(JsonValue::Null);
                        vals.push(cell);
                    }
                    rows_out.push(vals);
                }

                let has_more = rows_out.len() > safe_limit as usize;
                if has_more {
                    rows_out.truncate(safe_limit as usize);
                }

                Ok::<QueryResult, AppError>(QueryResult {
                    columns,
                    rows: rows_out,
                    affected_rows: 0,
                    duration_ms: started.elapsed().as_millis() as u64,
                    total_count,
                    has_more,
                    is_result_set: true,
                })
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;
            let qtable = quote_backtick(&table_name);

            let total_count: Option<u64> = conn
                .query_first(format!("SELECT COUNT(*) FROM {qtable}"))
                .await
                .ok()
                .flatten();

            let raw_rows: Vec<mysql_async::Row> = conn
                .query(format!(
                    "SELECT * FROM {qtable} LIMIT {} OFFSET {}",
                    fetch_limit, offset
                ))
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal memuat data MySQL: {e}")))?;
            let _ = conn.disconnect().await;

            let columns: Vec<String> = raw_rows
                .first()
                .map(|r| {
                    r.columns_ref()
                        .iter()
                        .map(|c| c.name_str().to_string())
                        .collect()
                })
                .unwrap_or_default();

            let mut rows_out: Vec<Vec<JsonValue>> = raw_rows
                .into_iter()
                .map(|r| r.unwrap().into_iter().map(mysql_value_to_json).collect())
                .collect();

            let has_more = rows_out.len() > safe_limit as usize;
            if has_more {
                rows_out.truncate(safe_limit as usize);
            }

            Ok(QueryResult {
                columns,
                rows: rows_out,
                affected_rows: 0,
                duration_ms: started.elapsed().as_millis() as u64,
                total_count,
                has_more,
                is_result_set: true,
            })
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let qtable = format!("{}.{}", quote_double(target_schema), quote_double(&table_name));

            let total_count: Option<u64> = client
                .query_one(&format!("SELECT COUNT(*) FROM {qtable}"), &[])
                .await
                .ok()
                .map(|r| r.get::<_, i64>(0).max(0) as u64);

            // Use simple_query so PostgreSQL returns every column type (DATE, TIMESTAMP,
            // NUMERIC, UUID, JSONB, ENUM, ARRAY, etc.) in native text format without
            // binary decoding failures turning non-string columns into NULL.
            let select_sql = format!(
                "SELECT * FROM {qtable} LIMIT {} OFFSET {}",
                fetch_limit, offset
            );
            let messages = client
                .simple_query(&select_sql)
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat data PostgreSQL: {e}"))
                })?;

            let mut columns: Vec<String> = Vec::new();
            let mut rows_out: Vec<Vec<JsonValue>> = Vec::new();
            for msg in messages {
                if let SimpleQueryMessage::RowDescription(desc) = msg {
                    if columns.is_empty() {
                        columns = desc.iter().map(|c| c.name().to_string()).collect();
                    }
                } else if let SimpleQueryMessage::Row(row) = msg {
                    if columns.is_empty() {
                        columns = row.columns().iter().map(|c| c.name().to_string()).collect();
                    }
                    let vals = (0..row.len())
                        .map(|i| pg_simple_cell_to_json(row.get(i)))
                        .collect();
                    rows_out.push(vals);
                }
            }

            let has_more = rows_out.len() > safe_limit as usize;
            if has_more {
                rows_out.truncate(safe_limit as usize);
            }

            Ok(QueryResult {
                columns,
                rows: rows_out,
                affected_rows: 0,
                duration_ms: started.elapsed().as_millis() as u64,
                total_count,
                has_more,
                is_result_set: true,
            })
        }
    }
}

pub async fn insert_row(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
    values: RowMap,
) -> AppResult<u64> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    if values.is_empty() {
        return Err(AppError::InvalidInput("Minimal satu kolom harus diisi.".into()));
    }

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                let cols: Vec<String> = values.keys().map(|k| quote_double(k)).collect();
                let placeholders: Vec<&str> = values.keys().map(|_| "?").collect();
                let params: Vec<SqliteValue> =
                    values.values().map(json_to_sqlite_value).collect();

                let sql = format!(
                    "INSERT INTO {} ({}) VALUES ({})",
                    quote_double(&table_name),
                    cols.join(", "),
                    placeholders.join(", ")
                );
                let affected = conn
                    .execute(&sql, params_from_iter(params))
                    .map_err(|e| AppError::ExecutionFailed(format!("Gagal insert baris: {e}")))?;
                Ok::<u64, AppError>(affected as u64)
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;
            let cols: Vec<String> = values.keys().map(|k| quote_backtick(k)).collect();
            let placeholders: Vec<&str> = values.keys().map(|_| "?").collect();
            let params: Vec<MysqlValue> = values.values().map(json_to_mysql_value).collect();
            let sql = format!(
                "INSERT INTO {} ({}) VALUES ({})",
                quote_backtick(&table_name),
                cols.join(", "),
                placeholders.join(", ")
            );
            conn.exec_drop(sql, mysql_async::Params::Positional(params))
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal insert MySQL: {e}")))?;
            let affected = conn.affected_rows();
            let _ = conn.disconnect().await;
            Ok(affected)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = validate_identifier(
                schema.filter(|s| !s.trim().is_empty()).unwrap_or("public"),
                "Schema",
            )?;
            let mut cols = Vec::with_capacity(values.len());
            let mut placeholders = Vec::with_capacity(values.len());
            let mut owned_params: Vec<PgTextParam> = Vec::new();
            for (k, v) in &values {
                let col_name = validate_identifier(k, "Nama kolom")?;
                cols.push(quote_double(&col_name));
                if let Some(p) = json_to_pg_param(v) {
                    owned_params.push(p);
                    placeholders.push(format!("${}", owned_params.len()));
                } else {
                    placeholders.push("NULL".to_string());
                }
            }
            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = owned_params
                .iter()
                .map(|p| p as &(dyn tokio_postgres::types::ToSql + Sync))
                .collect();
            let sql = format!(
                "INSERT INTO {}.{} ({}) VALUES ({})",
                quote_double(&target_schema),
                quote_double(&table_name),
                cols.join(", "),
                placeholders.join(", ")
            );
            let affected = client
                .execute(&sql, &param_refs)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal insert PostgreSQL: {e}")))?;
            Ok(affected)
        }
    }
}

pub async fn update_row(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
    where_match: RowMap,
    values: RowMap,
) -> AppResult<u64> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    if values.is_empty() || where_match.is_empty() {
        return Err(AppError::InvalidInput(
            "Kolom update dan kunci baris tidak boleh kosong.".into(),
        ));
    }

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;

                let mut params = Vec::new();
                let set_clauses: Vec<String> = values
                    .iter()
                    .map(|(k, v)| {
                        params.push(json_to_sqlite_value(v));
                        format!("{} = ?", quote_double(k))
                    })
                    .collect();

                let where_clauses: Vec<String> = where_match
                    .iter()
                    .map(|(k, v)| {
                        if v.is_null() {
                            format!("{} IS NULL", quote_double(k))
                        } else {
                            params.push(json_to_sqlite_value(v));
                            format!("{} = ?", quote_double(k))
                        }
                    })
                    .collect();

                let sql = format!(
                    "UPDATE {} SET {} WHERE {}",
                    quote_double(&table_name),
                    set_clauses.join(", "),
                    where_clauses.join(" AND ")
                );
                let affected = conn
                    .execute(&sql, params_from_iter(params))
                    .map_err(|e| AppError::ExecutionFailed(format!("Gagal update baris: {e}")))?;
                Ok::<u64, AppError>(affected as u64)
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;

            let mut params = Vec::new();
            let set_clauses: Vec<String> = values
                .iter()
                .map(|(k, v)| {
                    params.push(json_to_mysql_value(v));
                    format!("{} = ?", quote_backtick(k))
                })
                .collect();

            let where_clauses: Vec<String> = where_match
                .iter()
                .map(|(k, v)| {
                    if v.is_null() {
                        format!("{} IS NULL", quote_backtick(k))
                    } else {
                        params.push(json_to_mysql_value(v));
                        format!("{} = ?", quote_backtick(k))
                    }
                })
                .collect();

            let sql = format!(
                "UPDATE {} SET {} WHERE {}",
                quote_backtick(&table_name),
                set_clauses.join(", "),
                where_clauses.join(" AND ")
            );
            conn.exec_drop(sql, mysql_async::Params::Positional(params))
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal update MySQL: {e}")))?;
            let affected = conn.affected_rows();
            let _ = conn.disconnect().await;
            Ok(affected)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = validate_identifier(
                schema.filter(|s| !s.trim().is_empty()).unwrap_or("public"),
                "Schema",
            )?;
            let mut owned_params: Vec<PgTextParam> = Vec::new();
            let mut set_clauses = Vec::with_capacity(values.len());
            for (k, v) in &values {
                let col_name = validate_identifier(k, "Nama kolom")?;
                if let Some(p) = json_to_pg_param(v) {
                    owned_params.push(p);
                    set_clauses
                        .push(format!("{} = ${}", quote_double(&col_name), owned_params.len()));
                } else {
                    set_clauses.push(format!("{} = NULL", quote_double(&col_name)));
                }
            }
            let mut where_clauses = Vec::with_capacity(where_match.len());
            for (k, v) in &where_match {
                let col_name = validate_identifier(k, "Nama kolom")?;
                if let Some(p) = json_to_pg_param(v) {
                    owned_params.push(p);
                    where_clauses
                        .push(format!("{} = ${}", quote_double(&col_name), owned_params.len()));
                } else {
                    where_clauses.push(format!("{} IS NULL", quote_double(&col_name)));
                }
            }
            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = owned_params
                .iter()
                .map(|p| p as &(dyn tokio_postgres::types::ToSql + Sync))
                .collect();
            let sql = format!(
                "UPDATE {}.{} SET {} WHERE {}",
                quote_double(&target_schema),
                quote_double(&table_name),
                set_clauses.join(", "),
                where_clauses.join(" AND ")
            );
            let affected = client
                .execute(&sql, &param_refs)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal update PostgreSQL: {e}")))?;
            Ok(affected)
        }
    }
}

pub async fn delete_row(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
    where_match: RowMap,
) -> AppResult<u64> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    if where_match.is_empty() {
        return Err(AppError::InvalidInput("Kunci baris tidak boleh kosong.".into()));
    }

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                let mut params = Vec::new();
                let where_clauses: Vec<String> = where_match
                    .iter()
                    .map(|(k, v)| {
                        if v.is_null() {
                            format!("{} IS NULL", quote_double(k))
                        } else {
                            params.push(json_to_sqlite_value(v));
                            format!("{} = ?", quote_double(k))
                        }
                    })
                    .collect();
                let sql = format!(
                    "DELETE FROM {} WHERE {}",
                    quote_double(&table_name),
                    where_clauses.join(" AND ")
                );
                let affected = conn
                    .execute(&sql, params_from_iter(params))
                    .map_err(|e| AppError::ExecutionFailed(format!("Gagal hapus baris: {e}")))?;
                Ok::<u64, AppError>(affected as u64)
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db = validate_identifier(database, "Database")?;
            let mut conn = open_mysql_conn(cfg, Some(&db)).await?;
            let mut params = Vec::new();
            let where_clauses: Vec<String> = where_match
                .iter()
                .map(|(k, v)| {
                    if v.is_null() {
                        format!("{} IS NULL", quote_backtick(k))
                    } else {
                        params.push(json_to_mysql_value(v));
                        format!("{} = ?", quote_backtick(k))
                    }
                })
                .collect();
            let sql = format!(
                "DELETE FROM {} WHERE {}",
                quote_backtick(&table_name),
                where_clauses.join(" AND ")
            );
            conn.exec_drop(sql, mysql_async::Params::Positional(params))
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("Gagal hapus baris MySQL: {e}")))?;
            let affected = conn.affected_rows();
            let _ = conn.disconnect().await;
            Ok(affected)
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            let target_schema = validate_identifier(
                schema.filter(|s| !s.trim().is_empty()).unwrap_or("public"),
                "Schema",
            )?;
            let mut owned_params: Vec<PgTextParam> = Vec::new();
            let mut where_clauses = Vec::with_capacity(where_match.len());
            for (k, v) in &where_match {
                let col_name = validate_identifier(k, "Nama kolom")?;
                if let Some(p) = json_to_pg_param(v) {
                    owned_params.push(p);
                    where_clauses
                        .push(format!("{} = ${}", quote_double(&col_name), owned_params.len()));
                } else {
                    where_clauses.push(format!("{} IS NULL", quote_double(&col_name)));
                }
            }
            let param_refs: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = owned_params
                .iter()
                .map(|p| p as &(dyn tokio_postgres::types::ToSql + Sync))
                .collect();
            let sql = format!(
                "DELETE FROM {}.{} WHERE {}",
                quote_double(&target_schema),
                quote_double(&table_name),
                where_clauses.join(" AND ")
            );
            let affected = client
                .execute(&sql, &param_refs)
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal hapus baris PostgreSQL: {e}"))
                })?;
            Ok(affected)
        }
    }
}

pub fn build_create_table_sql(
    engine: &DbEngine,
    schema: Option<&str>,
    table: &str,
    columns: &[CreateColumnSpec],
) -> AppResult<String> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    if columns.is_empty() {
        return Err(AppError::InvalidInput("Minimal satu kolom diperlukan.".into()));
    }

    let mut defs = Vec::new();
    let pk_cols: Vec<String> = columns
        .iter()
        .filter(|c| c.primary_key)
        .map(|c| c.name.trim().to_string())
        .collect();
    let inline_single_pk = pk_cols.len() == 1;

    for col in columns {
        let cname = validate_identifier(&col.name, "Nama kolom")?;
        let dtype = validate_data_type(&col.data_type)?;

        let mut parts = Vec::new();
        match engine {
            DbEngine::Sqlite => {
                parts.push(quote_double(&cname));
                if col.auto_increment && col.primary_key {
                    parts.push("INTEGER".to_string());
                    parts.push("PRIMARY KEY AUTOINCREMENT".to_string());
                } else {
                    parts.push(dtype);
                    if col.primary_key && inline_single_pk {
                        parts.push("PRIMARY KEY".to_string());
                    }
                }
                if col.not_null {
                    parts.push("NOT NULL".to_string());
                }
                if col.unique && !col.primary_key {
                    parts.push("UNIQUE".to_string());
                }
            }
            DbEngine::Mysql => {
                parts.push(quote_backtick(&cname));
                parts.push(dtype);
                if col.not_null {
                    parts.push("NOT NULL".to_string());
                }
                if col.auto_increment {
                    parts.push("AUTO_INCREMENT".to_string());
                }
                if col.primary_key && inline_single_pk {
                    parts.push("PRIMARY KEY".to_string());
                }
                if col.unique && !col.primary_key {
                    parts.push("UNIQUE".to_string());
                }
            }
            DbEngine::Postgres => {
                parts.push(quote_double(&cname));
                if col.auto_increment {
                    parts.push("SERIAL".to_string());
                } else {
                    parts.push(dtype);
                }
                if col.primary_key && inline_single_pk {
                    parts.push("PRIMARY KEY".to_string());
                }
                if col.not_null {
                    parts.push("NOT NULL".to_string());
                }
                if col.unique && !col.primary_key {
                    parts.push("UNIQUE".to_string());
                }
            }
        }

        if let Some(ref def) = col.default_value {
            let trimmed = def.trim();
            if !trimmed.is_empty() {
                let safe_def = sanitize_default_value(trimmed)?;
                parts.push(format!("DEFAULT {safe_def}"));
            }
        }
        defs.push(parts.join(" "));
    }

    if pk_cols.len() > 1 {
        let quoted: Vec<String> = pk_cols
            .iter()
            .map(|c| match engine {
                DbEngine::Mysql => quote_backtick(c),
                _ => quote_double(c),
            })
            .collect();
        defs.push(format!("PRIMARY KEY ({})", quoted.join(", ")));
    }

    let full_table = match engine {
        DbEngine::Sqlite => quote_double(&table_name),
        DbEngine::Mysql => quote_backtick(&table_name),
        DbEngine::Postgres => {
            let s = schema.filter(|x| !x.trim().is_empty()).unwrap_or("public");
            format!("{}.{}", quote_double(s), quote_double(&table_name))
        }
    };

    Ok(format!("CREATE TABLE {full_table} (\n  {}\n)", defs.join(",\n  ")))
}

pub async fn create_table(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
    columns: Vec<CreateColumnSpec>,
) -> AppResult<String> {
    let sql = build_create_table_sql(&cfg.engine, schema, table, &columns)?;
    execute_query(cfg, database, schema, &sql, 10).await?;
    Ok(sql)
}

fn is_numeric_sql_type(dtype: &str) -> bool {
    let upper = dtype.trim().to_ascii_uppercase();
    upper.starts_with("INT")
        || upper.starts_with("BIGINT")
        || upper.starts_with("SMALLINT")
        || upper.starts_with("TINYINT")
        || upper.starts_with("SERIAL")
        || upper.starts_with("REAL")
        || upper.starts_with("FLOAT")
        || upper.starts_with("DOUBLE")
        || upper.starts_with("DECIMAL")
        || upper.starts_with("NUMERIC")
        || upper.starts_with("BOOL")
}

pub async fn alter_table(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    old_table: &str,
    new_table: &str,
    columns: Vec<AlterColumnSpec>,
) -> AppResult<String> {
    let old_name = validate_identifier(old_table, "Nama tabel asal")?;
    let new_name = validate_identifier(new_table, "Nama tabel baru")?;
    if columns.is_empty() {
        return Err(AppError::InvalidInput(
            "Minimal satu kolom diperlukan.".into(),
        ));
    }

    let mut seen_names = HashSet::new();
    for col in &columns {
        let cname = validate_identifier(&col.name, "Nama kolom")?;
        validate_data_type(&col.data_type)?;
        if !seen_names.insert(cname.to_ascii_lowercase()) {
            return Err(AppError::InvalidInput(format!(
                "Nama kolom \"{cname}\" duplikat."
            )));
        }
    }

    let existing_cols = get_table_structure(cfg, database, schema, &old_name).await?;
    if existing_cols.is_empty() {
        return Err(AppError::InvalidInput(format!(
            "Tabel \"{old_name}\" tidak ditemukan."
        )));
    }

    match cfg.engine {
        DbEngine::Sqlite => {
            let columns_unchanged = existing_cols.len() == columns.len()
                && existing_cols.iter().zip(columns.iter()).all(|(cur, next)| {
                    cur.name == next.name.trim()
                        && next
                            .original_name
                            .as_deref()
                            .map(|o| o == cur.name)
                            .unwrap_or(false)
                        && cur.data_type.eq_ignore_ascii_case(next.data_type.trim())
                        && cur.primary_key == next.primary_key
                        && cur.not_null == next.not_null
                        && cur.auto_increment == next.auto_increment
                        && cur.unique == next.unique
                });

            if columns_unchanged {
                if old_name == new_name {
                    return Ok(format!("-- Tidak ada perubahan pada tabel \"{old_name}\""));
                }
                let rename_sql = format!(
                    "ALTER TABLE {} RENAME TO {};",
                    quote_double(&old_name),
                    quote_double(&new_name)
                );
                execute_query(cfg, database, schema, &rename_sql, 10).await?;
                return Ok(rename_sql);
            }

            let existing_name_set: HashSet<String> =
                existing_cols.iter().map(|c| c.name.clone()).collect();

            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let tmp_table = format!("__rpl_edit_{ts}");

            let create_specs: Vec<CreateColumnSpec> = columns
                .iter()
                .map(|c| CreateColumnSpec {
                    name: c.name.trim().to_string(),
                    data_type: c.data_type.trim().to_string(),
                    primary_key: c.primary_key,
                    not_null: c.not_null,
                    auto_increment: c.auto_increment,
                    unique: c.unique,
                    default_value: c.default_value.clone(),
                })
                .collect();

            let create_tmp_sql =
                build_create_table_sql(&DbEngine::Sqlite, None, &tmp_table, &create_specs)?;

            let mut dst_cols: Vec<String> = Vec::new();
            let mut src_exprs: Vec<String> = Vec::new();
            for col in &columns {
                let cname = col.name.trim();
                if let Some(orig) = col.original_name.as_deref() {
                    if existing_name_set.contains(orig) {
                        dst_cols.push(quote_double(cname));
                        src_exprs.push(quote_double(orig));
                    }
                } else if col.not_null
                    && col
                        .default_value
                        .as_deref()
                        .map(|d| d.trim().is_empty())
                        .unwrap_or(true)
                    && !col.auto_increment
                {
                    dst_cols.push(quote_double(cname));
                    src_exprs.push(if is_numeric_sql_type(&col.data_type) {
                        "0".to_string()
                    } else {
                        "''".to_string()
                    });
                }
            }

            let copy_sql = if !dst_cols.is_empty() {
                format!(
                    "INSERT INTO {} ({}) SELECT {} FROM {};",
                    quote_double(&tmp_table),
                    dst_cols.join(", "),
                    src_exprs.join(", "),
                    quote_double(&old_name)
                )
            } else {
                String::new()
            };

            let drop_old_sql = format!("DROP TABLE {};", quote_double(&old_name));
            let rename_tmp_sql = format!(
                "ALTER TABLE {} RENAME TO {};",
                quote_double(&tmp_table),
                quote_double(&new_name)
            );

            let batch = format!(
                "PRAGMA foreign_keys = OFF;\nBEGIN TRANSACTION;\n{create_tmp_sql};\n{copy_sql}\n{drop_old_sql}\n{rename_tmp_sql}\nCOMMIT;\nPRAGMA foreign_keys = ON;"
            );

            let path = sqlite_path_from_config(cfg)?;
            let batch_owned = batch.clone();
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                if let Err(err) = conn.execute_batch(&batch_owned) {
                    let _ = conn.execute_batch("ROLLBACK; PRAGMA foreign_keys = ON;");
                    return Err(AppError::ExecutionFailed(err.to_string()));
                }
                Ok::<(), AppError>(())
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))??;

            Ok(batch)
        }
        DbEngine::Mysql => {
            let mut stmts: Vec<String> = Vec::new();
            let mut active_table = old_name.clone();
            if old_name != new_name {
                stmts.push(format!(
                    "ALTER TABLE {} RENAME TO {}",
                    quote_backtick(&old_name),
                    quote_backtick(&new_name)
                ));
                active_table = new_name.clone();
            }

            let kept_originals: HashSet<String> = columns
                .iter()
                .filter_map(|c| c.original_name.clone())
                .collect();

            for cur in &existing_cols {
                if !kept_originals.contains(&cur.name) {
                    stmts.push(format!(
                        "ALTER TABLE {} DROP COLUMN {}",
                        quote_backtick(&active_table),
                        quote_backtick(&cur.name)
                    ));
                }
            }

            for col in &columns {
                let cname = col.name.trim();
                let dtype = validate_data_type(&col.data_type)?;
                let mut col_def = format!("{} {}", quote_backtick(cname), dtype);
                if col.not_null {
                    col_def.push_str(" NOT NULL");
                }
                if col.auto_increment {
                    col_def.push_str(" AUTO_INCREMENT");
                }
                if col.unique && !col.primary_key {
                    col_def.push_str(" UNIQUE");
                }

                if let Some(orig) = col.original_name.as_deref() {
                    if let Some(cur) = existing_cols.iter().find(|c| c.name == orig) {
                        let changed = cur.name != cname
                            || !cur.data_type.eq_ignore_ascii_case(&dtype)
                            || cur.not_null != col.not_null
                            || cur.auto_increment != col.auto_increment;
                        if changed {
                            stmts.push(format!(
                                "ALTER TABLE {} CHANGE COLUMN {} {}",
                                quote_backtick(&active_table),
                                quote_backtick(orig),
                                col_def
                            ));
                        }
                    }
                } else {
                    stmts.push(format!(
                        "ALTER TABLE {} ADD COLUMN {}",
                        quote_backtick(&active_table),
                        col_def
                    ));
                }
            }

            for sql in &stmts {
                execute_query(cfg, database, schema, sql, 10).await?;
            }
            Ok(stmts.join(";\n"))
        }
        DbEngine::Postgres => {
            let s = schema.filter(|x| !x.trim().is_empty()).unwrap_or("public");
            let mut stmts: Vec<String> = Vec::new();
            let mut active_table = old_name.clone();
            if old_name != new_name {
                stmts.push(format!(
                    "ALTER TABLE {}.{} RENAME TO {}",
                    quote_double(s),
                    quote_double(&old_name),
                    quote_double(&new_name)
                ));
                active_table = new_name.clone();
            }

            let tbl_ref = format!("{}.{}", quote_double(s), quote_double(&active_table));
            let kept_originals: HashSet<String> = columns
                .iter()
                .filter_map(|c| c.original_name.clone())
                .collect();

            for cur in &existing_cols {
                if !kept_originals.contains(&cur.name) {
                    stmts.push(format!(
                        "ALTER TABLE {tbl_ref} DROP COLUMN {}",
                        quote_double(&cur.name)
                    ));
                }
            }

            for col in &columns {
                let cname = col.name.trim();
                let dtype = validate_data_type(&col.data_type)?;

                if let Some(orig) = col.original_name.as_deref() {
                    if let Some(cur) = existing_cols.iter().find(|c| c.name == orig) {
                        let mut current_col = orig.to_string();
                        if cur.name != cname {
                            stmts.push(format!(
                                "ALTER TABLE {tbl_ref} RENAME COLUMN {} TO {}",
                                quote_double(&current_col),
                                quote_double(cname)
                            ));
                            current_col = cname.to_string();
                        }
                        if !cur.data_type.eq_ignore_ascii_case(&dtype) {
                            stmts.push(format!(
                                "ALTER TABLE {tbl_ref} ALTER COLUMN {} TYPE {dtype}",
                                quote_double(&current_col)
                            ));
                        }
                        if cur.not_null != col.not_null {
                            let op = if col.not_null {
                                "SET NOT NULL"
                            } else {
                                "DROP NOT NULL"
                            };
                            stmts.push(format!(
                                "ALTER TABLE {tbl_ref} ALTER COLUMN {} {op}",
                                quote_double(&current_col)
                            ));
                        }
                    }
                } else {
                    let mut col_def = format!(
                        "{} {}",
                        quote_double(cname),
                        if col.auto_increment {
                            "SERIAL".to_string()
                        } else {
                            dtype
                        }
                    );
                    if col.not_null {
                        col_def.push_str(" NOT NULL");
                    }
                    if col.unique && !col.primary_key {
                        col_def.push_str(" UNIQUE");
                    }
                    stmts.push(format!("ALTER TABLE {tbl_ref} ADD COLUMN {col_def}"));
                }
            }

            for sql in &stmts {
                execute_query(cfg, database, schema, sql, 10).await?;
            }
            Ok(stmts.join(";\n"))
        }
    }
}

pub async fn drop_table(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    table: &str,
) -> AppResult<()> {
    let table_name = validate_identifier(table, "Nama tabel")?;
    let sql = match cfg.engine {
        DbEngine::Sqlite => format!("DROP TABLE {}", quote_double(&table_name)),
        DbEngine::Mysql => format!("DROP TABLE {}", quote_backtick(&table_name)),
        DbEngine::Postgres => {
            let s = schema.filter(|x| !x.trim().is_empty()).unwrap_or("public");
            format!("DROP TABLE {}.{}", quote_double(s), quote_double(&table_name))
        }
    };
    execute_query(cfg, database, schema, &sql, 10).await?;
    Ok(())
}

fn strip_leading_sql_comments(mut sql: &str) -> &str {
    loop {
        sql = sql.trim_start();
        if let Some(rest) = sql.strip_prefix("--") {
            match rest.find('\n') {
                Some(idx) => sql = &rest[idx + 1..],
                None => return "",
            }
        } else if let Some(rest) = sql.strip_prefix("/*") {
            match rest.find("*/") {
                Some(idx) => sql = &rest[idx + 2..],
                None => return "",
            }
        } else {
            return sql;
        }
    }
}

fn has_multiple_sql_statements(sql: &str) -> bool {
    let mut in_single = false;
    let mut in_double = false;
    let mut seen_semi = false;
    let mut chars = sql.chars().peekable();
    while let Some(c) = chars.next() {
        if in_single {
            if c == '\'' {
                if chars.peek() == Some(&'\'') {
                    chars.next();
                } else {
                    in_single = false;
                }
            }
        } else if in_double {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                } else {
                    in_double = false;
                }
            }
        } else if c == '\'' {
            in_single = true;
        } else if c == '"' {
            in_double = true;
        } else if c == ';' {
            seen_semi = true;
        } else if seen_semi && !c.is_whitespace() {
            return true;
        }
    }
    false
}

pub async fn execute_query(
    cfg: &DbConnectionConfig,
    database: &str,
    schema: Option<&str>,
    sql: &str,
    max_rows: u32,
) -> AppResult<QueryResult> {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("Query SQL tidak boleh kosong.".into()));
    }

    let cap = max_rows.clamp(1, 1000) as usize;
    let started = Instant::now();

    match cfg.engine {
        DbEngine::Sqlite => {
            let path = sqlite_path_from_config(cfg)?;
            let query_owned = trimmed.to_string();
            tokio::task::spawn_blocking(move || {
                let conn = SqliteConn::open(&path)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;

                if has_multiple_sql_statements(&query_owned) {
                    let before_changes = conn.total_changes();
                    conn.execute_batch(&query_owned)
                        .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                    let affected = conn.total_changes().saturating_sub(before_changes);
                    return Ok::<QueryResult, AppError>(QueryResult {
                        columns: Vec::new(),
                        rows: Vec::new(),
                        affected_rows: affected,
                        duration_ms: started.elapsed().as_millis() as u64,
                        total_count: None,
                        has_more: false,
                        is_result_set: false,
                    });
                }

                let mut stmt = conn
                    .prepare(&query_owned)
                    .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;

                let col_count = stmt.column_count();
                if col_count > 0 {
                    let columns: Vec<String> = stmt
                        .column_names()
                        .into_iter()
                        .map(str::to_string)
                        .collect();
                    let mut rows_out = Vec::new();
                    let mut has_more = false;
                    let mut rows = stmt
                        .query([])
                        .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                    while let Some(row) = rows
                        .next()
                        .map_err(|e| AppError::ExecutionFailed(e.to_string()))?
                    {
                        if rows_out.len() >= cap {
                            has_more = true;
                            break;
                        }
                        let mut vals = Vec::with_capacity(col_count);
                        for i in 0..col_count {
                            vals.push(
                                row.get_ref(i)
                                    .map(sqlite_value_ref_to_json)
                                    .unwrap_or(JsonValue::Null),
                            );
                        }
                        rows_out.push(vals);
                    }
                    Ok::<QueryResult, AppError>(QueryResult {
                        columns,
                        rows: rows_out,
                        affected_rows: 0,
                        duration_ms: started.elapsed().as_millis() as u64,
                        total_count: None,
                        has_more,
                        is_result_set: true,
                    })
                } else {
                    let affected = stmt
                        .execute([])
                        .map_err(|e| AppError::ExecutionFailed(e.to_string()))?;
                    Ok::<QueryResult, AppError>(QueryResult {
                        columns: Vec::new(),
                        rows: Vec::new(),
                        affected_rows: affected as u64,
                        duration_ms: started.elapsed().as_millis() as u64,
                        total_count: None,
                        has_more: false,
                        is_result_set: false,
                    })
                }
            })
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
        }
        DbEngine::Mysql => {
            let db_opt = if database.trim().is_empty() {
                None
            } else {
                Some(database)
            };
            let mut conn = open_mysql_conn(cfg, db_opt).await?;
            let clean_lead = strip_leading_sql_comments(trimmed).to_ascii_uppercase();
            let looks_like_select = clean_lead.starts_with("SELECT")
                || clean_lead.starts_with("SHOW")
                || clean_lead.starts_with("DESCRIBE")
                || clean_lead.starts_with("DESC ")
                || clean_lead.starts_with("EXPLAIN")
                || clean_lead.starts_with("WITH");

            if looks_like_select {
                let mut result = conn
                    .query_iter(trimmed)
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;

                let columns: Vec<String> = result
                    .columns_ref()
                    .iter()
                    .map(|c| c.name_str().to_string())
                    .collect();

                let mut rows_out: Vec<Vec<JsonValue>> = Vec::new();
                let mut has_more = false;
                while let Some(row) = result
                    .next()
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?
                {
                    if rows_out.len() >= cap {
                        has_more = true;
                        // Drain remaining stream cleanly so connection stays valid before disconnect
                        continue;
                    }
                    rows_out.push(row.unwrap().into_iter().map(mysql_value_to_json).collect());
                }
                drop(result);
                let _ = conn.disconnect().await;

                Ok(QueryResult {
                    columns,
                    rows: rows_out,
                    affected_rows: 0,
                    duration_ms: started.elapsed().as_millis() as u64,
                    total_count: None,
                    has_more,
                    is_result_set: true,
                })
            } else {
                conn.query_drop(trimmed)
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;
                let affected = conn.affected_rows();
                let _ = conn.disconnect().await;
                Ok(QueryResult {
                    columns: Vec::new(),
                    rows: Vec::new(),
                    affected_rows: affected,
                    duration_ms: started.elapsed().as_millis() as u64,
                    total_count: None,
                    has_more: false,
                    is_result_set: false,
                })
            }
        }
        DbEngine::Postgres => {
            let client = open_pg_client(cfg, Some(database)).await?;
            if let Some(s) = schema.filter(|x| !x.trim().is_empty()) {
                let _ = client
                    .batch_execute(&format!("SET search_path TO {}", quote_double(s)))
                    .await;
            }
            let messages = client
                .simple_query(trimmed)
                .await
                .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;

            let mut columns: Vec<String> = Vec::new();
            let mut rows_out: Vec<Vec<JsonValue>> = Vec::new();
            let mut affected_rows = 0u64;
            let mut has_result_set = false;
            let mut has_more = false;

            for msg in messages {
                match msg {
                    SimpleQueryMessage::RowDescription(desc) => {
                        has_result_set = true;
                        columns = desc.iter().map(|c| c.name().to_string()).collect();
                        rows_out.clear();
                        has_more = false;
                    }
                    SimpleQueryMessage::Row(row) => {
                        has_result_set = true;
                        if columns.is_empty() {
                            columns = row.columns().iter().map(|c| c.name().to_string()).collect();
                        }
                        if rows_out.len() >= cap {
                            has_more = true;
                        } else {
                            let vals = (0..row.len())
                                .map(|i| pg_simple_cell_to_json(row.get(i)))
                                .collect();
                            rows_out.push(vals);
                        }
                    }
                    SimpleQueryMessage::CommandComplete(n) => {
                        affected_rows = n;
                    }
                    _ => {}
                }
            }

            Ok(QueryResult {
                columns,
                rows: rows_out,
                affected_rows,
                duration_ms: started.elapsed().as_millis() as u64,
                total_count: None,
                has_more,
                is_result_set: has_result_set,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::database::storage;
    use std::env;
    use std::fs;

    #[tokio::test]
    async fn sqlite_full_crud_pagination_structure_and_storage_lifecycle() {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let dir = env::temp_dir().join(format!("rpl_db_test_{ts}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let db_file = dir.join("school.sqlite");
        let cfg = DbConnectionConfig {
            id: "conn-1".into(),
            name: "School DB".into(),
            engine: DbEngine::Sqlite,
            file_path: Some(db_file.to_string_lossy().to_string()),
            host: None,
            port: None,
            username: None,
            password: None,
            database: None,
        };

        // Test connection & persistence
        test_connection(&cfg).await.unwrap();
        let project = dir.to_string_lossy().to_string();
        storage::save_connections(&project, std::slice::from_ref(&cfg)).unwrap();
        let loaded_conns = storage::load_connections(&project).unwrap();
        assert_eq!(loaded_conns.len(), 1);
        assert_eq!(loaded_conns[0].name, "School DB");

        // Create table
        create_table(
            &cfg,
            "main",
            None,
            "students",
            vec![
                CreateColumnSpec {
                    name: "id".into(),
                    data_type: "INTEGER".into(),
                    primary_key: true,
                    not_null: true,
                    auto_increment: true,
                    unique: false,
                    default_value: None,
                },
                CreateColumnSpec {
                    name: "name".into(),
                    data_type: "TEXT".into(),
                    primary_key: false,
                    not_null: true,
                    auto_increment: false,
                    unique: false,
                    default_value: None,
                },
                CreateColumnSpec {
                    name: "score".into(),
                    data_type: "INTEGER".into(),
                    primary_key: false,
                    not_null: false,
                    auto_increment: false,
                    unique: false,
                    default_value: Some("0".into()),
                },
            ],
        )
        .await
        .unwrap();

        let tables = list_tables(&cfg, "main", None).await.unwrap();
        assert_eq!(tables, vec!["students"]);

        let cols = get_table_structure(&cfg, "main", None, "students")
            .await
            .unwrap();
        assert_eq!(cols.len(), 3);
        assert!(cols[0].primary_key);
        assert!(cols[0].auto_increment);

        // Insert 3 rows and verify pagination (limit=2 -> page 1 has_more=true, page 2 has_more=false)
        for (name, score) in [("Ayu", 95), ("Budi", 88), ("Citra", 91)] {
            let mut row = RowMap::new();
            row.insert("name".into(), JsonValue::String(name.into()));
            row.insert("score".into(), JsonValue::Number(Number::from(score)));
            insert_row(&cfg, "main", None, "students", row)
                .await
                .unwrap();
        }

        let page1 = get_table_data(&cfg, "main", None, "students", 2, 0)
            .await
            .unwrap();
        assert_eq!(page1.rows.len(), 2);
        assert_eq!(page1.total_count, Some(3));
        assert!(page1.has_more);

        let page2 = get_table_data(&cfg, "main", None, "students", 2, 2)
            .await
            .unwrap();
        assert_eq!(page2.rows.len(), 1);
        assert!(!page2.has_more);

        // Update row
        let mut where_pk = RowMap::new();
        where_pk.insert("id".into(), JsonValue::Number(Number::from(2)));
        let mut patch = RowMap::new();
        patch.insert("score".into(), JsonValue::Number(Number::from(99)));
        let updated = update_row(&cfg, "main", None, "students", where_pk.clone(), patch)
            .await
            .unwrap();
        assert_eq!(updated, 1);

        // Execute custom SELECT query
        let qres = execute_query(
            &cfg,
            "main",
            None,
            "SELECT name, score FROM students WHERE id = 2",
            20,
        )
        .await
        .unwrap();
        assert!(qres.is_result_set);
        assert_eq!(qres.rows[0][1], JsonValue::Number(Number::from(99)));

        // Delete row & drop table
        let deleted = delete_row(&cfg, "main", None, "students", where_pk)
            .await
            .unwrap();
        assert_eq!(deleted, 1);

        drop_table(&cfg, "main", None, "students").await.unwrap();
        assert!(list_tables(&cfg, "main", None).await.unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn create_table_rejects_sql_injection_in_data_type_and_default_value() {
        let bad_type = build_create_table_sql(
            &DbEngine::Sqlite,
            None,
            "users",
            &[CreateColumnSpec {
                name: "bio".into(),
                data_type: "TEXT); DROP TABLE users; --".into(),
                primary_key: false,
                not_null: false,
                auto_increment: false,
                unique: false,
                default_value: None,
            }],
        );
        assert!(bad_type.is_err());

        let bad_default = build_create_table_sql(
            &DbEngine::Postgres,
            Some("public"),
            "users",
            &[CreateColumnSpec {
                name: "role".into(),
                data_type: "VARCHAR(32)".into(),
                primary_key: false,
                not_null: false,
                auto_increment: false,
                unique: false,
                default_value: Some("admin'); DROP TABLE users; --".into()),
            }],
        );
        assert!(bad_default.is_err());

        let good = build_create_table_sql(
            &DbEngine::Postgres,
            Some("public"),
            "users",
            &[
                CreateColumnSpec {
                    name: "role".into(),
                    data_type: "VARCHAR(32)".into(),
                    primary_key: false,
                    not_null: true,
                    auto_increment: false,
                    unique: false,
                    default_value: Some("student".into()),
                },
                CreateColumnSpec {
                    name: "created_at".into(),
                    data_type: "TIMESTAMP WITH TIME ZONE".into(),
                    primary_key: false,
                    not_null: false,
                    auto_increment: false,
                    unique: false,
                    default_value: Some("CURRENT_TIMESTAMP".into()),
                },
            ],
        )
        .unwrap();
        assert!(good.contains("DEFAULT 'student'"));
        assert!(good.contains("DEFAULT CURRENT_TIMESTAMP"));
    }

    #[tokio::test]
    async fn sqlite_alter_table_preserves_data_across_rename_add_drop_and_constraint_changes() {
        let dir = std::env::temp_dir().join(format!("rpl_db_alter_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let db_file = dir.join("alter_test.db");

        let cfg = DbConnectionConfig {
            id: "c-alter".into(),
            name: "Alter SQLite".into(),
            engine: DbEngine::Sqlite,
            file_path: Some(db_file.to_string_lossy().to_string()),
            host: None,
            port: None,
            username: None,
            password: None,
            database: None,
        };

        create_table(
            &cfg,
            "main",
            None,
            "students",
            vec![
                CreateColumnSpec {
                    name: "id".into(),
                    data_type: "INTEGER".into(),
                    primary_key: true,
                    not_null: true,
                    auto_increment: true,
                    unique: false,
                    default_value: None,
                },
                CreateColumnSpec {
                    name: "name".into(),
                    data_type: "TEXT".into(),
                    primary_key: false,
                    not_null: true,
                    auto_increment: false,
                    unique: false,
                    default_value: None,
                },
                CreateColumnSpec {
                    name: "score".into(),
                    data_type: "INTEGER".into(),
                    primary_key: false,
                    not_null: false,
                    auto_increment: false,
                    unique: false,
                    default_value: None,
                },
            ],
        )
        .await
        .unwrap();

        let mut row1 = RowMap::new();
        row1.insert("name".into(), JsonValue::String("Ayu".into()));
        row1.insert("score".into(), JsonValue::Number(Number::from(90)));
        insert_row(&cfg, "main", None, "students", row1)
            .await
            .unwrap();

        let mut row2 = RowMap::new();
        row2.insert("name".into(), JsonValue::String("Budi".into()));
        row2.insert("score".into(), JsonValue::Number(Number::from(85)));
        insert_row(&cfg, "main", None, "students", row2)
            .await
            .unwrap();

        // Edit table: rename table students -> siswa, rename name -> nama (+UNIQUE), add kelas NOT NULL, drop score
        alter_table(
            &cfg,
            "main",
            None,
            "students",
            "siswa",
            vec![
                AlterColumnSpec {
                    original_name: Some("id".into()),
                    name: "id".into(),
                    data_type: "INTEGER".into(),
                    primary_key: true,
                    not_null: true,
                    auto_increment: true,
                    unique: false,
                    default_value: None,
                },
                AlterColumnSpec {
                    original_name: Some("name".into()),
                    name: "nama".into(),
                    data_type: "TEXT".into(),
                    primary_key: false,
                    not_null: true,
                    auto_increment: false,
                    unique: true,
                    default_value: None,
                },
                AlterColumnSpec {
                    original_name: None,
                    name: "kelas".into(),
                    data_type: "TEXT".into(),
                    primary_key: false,
                    not_null: true,
                    auto_increment: false,
                    unique: false,
                    default_value: None,
                },
            ],
        )
        .await
        .unwrap();

        let tables = list_tables(&cfg, "main", None).await.unwrap();
        assert_eq!(tables, vec!["siswa".to_string()]);

        let cols = get_table_structure(&cfg, "main", None, "siswa")
            .await
            .unwrap();
        let col_names: Vec<&str> = cols.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(col_names, vec!["id", "nama", "kelas"]);
        assert!(cols[1].unique);

        let data = get_table_data(&cfg, "main", None, "siswa", 20, 0)
            .await
            .unwrap();
        assert_eq!(data.rows.len(), 2);
        assert_eq!(data.rows[0][1], JsonValue::String("Ayu".into()));
        assert_eq!(data.rows[0][2], JsonValue::String(String::new()));
        assert_eq!(data.rows[1][1], JsonValue::String("Budi".into()));

        let _ = fs::remove_dir_all(&dir);
    }
}
