use std::collections::HashSet;
use std::time::{Duration, Instant};

use mysql_async::prelude::*;
use mysql_async::{Conn as MysqlConn, OptsBuilder, Value as MysqlValue};
use rusqlite::types::{Value as SqliteValue, ValueRef as SqliteValueRef};
use rusqlite::{params_from_iter, Connection as SqliteConn};
use serde_json::{Number, Value as JsonValue};
use tokio_postgres::types::Type as PgType;
use tokio_postgres::{Config as PgConfig, NoTls};

use crate::core::error::{AppError, AppResult};
use crate::features::database::models::{
    ColumnInfo, CreateColumnSpec, DbConnectionConfig, DbEngine, QueryResult, RowMap,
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

fn pg_cell_to_json(row: &tokio_postgres::Row, idx: usize) -> JsonValue {
    let col_type = row.columns()[idx].type_();
    match *col_type {
        PgType::BOOL => row
            .try_get::<_, Option<bool>>(idx)
            .ok()
            .flatten()
            .map(JsonValue::Bool)
            .unwrap_or(JsonValue::Null),
        PgType::INT2 => row
            .try_get::<_, Option<i16>>(idx)
            .ok()
            .flatten()
            .map(|v| JsonValue::Number(Number::from(v)))
            .unwrap_or(JsonValue::Null),
        PgType::INT4 => row
            .try_get::<_, Option<i32>>(idx)
            .ok()
            .flatten()
            .map(|v| JsonValue::Number(Number::from(v)))
            .unwrap_or(JsonValue::Null),
        PgType::INT8 => row
            .try_get::<_, Option<i64>>(idx)
            .ok()
            .flatten()
            .map(|v| JsonValue::Number(Number::from(v)))
            .unwrap_or(JsonValue::Null),
        PgType::FLOAT4 => row
            .try_get::<_, Option<f32>>(idx)
            .ok()
            .flatten()
            .and_then(|v| Number::from_f64(v as f64))
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        PgType::FLOAT8 => row
            .try_get::<_, Option<f64>>(idx)
            .ok()
            .flatten()
            .and_then(Number::from_f64)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        PgType::JSON | PgType::JSONB => row
            .try_get::<_, Option<String>>(idx)
            .ok()
            .flatten()
            .map(JsonValue::String)
            .unwrap_or(JsonValue::Null),
        PgType::BYTEA => row
            .try_get::<_, Option<Vec<u8>>>(idx)
            .ok()
            .flatten()
            .map(|b| JsonValue::String(format!("<BYTEA {} B>", b.len())))
            .unwrap_or(JsonValue::Null),
        _ => {
            if let Ok(opt) = row.try_get::<_, Option<String>>(idx) {
                opt.map(JsonValue::String).unwrap_or(JsonValue::Null)
            } else if let Ok(opt) = row.try_get::<_, Option<i64>>(idx) {
                opt.map(|v| JsonValue::Number(Number::from(v)))
                    .unwrap_or(JsonValue::Null)
            } else {
                JsonValue::Null
            }
        }
    }
}

fn json_to_sql_literal_pg(val: &JsonValue) -> String {
    match val {
        JsonValue::Null => "NULL".to_string(),
        JsonValue::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        JsonValue::Number(n) => n.to_string(),
        JsonValue::String(s) => format!("'{}'", s.replace('\'', "''")),
        other => format!("'{}'", other.to_string().replace('\'', "''")),
    }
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
                for t in rows {
                    if let Ok(name) = t {
                        tables.push(name);
                    }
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
                for col in rows {
                    if let Ok(c) = col {
                        result.push(c);
                    }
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

            let raw_rows = client
                .query(
                    &format!("SELECT * FROM {qtable} LIMIT {} OFFSET {}", fetch_limit, offset),
                    &[],
                )
                .await
                .map_err(|e| {
                    AppError::ExecutionFailed(format!("Gagal memuat data PostgreSQL: {e}"))
                })?;

            let columns: Vec<String> = raw_rows
                .first()
                .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                .unwrap_or_default();

            let mut rows_out: Vec<Vec<JsonValue>> = raw_rows
                .iter()
                .map(|r| (0..r.len()).map(|i| pg_cell_to_json(r, i)).collect())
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
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let cols: Vec<String> = values.keys().map(|k| quote_double(k)).collect();
            let literals: Vec<String> = values.values().map(json_to_sql_literal_pg).collect();
            let sql = format!(
                "INSERT INTO {}.{} ({}) VALUES ({})",
                quote_double(target_schema),
                quote_double(&table_name),
                cols.join(", "),
                literals.join(", ")
            );
            let affected = client
                .execute(&sql, &[])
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
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let set_clauses: Vec<String> = values
                .iter()
                .map(|(k, v)| format!("{} = {}", quote_double(k), json_to_sql_literal_pg(v)))
                .collect();
            let where_clauses: Vec<String> = where_match
                .iter()
                .map(|(k, v)| {
                    if v.is_null() {
                        format!("{} IS NULL", quote_double(k))
                    } else {
                        format!("{} = {}", quote_double(k), json_to_sql_literal_pg(v))
                    }
                })
                .collect();
            let sql = format!(
                "UPDATE {}.{} SET {} WHERE {}",
                quote_double(target_schema),
                quote_double(&table_name),
                set_clauses.join(", "),
                where_clauses.join(" AND ")
            );
            let affected = client
                .execute(&sql, &[])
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
            let target_schema = schema.filter(|s| !s.trim().is_empty()).unwrap_or("public");
            let where_clauses: Vec<String> = where_match
                .iter()
                .map(|(k, v)| {
                    if v.is_null() {
                        format!("{} IS NULL", quote_double(k))
                    } else {
                        format!("{} = {}", quote_double(k), json_to_sql_literal_pg(v))
                    }
                })
                .collect();
            let sql = format!(
                "DELETE FROM {}.{} WHERE {}",
                quote_double(target_schema),
                quote_double(&table_name),
                where_clauses.join(" AND ")
            );
            let affected = client
                .execute(&sql, &[])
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
        let dtype = validate_identifier(&col.data_type, "Tipe data")?;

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
                parts.push(format!("DEFAULT {trimmed}"));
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
            let upper = trimmed.to_ascii_uppercase();
            let looks_like_select = upper.starts_with("SELECT")
                || upper.starts_with("SHOW")
                || upper.starts_with("DESCRIBE")
                || upper.starts_with("DESC ")
                || upper.starts_with("EXPLAIN")
                || upper.starts_with("WITH");

            if looks_like_select {
                let raw_rows: Vec<mysql_async::Row> = conn
                    .query(trimmed)
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;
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

                let has_more = raw_rows.len() > cap;
                let rows_out: Vec<Vec<JsonValue>> = raw_rows
                    .into_iter()
                    .take(cap)
                    .map(|r| r.unwrap().into_iter().map(mysql_value_to_json).collect())
                    .collect();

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
            let upper = trimmed.to_ascii_uppercase();
            let looks_like_select = upper.starts_with("SELECT")
                || upper.starts_with("SHOW")
                || upper.starts_with("EXPLAIN")
                || upper.starts_with("WITH")
                || upper.contains("RETURNING");

            if looks_like_select {
                let raw_rows = client
                    .query(trimmed, &[])
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;
                let columns: Vec<String> = raw_rows
                    .first()
                    .map(|r| r.columns().iter().map(|c| c.name().to_string()).collect())
                    .unwrap_or_default();
                let has_more = raw_rows.len() > cap;
                let rows_out: Vec<Vec<JsonValue>> = raw_rows
                    .iter()
                    .take(cap)
                    .map(|r| (0..r.len()).map(|i| pg_cell_to_json(r, i)).collect())
                    .collect();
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
                let affected = client
                    .execute(trimmed, &[])
                    .await
                    .map_err(|e| AppError::ExecutionFailed(format!("SQL Error: {e}")))?;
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
}
