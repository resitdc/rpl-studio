use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::functions::FunctionFlags;
use rusqlite::types::{Value as SqliteValue, ValueRef as SqliteValueRef};
use rusqlite::{params_from_iter, Connection as SqliteConn};

use crate::features::mysql_server::models::DEFAULT_MYSQL_VERSION;
use crate::features::mysql_server::mysql_compat::{
    build_count_sql_for_found_rows, convert_mysql_string_escapes, extract_insert_table_name,
    find_top_level_keyword_first, find_top_level_phrase_first, register_extended_mysql_functions,
    replace_set_type_with_text, rewrite_date_intervals, rewrite_delete_or_update_limit,
    rewrite_extract_expr, rewrite_group_concat, rewrite_insert_set, rewrite_json_arrows,
    rewrite_misc_mysql_operators, rewrite_mysql_casts, rewrite_on_duplicate_key_update,
    rewrite_substring_from, rewrite_timestampdiff, rewrite_update_join,
    rewrite_wordpress_multi_delete, split_top_level_commas_pub, sql_like_match,
    strip_any_charset_collate, strip_index_prefix_lengths, strip_select_hints,
    strip_select_locking_clauses,
};
use crate::features::mysql_server::protocol::UsersChangedCallback;
use crate::features::mysql_server::users::{try_parse_dcl, DclCommand, RequiredPrivilege, UserStore};

pub const DEFAULT_STARTER_DB: &str = "rpl_studio";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnType {
    Integer,
    Float,
    Text,
}

#[derive(Debug, Clone)]
pub struct ColumnMeta {
    pub name: String,
    pub col_type: ColumnType,
}

#[derive(Debug, Clone)]
pub enum CellValue {
    Null,
    Integer(i64),
    Float(f64),
    Text(String),
    Bytes(Vec<u8>),
}

pub enum QueryOutcome {
    ResultSet {
        columns: Vec<ColumnMeta>,
        rows: Vec<Vec<CellValue>>,
    },
    Affected {
        rows_affected: u64,
        last_insert_id: u64,
    },
}

pub type SqlErr = (u16, &'static str, String);

pub fn sanitize_db_name(raw: &str) -> Result<String, SqlErr> {
    let trimmed = raw
        .trim()
        .trim_matches('`')
        .trim_matches('"')
        .trim_matches('\'');
    if trimmed.is_empty()
        || trimmed.len() > 64
        || trimmed == "."
        || trimmed == ".."
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err((
            1102,
            "42000",
            format!("Incorrect database name '{trimmed}'"),
        ));
    }
    Ok(trimmed.to_string())
}

pub fn list_databases_in_dir(data_dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };
    let mut dbs = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                if ext.eq_ignore_ascii_case("sqlite3") {
                    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                        dbs.push(stem.to_string());
                    }
                }
            }
        }
    }
    dbs.sort();
    dbs
}

pub fn ensure_default_database(data_dir: &Path) {
    let _ = fs::create_dir_all(data_dir);
    if list_databases_in_dir(data_dir).is_empty() {
        let starter_path = data_dir.join(format!("{DEFAULT_STARTER_DB}.sqlite3"));
        if !starter_path.exists() {
            let _ = SqliteConn::open(&starter_path);
        }
    }
}

pub struct SqlEngine {
    data_dir: PathBuf,
    username: String,
    account_host: String,
    peer_host: String,
    conn_id: u32,
    user_store: Arc<UserStore>,
    on_users_changed: UsersChangedCallback,
    current_db: Option<String>,
    sqlite_conn: Option<SqliteConn>,
    last_insert_id: u64,
    last_found_rows: Arc<Mutex<i64>>,
    last_row_count: i64,
}

impl SqlEngine {
    pub fn new(
        data_dir: PathBuf,
        username: String,
        account_host: String,
        peer_host: String,
        conn_id: u32,
        user_store: Arc<UserStore>,
        on_users_changed: UsersChangedCallback,
    ) -> Self {
        Self {
            data_dir,
            username,
            account_host,
            peer_host,
            conn_id,
            user_store,
            on_users_changed,
            current_db: None,
            sqlite_conn: None,
            last_insert_id: 0,
            last_found_rows: Arc::new(Mutex::new(0)),
            last_row_count: 0,
        }
    }

    fn has_priv(&self, db: Option<&str>, table: Option<&str>, req: RequiredPrivilege) -> bool {
        self.user_store
            .has_privilege(&self.username, &self.account_host, db, table, req)
    }

    fn require_db_access(&self, db: &str) -> Result<(), SqlErr> {
        if db.eq_ignore_ascii_case("information_schema") {
            return Ok(());
        }
        if self.has_priv(Some(db), None, RequiredPrivilege::AnyAccess) {
            Ok(())
        } else {
            Err((
                1044,
                "42000",
                format!(
                    "Access denied for user '{}'@'{}' to database '{db}'",
                    self.username, self.peer_host
                ),
            ))
        }
    }

    fn require_privilege(
        &self,
        db: Option<&str>,
        table: Option<&str>,
        req: RequiredPrivilege,
    ) -> Result<(), SqlErr> {
        if self.has_priv(db, table, req) {
            return Ok(());
        }
        match req {
            RequiredPrivilege::CreateUser | RequiredPrivilege::GrantOption => Err((
                1227,
                "42000",
                format!(
                    "Access denied; you need (at least one of) the {} privilege(s) for this operation",
                    req.as_str()
                ),
            )),
            RequiredPrivilege::AnyAccess => Err((
                1044,
                "42000",
                format!(
                    "Access denied for user '{}'@'{}' to database '{}'",
                    self.username,
                    self.peer_host,
                    db.unwrap_or("")
                ),
            )),
            other => {
                if let Some(tbl) = table {
                    Err((
                        1142,
                        "42000",
                        format!(
                            "{} command denied to user '{}'@'{}' for table '{tbl}'",
                            other.as_str(),
                            self.username,
                            self.peer_host
                        ),
                    ))
                } else {
                    Err((
                        1044,
                        "42000",
                        format!(
                            "Access denied for user '{}'@'{}' to database '{}'",
                            self.username,
                            self.peer_host,
                            db.unwrap_or("*")
                        ),
                    ))
                }
            }
        }
    }

    pub fn current_database(&self) -> Option<&str> {
        self.current_db.as_deref()
    }

    fn db_file_path(&self, db_name: &str) -> PathBuf {
        self.data_dir.join(format!("{db_name}.sqlite3"))
    }

    fn open_sqlite_for(&self, db_name: &str) -> Result<SqliteConn, SqlErr> {
        let path = self.db_file_path(db_name);
        if !path.is_file() {
            return Err((1049, "42000", format!("Unknown database '{db_name}'")));
        }
        let conn = SqliteConn::open(&path)
            .map_err(|e| (1049, "HY000", format!("Failed to open database '{db_name}': {e}")))?;
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        let _ = conn.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;",
        );
        register_mysql_functions(
            &conn,
            Some(db_name),
            &self.username,
            self.conn_id,
            Arc::clone(&self.last_found_rows),
        );
        Ok(conn)
    }

    pub fn select_database(&mut self, raw_name: &str) -> Result<(), SqlErr> {
        let db = sanitize_db_name(raw_name)?;
        if db.eq_ignore_ascii_case("information_schema") {
            self.current_db = Some("information_schema".to_string());
            self.sqlite_conn = None;
            return Ok(());
        }
        self.require_db_access(&db)?;
        let conn = self.open_sqlite_for(&db)?;
        self.current_db = Some(db);
        self.sqlite_conn = Some(conn);
        Ok(())
    }

    fn ensure_conn(&mut self) -> Result<&mut SqliteConn, SqlErr> {
        if self.sqlite_conn.is_none() {
            let Some(ref db) = self.current_db else {
                return Err((1046, "3D000", "No database selected".to_string()));
            };
            if db.eq_ignore_ascii_case("information_schema") {
                return Err((
                    1044,
                    "42000",
                    "Access denied for virtual database 'information_schema'".to_string(),
                ));
            }
            let conn = self.open_sqlite_for(db)?;
            self.sqlite_conn = Some(conn);
        }
        Ok(self.sqlite_conn.as_mut().unwrap())
    }

    pub fn probe_statement_columns(&mut self, sql: &str) -> Vec<ColumnMeta> {
        let trimmed = strip_leading_comments(sql).trim().trim_end_matches(';').trim();
        let upper = trimmed.to_ascii_uppercase();
        if !upper.starts_with("SELECT") && !upper.starts_with("WITH") {
            return Vec::new();
        }
        let translated = translate_dml_sql(trimmed);
        let Ok(conn) = self.ensure_conn() else {
            return Vec::new();
        };
        let Ok(stmt) = conn.prepare(&translated) else {
            return Vec::new();
        };
        stmt.column_names()
            .into_iter()
            .map(|name| ColumnMeta {
                name: name.to_string(),
                col_type: ColumnType::Text,
            })
            .collect()
    }

    pub fn execute_query(&mut self, raw_sql: &str, params: &[CellValue]) -> Result<QueryOutcome, SqlErr> {
        let cleaned = strip_leading_comments(raw_sql).trim().trim_end_matches(';').trim();
        if cleaned.is_empty() {
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: self.last_insert_id,
            });
        }

        let upper = cleaned.to_ascii_uppercase();

        // 0. SQL DCL: CREATE USER, ALTER USER, SET PASSWORD, DROP USER, RENAME USER, GRANT, REVOKE, SHOW GRANTS
        if upper.starts_with("CREATE USER")
            || upper.starts_with("ALTER USER")
            || upper.starts_with("SET PASSWORD")
            || upper.starts_with("DROP USER")
            || upper.starts_with("RENAME USER")
            || upper.starts_with("GRANT ")
            || upper.starts_with("REVOKE ")
            || upper.starts_with("SHOW GRANTS")
        {
            if let Some(dcl) = try_parse_dcl(cleaned)? {
                return self.handle_dcl_command(dcl);
            }
        }

        // 0b. Virtual `mysql.user` table queries (e.g. `SELECT User, Host FROM mysql.user`)
        if upper.starts_with("SELECT ") && upper.contains("MYSQL.USER") {
            return self.handle_mysql_user_select(cleaned);
        }

        // 1. Session SET / LOCK / FLUSH / maintenance commands
        if upper.starts_with("SET ")
            || upper.starts_with("LOCK TABLES")
            || upper == "UNLOCK TABLES"
            || upper.starts_with("FLUSH ")
            || upper.starts_with("ANALYZE TABLE")
            || upper.starts_with("OPTIMIZE TABLE")
            || upper.starts_with("CHECK TABLE")
            || upper.starts_with("REPAIR TABLE")
        {
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: self.last_insert_id,
            });
        }

        // 2. Database-level commands
        if upper.starts_with("USE ") {
            let db_raw = cleaned[4..].trim();
            self.select_database(db_raw)?;
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: self.last_insert_id,
            });
        }

        if upper.starts_with("SHOW DATABASES") || upper.starts_with("SHOW SCHEMAS") {
            let dbs = list_databases_in_dir(&self.data_dir);
            let rows = dbs
                .into_iter()
                .filter(|d| self.has_priv(Some(d), None, RequiredPrivilege::AnyAccess))
                .map(|d| vec![CellValue::Text(d)])
                .collect();
            return Ok(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "Database".into(),
                    col_type: ColumnType::Text,
                }],
                rows,
            });
        }

        if upper.starts_with("CREATE DATABASE") || upper.starts_with("CREATE SCHEMA") {
            return self.handle_create_database(cleaned);
        }

        if upper.starts_with("DROP DATABASE") || upper.starts_with("DROP SCHEMA") {
            return self.handle_drop_database(cleaned);
        }

        // 3. SHOW commands
        if upper.starts_with("SHOW ") {
            return self.handle_show_command(cleaned, &upper);
        }

        // 4. DESCRIBE / DESC
        if upper.starts_with("DESCRIBE ") || upper.starts_with("DESC ") {
            let rest = if upper.starts_with("DESCRIBE ") {
                cleaned[9..].trim()
            } else {
                cleaned[5..].trim()
            };
            return self.handle_describe_table(rest, None, false);
        }

        // 5. INFORMATION_SCHEMA virtual queries
        if upper.contains("INFORMATION_SCHEMA.") {
            if let Some(res) = self.try_handle_information_schema(cleaned, &upper)? {
                return Ok(res);
            }
        }

        // 6. Meta / system SELECT queries that work even without a selected database
        if upper.starts_with("SELECT ") && !upper.contains(" FROM ") {
            if let Some(res) = self.try_handle_meta_select(cleaned, &upper) {
                return Ok(res);
            }
        }

        // 7. Transactions
        if upper == "START TRANSACTION"
            || upper.starts_with("START TRANSACTION ")
            || upper == "BEGIN"
            || upper == "BEGIN WORK"
        {
            let conn = self.ensure_conn()?;
            let _ = conn.execute_batch("BEGIN");
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: self.last_insert_id,
            });
        }
        if upper == "COMMIT" || upper == "ROLLBACK" {
            let conn = self.ensure_conn()?;
            let _ = conn.execute_batch(&upper);
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: self.last_insert_id,
            });
        }

        // 8. TRUNCATE [TABLE]
        if upper.starts_with("TRUNCATE ") {
            let target = cleaned[9..].trim();
            let tbl = if target.to_ascii_uppercase().starts_with("TABLE ") {
                target[6..].trim()
            } else {
                target
            };
            let tbl_clean = unquote_ident(tbl);
            let db_snap = self.current_db.clone();
            if !self.has_priv(db_snap.as_deref(), Some(&tbl_clean), RequiredPrivilege::Drop)
                && !self.has_priv(db_snap.as_deref(), Some(&tbl_clean), RequiredPrivilege::Delete)
            {
                self.require_privilege(db_snap.as_deref(), Some(&tbl_clean), RequiredPrivilege::Drop)?;
            }
            let conn = self.ensure_conn()?;
            let affected = conn
                .execute(&format!("DELETE FROM {}", quote_double(&tbl_clean)), [])
                .map_err(map_sqlite_err)?;
            let _ = conn.execute(
                "DELETE FROM sqlite_sequence WHERE name = ?1",
                [tbl_clean],
            );
            return Ok(QueryOutcome::Affected {
                rows_affected: affected as u64,
                last_insert_id: 0,
            });
        }

        // 9. CREATE TABLE translation (including secondary indexes from KEY/INDEX clauses)
        if upper.starts_with("CREATE TABLE") || upper.starts_with("CREATE TEMPORARY TABLE") {
            let target_tbl = extract_ddl_table_name(cleaned);
            self.require_privilege(
                self.current_db.as_deref(),
                target_tbl.as_deref(),
                RequiredPrivilege::Create,
            )?;
            let (translated_table, index_stmts) = translate_create_table_with_indexes(cleaned);
            let conn = self.ensure_conn()?;
            conn.execute_batch(&translated_table).map_err(map_sqlite_err)?;
            for idx_sql in index_stmts {
                let _ = conn.execute_batch(&idx_sql);
            }
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: 0,
            });
        }

        // 9b. DROP TEMPORARY TABLE -> DROP TABLE
        if upper.starts_with("DROP TEMPORARY TABLE") {
            let rewritten = format!("DROP TABLE{}", &cleaned[20..]);
            let target_tbl = extract_ddl_table_name(&rewritten);
            self.require_privilege(
                self.current_db.as_deref(),
                target_tbl.as_deref(),
                RequiredPrivilege::Drop,
            )?;
            let conn = self.ensure_conn()?;
            conn.execute_batch(&rewritten).map_err(map_sqlite_err)?;
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: 0,
            });
        }

        // 9c. CREATE [UNIQUE] INDEX with prefix lengths like `(191)`
        if upper.starts_with("CREATE INDEX ") || upper.starts_with("CREATE UNIQUE INDEX ") {
            let target_tbl = extract_create_index_table_name(cleaned);
            self.require_privilege(
                self.current_db.as_deref(),
                target_tbl.as_deref(),
                RequiredPrivilege::Index,
            )?;
            let rewritten = strip_index_prefix_lengths(cleaned);
            let conn = self.ensure_conn()?;
            conn.execute_batch(&rewritten).map_err(map_sqlite_err)?;
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: 0,
            });
        }

        // 10. ALTER TABLE (supports CHANGE/MODIFY/ADD/DROP COLUMN, ADD/DROP INDEX, CONVERT/ENGINE no-ops)
        if upper.starts_with("ALTER TABLE ") {
            let target_tbl = extract_ddl_table_name(cleaned);
            self.require_privilege(
                self.current_db.as_deref(),
                target_tbl.as_deref(),
                RequiredPrivilege::Alter,
            )?;
            return self.handle_alter_table(cleaned);
        }

        // 10b. Enforce DML / generic DDL privileges before running on SQLite
        self.enforce_sql_privileges(cleaned, &upper)?;

        // 11. Standard SQL execution on active database (or in-memory fallback for pure SELECT expressions)
        let is_result_query = upper.starts_with("SELECT")
            || upper.starts_with("WITH")
            || upper.starts_with("EXPLAIN")
            || upper.starts_with("PRAGMA");

        let (without_hints, had_calc_found_rows) = if is_result_query {
            strip_select_hints(cleaned)
        } else {
            (cleaned.to_string(), false)
        };

        let mut translated = translate_dml_sql(&without_hints);
        let sqlite_params: Vec<SqliteValue> = params.iter().map(cell_to_sqlite_value).collect();

        // Resolve ON DUPLICATE KEY UPDATE using table's real unique/PK constraints
        if find_top_level_phrase_first(&translated, "ON DUPLICATE KEY UPDATE").is_some() {
            let conflict_cols = if let Some(tbl) = extract_insert_table_name(&translated) {
                let conn = self.ensure_conn()?;
                resolve_conflict_columns(conn, &tbl, &translated)
            } else {
                Vec::new()
            };
            translated = rewrite_on_duplicate_key_update(&translated, &conflict_cols);
        }

        if is_result_query && self.current_db.is_none() {
            // Allow `SELECT 1 + 1`, `SELECT NOW()`, `SELECT FOUND_ROWS()`, etc. without selecting a DB
            let mem = SqliteConn::open_in_memory().map_err(map_sqlite_err)?;
            register_mysql_functions(
                &mem,
                None,
                &self.username,
                self.conn_id,
                Arc::clone(&self.last_found_rows),
            );
            return run_select_on_conn(&mem, &translated, &sqlite_params);
        }

        let found_rows_arc = Arc::clone(&self.last_found_rows);
        let conn = self.ensure_conn()?;
        if is_result_query {
            let total_before_limit = if had_calc_found_rows {
                let count_sql = build_count_sql_for_found_rows(&translated);
                conn.query_row(&count_sql, params_from_iter(sqlite_params.iter()), |r| {
                    r.get::<_, i64>(0)
                })
                .ok()
            } else {
                None
            };

            let outcome = run_select_on_conn(conn, &translated, &sqlite_params)?;
            if let QueryOutcome::ResultSet { ref rows, .. } = outcome {
                let count = total_before_limit.unwrap_or(rows.len() as i64);
                if let Ok(mut guard) = found_rows_arc.lock() {
                    *guard = count;
                }
            }
            Ok(outcome)
        } else {
            let affected = conn
                .execute(&translated, params_from_iter(sqlite_params))
                .map_err(map_sqlite_err)?;
            let last_id = if upper.starts_with("INSERT") || upper.starts_with("REPLACE") {
                conn.last_insert_rowid().max(0) as u64
            } else {
                0
            };
            if last_id > 0 {
                self.last_insert_id = last_id;
            }
            self.last_row_count = affected as i64;
            Ok(QueryOutcome::Affected {
                rows_affected: affected as u64,
                last_insert_id: last_id,
            })
        }
    }

    fn handle_create_database(&mut self, sql: &str) -> Result<QueryOutcome, SqlErr> {
        let tokens: Vec<&str> = sql.split_whitespace().collect();
        let mut idx = 2usize; // after CREATE DATABASE
        let mut if_not_exists = false;
        if tokens.len() >= 5
            && tokens[2].eq_ignore_ascii_case("IF")
            && tokens[3].eq_ignore_ascii_case("NOT")
            && tokens[4].eq_ignore_ascii_case("EXISTS")
        {
            if_not_exists = true;
            idx = 5;
        }
        let Some(raw_name) = tokens.get(idx) else {
            return Err((1064, "42000", "You have an error in your SQL syntax near 'CREATE DATABASE'".into()));
        };
        let db = sanitize_db_name(raw_name)?;
        self.require_privilege(Some(&db), None, RequiredPrivilege::Create)?;
        let path = self.db_file_path(&db);
        if path.exists() {
            if if_not_exists {
                return Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                });
            }
            return Err((
                1007,
                "HY000",
                format!("Can't create database '{db}'; database exists"),
            ));
        }
        let _ = fs::create_dir_all(&self.data_dir);
        SqliteConn::open(&path)
            .map_err(|e| (1006, "HY000", format!("Can't create database '{db}': {e}")))?;
        Ok(QueryOutcome::Affected {
            rows_affected: 1,
            last_insert_id: 0,
        })
    }

    fn handle_drop_database(&mut self, sql: &str) -> Result<QueryOutcome, SqlErr> {
        let tokens: Vec<&str> = sql.split_whitespace().collect();
        let mut idx = 2usize;
        let mut if_exists = false;
        if tokens.len() >= 4
            && tokens[2].eq_ignore_ascii_case("IF")
            && tokens[3].eq_ignore_ascii_case("EXISTS")
        {
            if_exists = true;
            idx = 4;
        }
        let Some(raw_name) = tokens.get(idx) else {
            return Err((1064, "42000", "You have an error in your SQL syntax near 'DROP DATABASE'".into()));
        };
        let db = sanitize_db_name(raw_name)?;
        self.require_privilege(Some(&db), None, RequiredPrivilege::Drop)?;
        let path = self.db_file_path(&db);
        if !path.exists() {
            if if_exists {
                return Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                });
            }
            return Err((
                1008,
                "HY000",
                format!("Can't drop database '{db}'; database doesn't exist"),
            ));
        }
        if self.current_db.as_deref() == Some(db.as_str()) {
            self.sqlite_conn = None;
            self.current_db = None;
        }
        fs::remove_file(&path)
            .map_err(|e| (1010, "HY000", format!("Error dropping database '{db}': {e}")))?;
        Ok(QueryOutcome::Affected {
            rows_affected: 1,
            last_insert_id: 0,
        })
    }

    fn handle_show_command(&mut self, sql: &str, upper: &str) -> Result<QueryOutcome, SqlErr> {
        let like_pattern = extract_like_pattern(sql);

        if upper.starts_with("SHOW TABLES") || upper.starts_with("SHOW FULL TABLES") {
            let full = upper.starts_with("SHOW FULL TABLES");
            let target_db = extract_from_db(sql)
                .or_else(|| self.current_db.clone())
                .ok_or_else(|| (1046, "3D000", "No database selected".to_string()))?;

            let db_clean = sanitize_db_name(&target_db)?;
            self.require_db_access(&db_clean)?;
            let conn = self.open_sqlite_for(&db_clean)?;
            let mut stmt = conn
                .prepare(
                    "SELECT name, type FROM sqlite_master
                     WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
                     ORDER BY name",
                )
                .map_err(map_sqlite_err)?;

            let mut rows = Vec::new();
            let iter = stmt
                .query_map([], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })
                .map_err(map_sqlite_err)?;
            for item in iter.flatten() {
                if !self.has_priv(Some(&db_clean), Some(&item.0), RequiredPrivilege::AnyAccess) {
                    continue;
                }
                if let Some(ref pat) = like_pattern {
                    if !sql_like_match(&item.0, pat) {
                        continue;
                    }
                }
                if full {
                    let kind = if item.1.eq_ignore_ascii_case("view") {
                        "VIEW"
                    } else {
                        "BASE TABLE"
                    };
                    rows.push(vec![
                        CellValue::Text(item.0),
                        CellValue::Text(kind.to_string()),
                    ]);
                } else {
                    rows.push(vec![CellValue::Text(item.0)]);
                }
            }

            let mut columns = vec![ColumnMeta {
                name: format!("Tables_in_{db_clean}"),
                col_type: ColumnType::Text,
            }];
            if full {
                columns.push(ColumnMeta {
                    name: "Table_type".into(),
                    col_type: ColumnType::Text,
                });
            }
            return Ok(QueryOutcome::ResultSet { columns, rows });
        }

        if upper.starts_with("SHOW COLUMNS") || upper.starts_with("SHOW FULL COLUMNS") {
            let full = upper.starts_with("SHOW FULL COLUMNS");
            // SHOW [FULL] COLUMNS FROM `tbl` [FROM `db`] [LIKE '...']
            let after_from = sql
                .split_whitespace()
                .skip_while(|w| !w.eq_ignore_ascii_case("FROM") && !w.eq_ignore_ascii_case("IN"))
                .skip(1)
                .collect::<Vec<_>>();
            let tbl = after_from
                .first()
                .copied()
                .ok_or_else(|| (1064, "42000", "Missing table name in SHOW COLUMNS".into()))?;
            let db_override = if after_from.len() >= 3
                && (after_from[1].eq_ignore_ascii_case("FROM")
                    || after_from[1].eq_ignore_ascii_case("IN"))
            {
                Some(after_from[2])
            } else {
                None
            };
            return self.handle_describe_table(tbl, db_override, full);
        }

        if upper.starts_with("SHOW CREATE TABLE") {
            let tbl_raw = sql[17..].trim();
            let tbl = unquote_ident(tbl_raw);
            self.require_privilege(
                self.current_db.as_deref(),
                Some(&tbl),
                RequiredPrivilege::AnyAccess,
            )?;
            let conn = self.ensure_conn()?;
            let create_sql: String = conn
                .query_row(
                    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
                    [&tbl],
                    |r| r.get(0),
                )
                .map_err(|_| (1146, "42S02", format!("Table '{tbl}' doesn't exist")))?;
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta {
                        name: "Table".into(),
                        col_type: ColumnType::Text,
                    },
                    ColumnMeta {
                        name: "Create Table".into(),
                        col_type: ColumnType::Text,
                    },
                ],
                rows: vec![vec![CellValue::Text(tbl), CellValue::Text(create_sql)]],
            });
        }

        if upper.starts_with("SHOW VARIABLES") {
            let vars = vec![
                ("version", DEFAULT_MYSQL_VERSION),
                ("character_set_server", "utf8mb4"),
                ("character_set_client", "utf8mb4"),
                ("character_set_connection", "utf8mb4"),
                ("character_set_results", "utf8mb4"),
                ("collation_server", "utf8mb4_unicode_520_ci"),
                ("collation_connection", "utf8mb4_unicode_520_ci"),
                ("max_allowed_packet", "67108864"),
                ("sql_mode", "NO_ENGINE_SUBSTITUTION"),
                ("time_zone", "SYSTEM"),
                ("autocommit", "ON"),
                ("lower_case_table_names", "1"),
            ];
            let rows = vars
                .into_iter()
                .filter(|(k, _)| match &like_pattern {
                    Some(pat) => sql_like_match(k, pat),
                    None => true,
                })
                .map(|(k, v)| vec![CellValue::Text(k.into()), CellValue::Text(v.into())])
                .collect();
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta {
                        name: "Variable_name".into(),
                        col_type: ColumnType::Text,
                    },
                    ColumnMeta {
                        name: "Value".into(),
                        col_type: ColumnType::Text,
                    },
                ],
                rows,
            });
        }

        if upper.starts_with("SHOW STATUS") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta {
                        name: "Variable_name".into(),
                        col_type: ColumnType::Text,
                    },
                    ColumnMeta {
                        name: "Value".into(),
                        col_type: ColumnType::Text,
                    },
                ],
                rows: vec![vec![
                    CellValue::Text("Threads_connected".into()),
                    CellValue::Text("1".into()),
                ]],
            });
        }

        if upper.starts_with("SHOW WARNINGS") || upper.starts_with("SHOW ERRORS") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta {
                        name: "Level".into(),
                        col_type: ColumnType::Text,
                    },
                    ColumnMeta {
                        name: "Code".into(),
                        col_type: ColumnType::Integer,
                    },
                    ColumnMeta {
                        name: "Message".into(),
                        col_type: ColumnType::Text,
                    },
                ],
                rows: Vec::new(),
            });
        }

        if upper.starts_with("SHOW TABLE STATUS") {
            let db_clean = extract_from_db(sql)
                .or_else(|| self.current_db.clone())
                .ok_or_else(|| (1046, "3D000", "No database selected".to_string()))?;
            let db_clean = sanitize_db_name(&db_clean)?;
            self.require_db_access(&db_clean)?;
            let conn = self.open_sqlite_for(&db_clean)?;
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
                .map_err(map_sqlite_err)?;
            let names: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(map_sqlite_err)?
                .flatten()
                .filter(|n| self.has_priv(Some(&db_clean), Some(n), RequiredPrivilege::AnyAccess))
                .filter(|n| match &like_pattern {
                    Some(pat) => sql_like_match(n, pat),
                    None => true,
                })
                .collect();
            let rows = names
                .into_iter()
                .map(|n| {
                    let row_count: i64 = conn
                        .query_row(&format!("SELECT COUNT(*) FROM {}", quote_double(&n)), [], |r| r.get(0))
                        .unwrap_or(0);
                    vec![
                        CellValue::Text(n),
                        CellValue::Text("InnoDB".into()),
                        CellValue::Integer(10),
                        CellValue::Text("Dynamic".into()),
                        CellValue::Integer(row_count),
                        CellValue::Text("utf8mb4_unicode_520_ci".into()),
                    ]
                })
                .collect();
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "Name".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Engine".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Version".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Row_format".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Rows".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Collation".into(), col_type: ColumnType::Text },
                ],
                rows,
            });
        }

        if upper.starts_with("SHOW INDEX") || upper.starts_with("SHOW KEYS") {
            let after_from: Vec<&str> = sql
                .split_whitespace()
                .skip_while(|w| !w.eq_ignore_ascii_case("FROM") && !w.eq_ignore_ascii_case("IN"))
                .skip(1)
                .collect();
            let mut rows = Vec::new();
            if let Some(tbl_raw) = after_from.first() {
                let tbl = unquote_ident(tbl_raw);
                if let Ok(conn) = self.ensure_conn() {
                    // 1. PRIMARY KEY columns from PRAGMA table_info
                    if let Ok(mut pk_stmt) =
                        conn.prepare(&format!("PRAGMA table_info({})", quote_double(&tbl)))
                    {
                        let mut pk_cols: Vec<(i64, String)> = pk_stmt
                            .query_map([], |r| Ok((r.get::<_, i64>(5)?, r.get::<_, String>(1)?)))
                            .ok()
                            .into_iter()
                            .flatten()
                            .flatten()
                            .filter(|(pk, _)| *pk > 0)
                            .collect();
                        pk_cols.sort_by_key(|(pk, _)| *pk);
                        for (seq, col_name) in pk_cols {
                            rows.push(vec![
                                CellValue::Text(tbl.clone()),
                                CellValue::Integer(0),
                                CellValue::Text("PRIMARY".into()),
                                CellValue::Integer(seq),
                                CellValue::Text(col_name),
                                CellValue::Text("A".into()),
                                CellValue::Integer(0),
                                CellValue::Null,
                                CellValue::Null,
                                CellValue::Text("".into()),
                                CellValue::Text("BTREE".into()),
                                CellValue::Text("".into()),
                                CellValue::Text("".into()),
                            ]);
                        }
                    }
                    // 2. Named & auto indexes from PRAGMA index_list + index_info
                    if let Ok(mut idx_stmt) =
                        conn.prepare(&format!("PRAGMA index_list({})", quote_double(&tbl)))
                    {
                        let idx_list: Vec<(String, i64, String)> = idx_stmt
                            .query_map([], |r| {
                                Ok((
                                    r.get::<_, String>(1)?,
                                    r.get::<_, i64>(2)?,
                                    r.get::<_, String>(3).unwrap_or_default(),
                                ))
                            })
                            .ok()
                            .into_iter()
                            .flatten()
                            .flatten()
                            .collect();
                        for (idx_name, is_unique, origin) in idx_list {
                            if origin == "pk" {
                                continue;
                            }
                            let key_display = idx_name
                                .strip_prefix(&format!("idx_{tbl}_"))
                                .unwrap_or(&idx_name)
                                .to_string();
                            if let Ok(mut info_stmt) = conn
                                .prepare(&format!("PRAGMA index_info({})", quote_double(&idx_name)))
                            {
                                let cols: Vec<(i64, String)> = info_stmt
                                    .query_map([], |r| {
                                        Ok((r.get::<_, i64>(0)? + 1, r.get::<_, String>(2)?))
                                    })
                                    .ok()
                                    .into_iter()
                                    .flatten()
                                    .flatten()
                                    .collect();
                                for (seq, col_name) in cols {
                                    rows.push(vec![
                                        CellValue::Text(tbl.clone()),
                                        CellValue::Integer(if is_unique != 0 { 0 } else { 1 }),
                                        CellValue::Text(key_display.clone()),
                                        CellValue::Integer(seq),
                                        CellValue::Text(col_name),
                                        CellValue::Text("A".into()),
                                        CellValue::Integer(0),
                                        CellValue::Null,
                                        CellValue::Null,
                                        CellValue::Text("YES".into()),
                                        CellValue::Text("BTREE".into()),
                                        CellValue::Text("".into()),
                                        CellValue::Text("".into()),
                                    ]);
                                }
                            }
                        }
                    }
                }
            }
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "Table".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Non_unique".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Key_name".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Seq_in_index".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Column_name".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Collation".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Cardinality".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Sub_part".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Packed".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Null".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Index_type".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Comment".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Index_comment".into(), col_type: ColumnType::Text },
                ],
                rows,
            });
        }

        if upper.starts_with("SHOW COLLATION") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "Collation".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Charset".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Id".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Default".into(), col_type: ColumnType::Text },
                ],
                rows: vec![
                    vec![
                        CellValue::Text("utf8mb4_unicode_520_ci".into()),
                        CellValue::Text("utf8mb4".into()),
                        CellValue::Integer(246),
                        CellValue::Text("Yes".into()),
                    ],
                    vec![
                        CellValue::Text("utf8mb4_general_ci".into()),
                        CellValue::Text("utf8mb4".into()),
                        CellValue::Integer(45),
                        CellValue::Text("".into()),
                    ],
                ],
            });
        }

        if upper.starts_with("SHOW ENGINES") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "Engine".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Support".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Comment".into(), col_type: ColumnType::Text },
                ],
                rows: vec![vec![
                    CellValue::Text("InnoDB".into()),
                    CellValue::Text("DEFAULT".into()),
                    CellValue::Text("RPL Studio Embedded SQLite Storage Engine".into()),
                ]],
            });
        }

        if upper.starts_with("SHOW GRANTS") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: format!("Grants for {}@localhost", self.username),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(format!(
                    "GRANT ALL PRIVILEGES ON *.* TO '{}'@'localhost' WITH GRANT OPTION",
                    self.username
                ))]],
            });
        }

        // Generic SHOW fallback (e.g., SHOW COLLATION / SHOW CHARSET)
        Ok(QueryOutcome::ResultSet {
            columns: vec![ColumnMeta {
                name: "Value".into(),
                col_type: ColumnType::Text,
            }],
            rows: Vec::new(),
        })
    }

    fn handle_describe_table(
        &mut self,
        raw_table: &str,
        db_override: Option<&str>,
        full: bool,
    ) -> Result<QueryOutcome, SqlErr> {
        let (db_name, table_name) = if let Some((left, right)) = raw_table.split_once('.') {
            (sanitize_db_name(left)?, unquote_ident(right))
        } else {
            let db = db_override
                .map(|s| s.to_string())
                .or_else(|| self.current_db.clone())
                .ok_or_else(|| (1046, "3D000", "No database selected".to_string()))?;
            (sanitize_db_name(&db)?, unquote_ident(raw_table))
        };

        self.require_privilege(Some(&db_name), Some(&table_name), RequiredPrivilege::AnyAccess)?;
        let conn = self.open_sqlite_for(&db_name)?;
        let create_sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?1",
                [&table_name],
                |r| r.get(0),
            )
            .map_err(|_| {
                (
                    1146,
                    "42S02",
                    format!("Table '{db_name}.{table_name}' doesn't exist"),
                )
            })?;

        let unique_cols = collect_unique_columns(&conn, &table_name);
        let upper_sql = create_sql.to_ascii_uppercase();
        let has_autoincrement = upper_sql.contains("AUTOINCREMENT");

        let mut stmt = conn
            .prepare(&format!("PRAGMA table_info({})", quote_double(&table_name)))
            .map_err(map_sqlite_err)?;

        let mut rows = Vec::new();
        let iter = stmt
            .query_map([], |r| {
                let name: String = r.get(1)?;
                let dtype: String = r.get::<_, String>(2).unwrap_or_else(|_| "TEXT".into());
                let not_null: i64 = r.get(3)?;
                let default_val: Option<String> = r.get(4)?;
                let pk: i64 = r.get(5)?;
                Ok((name, dtype, not_null != 0, default_val, pk != 0))
            })
            .map_err(map_sqlite_err)?;

        for item in iter.flatten() {
            let (name, dtype, not_null, default_val, pk) = item;
            let key = if pk {
                "PRI"
            } else if unique_cols.contains(&name) {
                "UNI"
            } else {
                ""
            };
            let extra = if pk && has_autoincrement && dtype.to_ascii_uppercase().contains("INT") {
                "auto_increment"
            } else {
                ""
            };
            if full {
                let is_text_like = {
                    let du = dtype.to_ascii_uppercase();
                    du.contains("CHAR") || du.contains("TEXT") || du.is_empty()
                };
                rows.push(vec![
                    CellValue::Text(name),
                    CellValue::Text(if dtype.is_empty() { "TEXT".into() } else { dtype }),
                    if is_text_like {
                        CellValue::Text("utf8mb4_unicode_520_ci".into())
                    } else {
                        CellValue::Null
                    },
                    CellValue::Text(if not_null || pk { "NO".into() } else { "YES".into() }),
                    CellValue::Text(key.into()),
                    match default_val {
                        Some(v) => CellValue::Text(v),
                        None => CellValue::Null,
                    },
                    CellValue::Text(extra.into()),
                    CellValue::Text("select,insert,update,references".into()),
                    CellValue::Text("".into()),
                ]);
            } else {
                rows.push(vec![
                    CellValue::Text(name),
                    CellValue::Text(if dtype.is_empty() { "TEXT".into() } else { dtype }),
                    CellValue::Text(if not_null || pk { "NO".into() } else { "YES".into() }),
                    CellValue::Text(key.into()),
                    match default_val {
                        Some(v) => CellValue::Text(v),
                        None => CellValue::Null,
                    },
                    CellValue::Text(extra.into()),
                ]);
            }
        }

        let columns = if full {
            vec![
                ColumnMeta { name: "Field".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Type".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Collation".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Null".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Key".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Default".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Extra".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Privileges".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Comment".into(), col_type: ColumnType::Text },
            ]
        } else {
            vec![
                ColumnMeta { name: "Field".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Type".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Null".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Key".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Default".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Extra".into(), col_type: ColumnType::Text },
            ]
        };

        Ok(QueryOutcome::ResultSet { columns, rows })
    }

    fn try_handle_information_schema(
        &self,
        sql: &str,
        upper: &str,
    ) -> Result<Option<QueryOutcome>, SqlErr> {
        if upper.contains("INFORMATION_SCHEMA.SCHEMATA") {
            let dbs = list_databases_in_dir(&self.data_dir);
            let rows = dbs
                .into_iter()
                .filter(|d| self.has_priv(Some(d), None, RequiredPrivilege::AnyAccess))
                .map(|d| vec![CellValue::Text(d)])
                .collect();
            return Ok(Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "SCHEMA_NAME".into(),
                    col_type: ColumnType::Text,
                }],
                rows,
            }));
        }

        if upper.contains("INFORMATION_SCHEMA.TABLES") {
            let target_dbs = match extract_quoted_eq_value(sql, "TABLE_SCHEMA") {
                Some(db) => vec![db],
                None => match &self.current_db {
                    Some(db) if !db.eq_ignore_ascii_case("information_schema") => vec![db.clone()],
                    _ => list_databases_in_dir(&self.data_dir),
                },
            };
            let filter_name_eq = extract_quoted_eq_value(sql, "TABLE_NAME");
            let filter_name_like = if filter_name_eq.is_none() && upper.contains("TABLE_NAME") {
                extract_like_pattern(sql)
            } else {
                None
            };
            let mut rows = Vec::new();
            for db in target_dbs {
                if !self.has_priv(Some(&db), None, RequiredPrivilege::AnyAccess) {
                    continue;
                }
                if let Ok(conn) = self.open_sqlite_for(&db) {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
                    ) {
                        if let Ok(iter) = stmt.query_map([], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                        }) {
                            for (name, kind) in iter.flatten() {
                                if !self.has_priv(Some(&db), Some(&name), RequiredPrivilege::AnyAccess) {
                                    continue;
                                }
                                if let Some(ref eq_name) = filter_name_eq {
                                    if !name.eq_ignore_ascii_case(eq_name) {
                                        continue;
                                    }
                                }
                                if let Some(ref pat) = filter_name_like {
                                    if !sql_like_match(&name, pat) {
                                        continue;
                                    }
                                }
                                rows.push(vec![
                                    CellValue::Text(db.clone()),
                                    CellValue::Text(name),
                                    CellValue::Text(if kind == "view" {
                                        "VIEW".into()
                                    } else {
                                        "BASE TABLE".into()
                                    }),
                                ]);
                            }
                        }
                    }
                }
            }
            if upper.contains("COUNT(") {
                return Ok(Some(QueryOutcome::ResultSet {
                    columns: vec![ColumnMeta {
                        name: "COUNT(*)".into(),
                        col_type: ColumnType::Integer,
                    }],
                    rows: vec![vec![CellValue::Integer(rows.len() as i64)]],
                }));
            }
            return Ok(Some(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "TABLE_SCHEMA".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "TABLE_NAME".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "TABLE_TYPE".into(), col_type: ColumnType::Text },
                ],
                rows,
            }));
        }

        if upper.contains("INFORMATION_SCHEMA.COLUMNS") {
            let target_db = extract_quoted_eq_value(sql, "TABLE_SCHEMA")
                .or_else(|| self.current_db.clone());
            let target_tbl = extract_quoted_eq_value(sql, "TABLE_NAME");
            let mut rows = Vec::new();
            if let Some(db) = target_db {
                if let Ok(conn) = self.open_sqlite_for(&db) {
                    let tables: Vec<String> = match target_tbl {
                        Some(t) => vec![t],
                        None => conn
                            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
                            .and_then(|mut s| {
                                Ok(s.query_map([], |r| r.get::<_, String>(0))?
                                    .flatten()
                                    .collect())
                            })
                            .unwrap_or_default(),
                    };
                    for tbl in tables {
                        if let Ok(mut stmt) =
                            conn.prepare(&format!("PRAGMA table_info({})", quote_double(&tbl)))
                        {
                            if let Ok(iter) = stmt.query_map([], |r| {
                                Ok((
                                    r.get::<_, String>(1)?,
                                    r.get::<_, String>(2).unwrap_or_else(|_| "TEXT".into()),
                                    r.get::<_, i64>(3)? != 0,
                                ))
                            }) {
                                for (col_name, dtype, not_null) in iter.flatten() {
                                    rows.push(vec![
                                        CellValue::Text(db.clone()),
                                        CellValue::Text(tbl.clone()),
                                        CellValue::Text(col_name),
                                        CellValue::Text(dtype),
                                        CellValue::Text(if not_null { "NO".into() } else { "YES".into() }),
                                    ]);
                                }
                            }
                        }
                    }
                }
            }
            return Ok(Some(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "TABLE_SCHEMA".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "TABLE_NAME".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "COLUMN_NAME".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "DATA_TYPE".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "IS_NULLABLE".into(), col_type: ColumnType::Text },
                ],
                rows,
            }));
        }

        Ok(None)
    }

    fn try_handle_meta_select(&self, sql: &str, upper: &str) -> Option<QueryOutcome> {
        let expr_part = sql[7..].trim();
        let upper_expr = upper[7..].trim();

        if upper_expr == "1" {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "1".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(1)]],
            });
        }
        if upper_expr.starts_with("VERSION()") || upper_expr.starts_with("@@VERSION") {
            let val = if upper_expr.starts_with("@@VERSION_COMMENT") {
                "RPL Studio Embedded MySQL"
            } else {
                DEFAULT_MYSQL_VERSION
            };
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: expr_part.to_string(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(val.into())]],
            });
        }
        if upper_expr.starts_with("DATABASE()") || upper_expr.starts_with("SCHEMA()") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "DATABASE()".into(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![match &self.current_db {
                    Some(db) => CellValue::Text(db.clone()),
                    None => CellValue::Null,
                }]],
            });
        }
        if upper_expr.starts_with("LAST_INSERT_ID()") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "LAST_INSERT_ID()".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(self.last_insert_id as i64)]],
            });
        }
        if upper_expr == "FOUND_ROWS()" {
            let val = *self.last_found_rows.lock().unwrap_or_else(|e| e.into_inner());
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "FOUND_ROWS()".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(val)]],
            });
        }
        if upper_expr == "ROW_COUNT()" {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "ROW_COUNT()".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(self.last_row_count)]],
            });
        }
        if upper_expr.starts_with("@@MAX_ALLOWED_PACKET") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "@@max_allowed_packet".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(67_108_864)]],
            });
        }
        if upper_expr.starts_with("@@AUTOCOMMIT") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "@@autocommit".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(1)]],
            });
        }
        if upper_expr.starts_with("@@SQL_MODE") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "@@sql_mode".into(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(
                    "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION".into(),
                )]],
            });
        }
        if upper_expr.starts_with("@@TX_ISOLATION")
            || upper_expr.starts_with("@@TRANSACTION_ISOLATION")
        {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: expr_part.to_string(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text("REPEATABLE-READ".into())]],
            });
        }
        if upper_expr.starts_with("CURRENT_USER()") || upper_expr == "CURRENT_USER" {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: expr_part.to_string(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(format!(
                    "{}@{}",
                    self.username, self.account_host
                ))]],
            });
        }
        if upper_expr.starts_with("USER()") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: expr_part.to_string(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(format!(
                    "{}@{}",
                    self.username, self.peer_host
                ))]],
            });
        }
        if upper_expr.starts_with("CONNECTION_ID()") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: "CONNECTION_ID()".into(),
                    col_type: ColumnType::Integer,
                }],
                rows: vec![vec![CellValue::Integer(self.conn_id as i64)]],
            });
        }
        // Handle multi-variable system queries like `SELECT @@max_allowed_packet, @@sql_mode`
        if upper_expr.contains("@@") {
            let parts: Vec<&str> = expr_part.split(',').map(str::trim).collect();
            let mut cols = Vec::new();
            let mut row = Vec::new();
            for p in parts {
                let pu = p.to_ascii_uppercase();
                cols.push(ColumnMeta {
                    name: p.to_string(),
                    col_type: ColumnType::Text,
                });
                if pu.contains("VERSION") {
                    row.push(CellValue::Text(DEFAULT_MYSQL_VERSION.into()));
                } else if pu.contains("MAX_ALLOWED_PACKET") {
                    row.push(CellValue::Text("67108864".into()));
                } else if pu.contains("AUTOCOMMIT") {
                    row.push(CellValue::Text("1".into()));
                } else if pu.contains("ISOLATION") {
                    row.push(CellValue::Text("REPEATABLE-READ".into()));
                } else if pu.contains("TIME_ZONE") {
                    row.push(CellValue::Text("SYSTEM".into()));
                } else {
                    row.push(CellValue::Text(String::new()));
                }
            }
            return Some(QueryOutcome::ResultSet {
                columns: cols,
                rows: vec![row],
            });
        }
        None
    }

    fn handle_dcl_command(&mut self, cmd: DclCommand) -> Result<QueryOutcome, SqlErr> {
        match cmd {
            DclCommand::CreateUser {
                if_not_exists,
                username,
                host,
                password,
            } => {
                self.require_privilege(None, None, RequiredPrivilege::CreateUser)?;
                self.user_store
                    .create_user(&username, &host, &password, Vec::new(), if_not_exists)?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::AlterUser {
                if_exists,
                username,
                host,
                password,
            } => {
                let is_self = username == self.username
                    && host.eq_ignore_ascii_case(&self.account_host);
                if !is_self {
                    self.require_privilege(None, None, RequiredPrivilege::CreateUser)?;
                }
                self.user_store
                    .alter_user_password(&username, &host, &password, if_exists)?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::SetPassword { target, password } => {
                let (username, host) = match target {
                    Some((u, h)) => {
                        let is_self = u == self.username
                            && h.eq_ignore_ascii_case(&self.account_host);
                        if !is_self {
                            self.require_privilege(None, None, RequiredPrivilege::CreateUser)?;
                        }
                        (u, h)
                    }
                    None => (self.username.clone(), self.account_host.clone()),
                };
                self.user_store
                    .alter_user_password(&username, &host, &password, false)?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::DropUser { if_exists, users } => {
                self.require_privilege(None, None, RequiredPrivilege::CreateUser)?;
                for (u, h) in users {
                    self.user_store.drop_user(&u, &h, if_exists)?;
                }
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::RenameUser {
                old_user,
                old_host,
                new_user,
                new_host,
            } => {
                self.require_privilege(None, None, RequiredPrivilege::CreateUser)?;
                self.user_store
                    .rename_user(&old_user, &old_host, &new_user, &new_host)?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::Grant {
                privileges,
                database,
                table,
                username,
                host,
                identified_by,
                with_grant_option,
            } => {
                let scope_db = if database == "*" {
                    None
                } else {
                    Some(database.as_str())
                };
                let scope_tbl = if table == "*" {
                    None
                } else {
                    Some(table.as_str())
                };
                if !self.user_store.is_admin(&self.username, &self.account_host) {
                    self.require_privilege(scope_db, scope_tbl, RequiredPrivilege::GrantOption)?;
                }
                self.user_store.grant_privileges(
                    &username,
                    &host,
                    &database,
                    &table,
                    &privileges,
                    with_grant_option,
                    identified_by.as_deref(),
                )?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::Revoke {
                privileges,
                database,
                table,
                username,
                host,
                all_scopes,
            } => {
                let scope_db = if database == "*" {
                    None
                } else {
                    Some(database.as_str())
                };
                let scope_tbl = if table == "*" {
                    None
                } else {
                    Some(table.as_str())
                };
                if !self.user_store.is_admin(&self.username, &self.account_host) {
                    self.require_privilege(scope_db, scope_tbl, RequiredPrivilege::GrantOption)?;
                }
                self.user_store.revoke_privileges(
                    &username,
                    &host,
                    &database,
                    &table,
                    &privileges,
                    all_scopes,
                )?;
                (self.on_users_changed)();
                Ok(QueryOutcome::Affected {
                    rows_affected: 0,
                    last_insert_id: 0,
                })
            }
            DclCommand::ShowGrants { target } => {
                let (target_user, target_host) = match target {
                    Some((u, h)) => {
                        let is_self = u == self.username
                            && h.eq_ignore_ascii_case(&self.account_host);
                        if !is_self
                            && !self.user_store.is_admin(&self.username, &self.account_host)
                            && !self.has_priv(None, None, RequiredPrivilege::CreateUser)
                        {
                            return Err((
                                1142,
                                "42000",
                                format!(
                                    "SELECT command denied to user '{}'@'{}' for table 'user'",
                                    self.username, self.peer_host
                                ),
                            ));
                        }
                        if self.user_store.user_exists(&u, &h) {
                            (u, h)
                        } else if h == "%" {
                            self.user_store
                                .find_user_by_name_any_host(&u)
                                .unwrap_or((u, h))
                        } else {
                            (u, h)
                        }
                    }
                    None => (self.username.clone(), self.account_host.clone()),
                };
                let grants = self
                    .user_store
                    .format_grants_for(&target_user, &target_host)?;
                let rows = grants
                    .into_iter()
                    .map(|line| vec![CellValue::Text(line)])
                    .collect();
                Ok(QueryOutcome::ResultSet {
                    columns: vec![ColumnMeta {
                        name: format!("Grants for {target_user}@{target_host}"),
                        col_type: ColumnType::Text,
                    }],
                    rows,
                })
            }
        }
    }

    fn handle_mysql_user_select(&self, _sql: &str) -> Result<QueryOutcome, SqlErr> {
        if !self.user_store.is_admin(&self.username, &self.account_host)
            && !self.has_priv(Some("mysql"), Some("user"), RequiredPrivilege::Select)
        {
            return Err((
                1142,
                "42000",
                format!(
                    "SELECT command denied to user '{}'@'{}' for table 'user'",
                    self.username, self.peer_host
                ),
            ));
        }
        let users = self.user_store.list_users();
        let rows = users
            .into_iter()
            .map(|u| {
                vec![
                    CellValue::Text(u.username),
                    CellValue::Text(u.host),
                    CellValue::Text("mysql_native_password".into()),
                    CellValue::Text(if u.has_password { "YES" } else { "NO" }.into()),
                ]
            })
            .collect();
        Ok(QueryOutcome::ResultSet {
            columns: vec![
                ColumnMeta {
                    name: "User".into(),
                    col_type: ColumnType::Text,
                },
                ColumnMeta {
                    name: "Host".into(),
                    col_type: ColumnType::Text,
                },
                ColumnMeta {
                    name: "plugin".into(),
                    col_type: ColumnType::Text,
                },
                ColumnMeta {
                    name: "has_password".into(),
                    col_type: ColumnType::Text,
                },
            ],
            rows,
        })
    }

    fn enforce_sql_privileges(&self, sql: &str, upper: &str) -> Result<(), SqlErr> {
        if self.user_store.is_admin(&self.username, &self.account_host) {
            return Ok(());
        }
        let db = self.current_db.as_deref();

        if upper.starts_with("SELECT") || upper.starts_with("WITH") {
            let tables = extract_select_table_names(sql);
            for tbl in tables {
                let (t_db, t_name) = split_qualified_table(&tbl, db);
                self.require_privilege(t_db.as_deref(), Some(&t_name), RequiredPrivilege::Select)?;
            }
            return Ok(());
        }

        if upper.starts_with("INSERT") || upper.starts_with("REPLACE") {
            let tbl = extract_insert_table_name(sql).or_else(|| extract_dml_table_name(sql, "INTO"));
            if let Some(t) = tbl {
                let (t_db, t_name) = split_qualified_table(&t, db);
                self.require_privilege(t_db.as_deref(), Some(&t_name), RequiredPrivilege::Insert)?;
            } else {
                self.require_privilege(db, None, RequiredPrivilege::Insert)?;
            }
            return Ok(());
        }

        if upper.starts_with("UPDATE") {
            let tbl = extract_update_table_name(sql);
            if let Some(t) = tbl {
                let (t_db, t_name) = split_qualified_table(&t, db);
                self.require_privilege(t_db.as_deref(), Some(&t_name), RequiredPrivilege::Update)?;
            } else {
                self.require_privilege(db, None, RequiredPrivilege::Update)?;
            }
            return Ok(());
        }

        if upper.starts_with("DELETE") {
            let tbl = extract_dml_table_name(sql, "FROM");
            if let Some(t) = tbl {
                let (t_db, t_name) = split_qualified_table(&t, db);
                self.require_privilege(t_db.as_deref(), Some(&t_name), RequiredPrivilege::Delete)?;
            } else {
                self.require_privilege(db, None, RequiredPrivilege::Delete)?;
            }
            return Ok(());
        }

        if upper.starts_with("DROP TABLE") || upper.starts_with("DROP VIEW") {
            let tbl = extract_ddl_table_name(sql);
            self.require_privilege(db, tbl.as_deref(), RequiredPrivilege::Drop)?;
            return Ok(());
        }

        if upper.starts_with("CREATE VIEW") {
            let tbl = extract_ddl_table_name(sql);
            self.require_privilege(db, tbl.as_deref(), RequiredPrivilege::Create)?;
            return Ok(());
        }

        if upper.starts_with("DROP INDEX") {
            self.require_privilege(db, None, RequiredPrivilege::Index)?;
            return Ok(());
        }

        Ok(())
    }

    fn handle_alter_table(&mut self, sql: &str) -> Result<QueryOutcome, SqlErr> {
        let rest = sql[12..].trim();
        let (raw_table, action_raw) = split_first_ident(rest);
        let table_name = unquote_ident(raw_table);

        // Support multi-action ALTER TABLE (e.g. `ALTER TABLE wp_wc_orders ADD COLUMN a INT, ADD INDEX idx_a (a)`)
        let sub_actions = split_top_level_commas_pub(action_raw.trim());
        for sub in sub_actions {
            let trimmed = sub.trim();
            if !trimmed.is_empty() {
                self.execute_single_alter_action(&table_name, trimmed)?;
            }
        }
        Ok(QueryOutcome::Affected {
            rows_affected: 0,
            last_insert_id: 0,
        })
    }

    fn execute_single_alter_action(
        &mut self,
        table_name: &str,
        action: &str,
    ) -> Result<(), SqlErr> {
        let action_upper = action.to_ascii_uppercase();

        // MySQL table-option & constraint no-ops (WordPress/WooCommerce/Elementor migrations)
        if action_upper.starts_with("CONVERT TO ")
            || action_upper.starts_with("DEFAULT CHARACTER SET")
            || action_upper.starts_with("CHARACTER SET")
            || action_upper.starts_with("COLLATE ")
            || action_upper.starts_with("ENGINE")
            || action_upper.starts_with("AUTO_INCREMENT")
            || action_upper.starts_with("DROP FOREIGN KEY ")
            || action_upper.starts_with("ADD CONSTRAINT ")
            || action_upper.starts_with("ADD FOREIGN KEY ")
            || action_upper.starts_with("DROP PRIMARY KEY")
            || action_upper.starts_with("ADD PRIMARY KEY")
        {
            return Ok(());
        }

        // Handle ADD [UNIQUE] INDEX / KEY idx_name (cols...)
        if action_upper.starts_with("ADD INDEX ")
            || action_upper.starts_with("ADD KEY ")
            || action_upper.starts_with("ADD UNIQUE INDEX ")
            || action_upper.starts_with("ADD UNIQUE KEY ")
            || action_upper.starts_with("ADD UNIQUE ")
        {
            let is_unique = action_upper.contains("UNIQUE");
            if let (Some(open), Some(close)) = (action.find('('), action.rfind(')')) {
                let prefix = action[..open].trim();
                let idx_raw = prefix.split_whitespace().last().unwrap_or("idx");
                let idx_clean = unquote_ident(idx_raw);
                let idx_name = if idx_clean.eq_ignore_ascii_case("INDEX")
                    || idx_clean.eq_ignore_ascii_case("KEY")
                    || idx_clean.eq_ignore_ascii_case("UNIQUE")
                {
                    format!("idx_{table_name}_auto")
                } else {
                    format!("idx_{table_name}_{idx_clean}")
                };
                let cols = strip_index_prefix_lengths(&action[open + 1..close]);
                let uniq_kw = if is_unique { "UNIQUE " } else { "" };
                let create_idx = format!(
                    "CREATE {uniq_kw}INDEX IF NOT EXISTS {} ON {} ({cols})",
                    quote_double(&idx_name),
                    quote_double(table_name)
                );
                let conn = self.ensure_conn()?;
                conn.execute_batch(&create_idx).map_err(map_sqlite_err)?;
            }
            return Ok(());
        }

        // Handle DROP INDEX / KEY idx_name
        if action_upper.starts_with("DROP INDEX ") || action_upper.starts_with("DROP KEY ") {
            let idx_raw = action.split_whitespace().nth(2).unwrap_or("");
            let idx_clean = unquote_ident(idx_raw);
            let conn = self.ensure_conn()?;
            let _ = conn.execute_batch(&format!(
                "DROP INDEX IF EXISTS {}; DROP INDEX IF EXISTS {};",
                quote_double(&format!("idx_{table_name}_{idx_clean}")),
                quote_double(&idx_clean)
            ));
            return Ok(());
        }

        // Handle CHANGE [COLUMN] old_col new_col <def> or MODIFY [COLUMN] col <def>
        if action_upper.starts_with("CHANGE ") || action_upper.starts_with("MODIFY ") {
            let is_change = action_upper.starts_with("CHANGE ");
            let mut tail = action[6..].trim();
            if tail.to_ascii_uppercase().starts_with("COLUMN ") {
                tail = tail[7..].trim();
            }
            let (old_col_raw, after_old) = split_first_ident(tail);
            let old_col = unquote_ident(old_col_raw);
            let (new_col, col_def_raw) = if is_change {
                let (nc_raw, def) = split_first_ident(after_old.trim());
                (unquote_ident(nc_raw), def.trim())
            } else {
                (old_col.clone(), after_old.trim())
            };

            let conn = self.ensure_conn()?;
            rebuild_sqlite_table_column(conn, table_name, &old_col, &new_col, col_def_raw)?;
            return Ok(());
        }

        // Handle ADD [COLUMN] ... (strip MySQL AFTER/FIRST positioning)
        let translated = if action_upper.starts_with("ADD ") {
            let cleaned_action = strip_mysql_column_position(action);
            let body = cleaned_action[4..].trim();
            let body_no_col = if body.to_ascii_uppercase().starts_with("COLUMN ") {
                body[7..].trim()
            } else {
                body
            };
            let translated_col = translate_column_def(body_no_col);
            format!(
                "ALTER TABLE {} ADD COLUMN {}",
                quote_double(table_name),
                translated_col
            )
        } else {
            format!(
                "ALTER TABLE {} {}",
                quote_double(table_name),
                action.replace('`', "\"")
            )
        };

        let conn = self.ensure_conn()?;
        conn.execute_batch(&translated).map_err(map_sqlite_err)?;
        Ok(())
    }
}

fn rebuild_sqlite_table_column(
    conn: &SqliteConn,
    table_name: &str,
    old_col: &str,
    new_col: &str,
    new_def_raw: &str,
) -> Result<(), SqlErr> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", quote_double(table_name)))
        .map_err(map_sqlite_err)?;

    struct ExistingCol {
        name: String,
        dtype: String,
        not_null: bool,
        default_val: Option<String>,
        pk: bool,
    }

    let cols: Vec<ExistingCol> = stmt
        .query_map([], |r| {
            Ok(ExistingCol {
                name: r.get(1)?,
                dtype: r.get::<_, String>(2).unwrap_or_else(|_| "TEXT".into()),
                not_null: r.get::<_, i64>(3)? != 0,
                default_val: r.get(4)?,
                pk: r.get::<_, i64>(5)? != 0,
            })
        })
        .map_err(map_sqlite_err)?
        .flatten()
        .collect();

    if cols.is_empty() {
        return Err((1146, "42S02", format!("Table '{table_name}' doesn't exist")));
    }

    let create_sql: String = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [table_name],
            |r| r.get(0),
        )
        .unwrap_or_default();
    let had_autoinc = create_sql.to_ascii_uppercase().contains("AUTOINCREMENT");
    let unique_cols = collect_unique_columns(conn, table_name);

    let temp_name = format!("__rpl_mysql_rebuild_{table_name}");
    let mut new_col_defs = Vec::new();
    let mut select_exprs = Vec::new();
    let mut target_cols = Vec::new();
    let mut found = false;

    for col in &cols {
        if col.name.eq_ignore_ascii_case(old_col) {
            found = true;
            let mut full_def = format!("{} {}", quote_double(new_col), new_def_raw);
            if col.pk && !full_def.to_ascii_uppercase().contains("PRIMARY KEY") {
                full_def.push_str(" PRIMARY KEY");
            }
            new_col_defs.push(translate_column_def(&full_def));
            target_cols.push(quote_double(new_col));
            select_exprs.push(quote_double(&col.name));
        } else {
            let mut def = format!(
                "{} {}",
                quote_double(&col.name),
                if col.dtype.is_empty() { "TEXT" } else { &col.dtype }
            );
            if col.pk {
                if had_autoinc && col.dtype.to_ascii_uppercase().contains("INT") {
                    def = format!("{} INTEGER PRIMARY KEY AUTOINCREMENT", quote_double(&col.name));
                } else {
                    def.push_str(" PRIMARY KEY");
                }
            }
            if col.not_null && !col.pk {
                def.push_str(" NOT NULL");
            }
            if unique_cols.contains(&col.name) && !col.pk {
                def.push_str(" UNIQUE");
            }
            if let Some(ref d) = col.default_val {
                def.push_str(&format!(" DEFAULT {d}"));
            }
            new_col_defs.push(def);
            target_cols.push(quote_double(&col.name));
            select_exprs.push(quote_double(&col.name));
        }
    }

    if !found {
        return Err((
            1054,
            "42S22",
            format!("Unknown column '{old_col}' in '{table_name}'"),
        ));
    }

    let batch = format!(
        "PRAGMA foreign_keys = OFF;\n\
         BEGIN TRANSACTION;\n\
         CREATE TABLE {} ({});\n\
         INSERT INTO {} ({}) SELECT {} FROM {};\n\
         DROP TABLE {};\n\
         ALTER TABLE {} RENAME TO {};\n\
         COMMIT;\n\
         PRAGMA foreign_keys = ON;",
        quote_double(&temp_name),
        new_col_defs.join(", "),
        quote_double(&temp_name),
        target_cols.join(", "),
        select_exprs.join(", "),
        quote_double(table_name),
        quote_double(table_name),
        quote_double(&temp_name),
        quote_double(table_name),
    );

    if let Err(err) = conn.execute_batch(&batch) {
        let _ = conn.execute_batch("ROLLBACK; PRAGMA foreign_keys = ON;");
        return Err(map_sqlite_err(err));
    }
    Ok(())
}

fn run_select_on_conn(
    conn: &SqliteConn,
    sql: &str,
    params: &[SqliteValue],
) -> Result<QueryOutcome, SqlErr> {
    let mut stmt = conn.prepare(sql).map_err(map_sqlite_err)?;
    let col_names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let col_count = col_names.len();

    let mut inferred_types = vec![None::<ColumnType>; col_count];
    let mut rows_out = Vec::new();
    let mut rows = stmt
        .query(params_from_iter(params.iter().cloned()))
        .map_err(map_sqlite_err)?;

    while let Some(row) = rows.next().map_err(map_sqlite_err)? {
        let mut cells = Vec::with_capacity(col_count);
        for idx in 0..col_count {
            let val = row.get_ref(idx).unwrap_or(SqliteValueRef::Null);
            let cell = match val {
                SqliteValueRef::Null => CellValue::Null,
                SqliteValueRef::Integer(i) => {
                    inferred_types[idx] = match inferred_types[idx] {
                        None | Some(ColumnType::Integer) => Some(ColumnType::Integer),
                        Some(ColumnType::Float) => Some(ColumnType::Float),
                        Some(ColumnType::Text) => Some(ColumnType::Text),
                    };
                    CellValue::Integer(i)
                }
                SqliteValueRef::Real(f) => {
                    inferred_types[idx] = match inferred_types[idx] {
                        None | Some(ColumnType::Integer) | Some(ColumnType::Float) => {
                            Some(ColumnType::Float)
                        }
                        Some(ColumnType::Text) => Some(ColumnType::Text),
                    };
                    CellValue::Float(f)
                }
                SqliteValueRef::Text(bytes) => {
                    inferred_types[idx] = Some(ColumnType::Text);
                    CellValue::Text(String::from_utf8_lossy(bytes).to_string())
                }
                SqliteValueRef::Blob(bytes) => {
                    inferred_types[idx] = Some(ColumnType::Text);
                    CellValue::Bytes(bytes.to_vec())
                }
            };
            cells.push(cell);
        }
        rows_out.push(cells);
    }

    let columns = col_names
        .into_iter()
        .enumerate()
        .map(|(i, name)| ColumnMeta {
            name,
            col_type: inferred_types[i].unwrap_or(ColumnType::Text),
        })
        .collect();

    Ok(QueryOutcome::ResultSet {
        columns,
        rows: rows_out,
    })
}

fn cell_to_sqlite_value(val: &CellValue) -> SqliteValue {
    match val {
        CellValue::Null => SqliteValue::Null,
        CellValue::Integer(i) => SqliteValue::Integer(*i),
        CellValue::Float(f) => SqliteValue::Real(*f),
        CellValue::Text(s) => SqliteValue::Text(s.clone()),
        CellValue::Bytes(b) => SqliteValue::Blob(b.clone()),
    }
}

fn collect_unique_columns(conn: &SqliteConn, table_name: &str) -> HashSet<String> {
    let mut uniques = HashSet::new();
    let Ok(mut idx_stmt) =
        conn.prepare(&format!("PRAGMA index_list({})", quote_double(table_name)))
    else {
        return uniques;
    };
    let unique_idx_names: Vec<String> = idx_stmt
        .query_map([], |r| {
            let name: String = r.get(1)?;
            let is_unique: i64 = r.get(2)?;
            Ok((name, is_unique != 0))
        })
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter(|(_, u)| *u)
        .map(|(n, _)| n)
        .collect();

    for idx_name in unique_idx_names {
        if let Ok(mut info_stmt) =
            conn.prepare(&format!("PRAGMA index_info({})", quote_double(&idx_name)))
        {
            let cols: Vec<String> = info_stmt
                .query_map([], |r| r.get::<_, String>(2))
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .collect();
            if cols.len() == 1 {
                uniques.insert(cols[0].clone());
            }
        }
    }
    uniques
}

fn register_mysql_functions(
    conn: &SqliteConn,
    db_name: Option<&str>,
    username: &str,
    conn_id: u32,
    found_rows_ref: Arc<Mutex<i64>>,
) {
    let _ = conn.create_scalar_function("NOW", 0, FunctionFlags::SQLITE_UTF8, |_| {
        Ok(format_utc_datetime(current_unix_secs()))
    });
    let _ = conn.create_scalar_function("CURDATE", 0, FunctionFlags::SQLITE_UTF8, |_| {
        Ok(format_utc_date(current_unix_secs()))
    });
    let _ = conn.create_scalar_function("CURTIME", 0, FunctionFlags::SQLITE_UTF8, |_| {
        Ok(format_utc_time(current_unix_secs()))
    });
    let _ = conn.create_scalar_function("UNIX_TIMESTAMP", 0, FunctionFlags::SQLITE_UTF8, |_| {
        Ok(current_unix_secs())
    });
    let _ = conn.create_scalar_function(
        "CONCAT",
        -1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let mut out = String::new();
            for i in 0..ctx.len() {
                match ctx.get_raw(i) {
                    SqliteValueRef::Null => return Ok(SqliteValue::Null),
                    SqliteValueRef::Integer(n) => out.push_str(&n.to_string()),
                    SqliteValueRef::Real(f) => out.push_str(&f.to_string()),
                    SqliteValueRef::Text(b) => out.push_str(&String::from_utf8_lossy(b)),
                    SqliteValueRef::Blob(b) => out.push_str(&String::from_utf8_lossy(b)),
                }
            }
            Ok(SqliteValue::Text(out))
        },
    );
    let _ = conn.create_scalar_function(
        "CONCAT_WS",
        -1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            if ctx.is_empty() {
                return Ok(SqliteValue::Null);
            }
            let sep = match ctx.get_raw(0) {
                SqliteValueRef::Null => return Ok(SqliteValue::Null),
                SqliteValueRef::Text(b) => String::from_utf8_lossy(b).to_string(),
                SqliteValueRef::Integer(n) => n.to_string(),
                SqliteValueRef::Real(f) => f.to_string(),
                SqliteValueRef::Blob(b) => String::from_utf8_lossy(b).to_string(),
            };
            let mut parts = Vec::new();
            for i in 1..ctx.len() {
                match ctx.get_raw(i) {
                    SqliteValueRef::Null => continue,
                    SqliteValueRef::Integer(n) => parts.push(n.to_string()),
                    SqliteValueRef::Real(f) => parts.push(f.to_string()),
                    SqliteValueRef::Text(b) => parts.push(String::from_utf8_lossy(b).to_string()),
                    SqliteValueRef::Blob(b) => parts.push(String::from_utf8_lossy(b).to_string()),
                }
            }
            Ok(SqliteValue::Text(parts.join(&sep)))
        },
    );
    let _ = conn.create_scalar_function(
        "IF",
        3,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let cond = match ctx.get_raw(0) {
                SqliteValueRef::Null => false,
                SqliteValueRef::Integer(n) => n != 0,
                SqliteValueRef::Real(f) => f != 0.0,
                SqliteValueRef::Text(b) => {
                    let s = String::from_utf8_lossy(b);
                    !s.is_empty() && s != "0"
                }
                SqliteValueRef::Blob(b) => !b.is_empty(),
            };
            let idx = if cond { 1 } else { 2 };
            let owned = match ctx.get_raw(idx) {
                SqliteValueRef::Null => SqliteValue::Null,
                SqliteValueRef::Integer(n) => SqliteValue::Integer(n),
                SqliteValueRef::Real(f) => SqliteValue::Real(f),
                SqliteValueRef::Text(b) => {
                    SqliteValue::Text(String::from_utf8_lossy(b).to_string())
                }
                SqliteValueRef::Blob(b) => SqliteValue::Blob(b.to_vec()),
            };
            Ok(owned)
        },
    );
    let _ = conn.create_scalar_function(
        "LEFT",
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let s: String = ctx.get(0)?;
            let n: i64 = ctx.get(1)?;
            let take = n.max(0) as usize;
            Ok(s.chars().take(take).collect::<String>())
        },
    );
    let _ = conn.create_scalar_function(
        "RIGHT",
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let s: String = ctx.get(0)?;
            let n: i64 = ctx.get(1)?;
            let take = n.max(0) as usize;
            let chars: Vec<char> = s.chars().collect();
            let start = chars.len().saturating_sub(take);
            Ok(chars[start..].iter().collect::<String>())
        },
    );

    let db_owned = db_name.map(String::from);
    let _ = conn.create_scalar_function("DATABASE", 0, FunctionFlags::SQLITE_UTF8, move |_| {
        Ok(match &db_owned {
            Some(d) => SqliteValue::Text(d.clone()),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("VERSION", 0, FunctionFlags::SQLITE_UTF8, |_| {
        Ok(DEFAULT_MYSQL_VERSION.to_string())
    });
    let user_str = format!("{username}@localhost");
    let _ = conn.create_scalar_function("USER", 0, FunctionFlags::SQLITE_UTF8, move |_| {
        Ok(user_str.clone())
    });
    let _ = conn.create_scalar_function(
        "CONNECTION_ID",
        0,
        FunctionFlags::SQLITE_UTF8,
        move |_| Ok(conn_id as i64),
    );
    register_extended_mysql_functions(conn, found_rows_ref);
}

fn current_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

fn format_utc_datetime(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let h = rem / 3600;
    let min = (rem % 3600) / 60;
    let s = rem % 60;
    format!("{y:04}-{m:02}-{d:02} {h:02}:{min:02}:{s:02}")
}

fn format_utc_date(secs: i64) -> String {
    let (y, m, d) = civil_from_days(secs.div_euclid(86_400));
    format!("{y:04}-{m:02}-{d:02}")
}

fn format_utc_time(secs: i64) -> String {
    let rem = secs.rem_euclid(86_400);
    let h = rem / 3600;
    let min = (rem % 3600) / 60;
    let s = rem % 60;
    format!("{h:02}:{min:02}:{s:02}")
}

fn quote_double(ident: &str) -> String {
    format!("\"{}\"", ident.replace('"', "\"\""))
}

fn unquote_ident(raw: &str) -> String {
    raw.trim()
        .trim_matches('`')
        .trim_matches('"')
        .trim_matches('\'')
        .to_string()
}

fn split_first_ident(s: &str) -> (&str, &str) {
    let trimmed = s.trim_start();
    if let Some(first) = trimmed.chars().next() {
        if first == '`' || first == '"' {
            if let Some(end_idx) = trimmed[1..].find(first) {
                let split_at = end_idx + 2;
                return (&trimmed[..split_at], &trimmed[split_at..]);
            }
        }
    }
    match trimmed.find(char::is_whitespace) {
        Some(idx) => (&trimmed[..idx], &trimmed[idx..]),
        None => (trimmed, ""),
    }
}

fn strip_leading_comments(sql: &str) -> &str {
    let mut s = sql.trim_start();
    loop {
        if s.starts_with("--") {
            if let Some(nl) = s.find('\n') {
                s = s[nl + 1..].trim_start();
                continue;
            }
            return "";
        }
        if s.starts_with("/*") {
            if let Some(end) = s.find("*/") {
                s = s[end + 2..].trim_start();
                continue;
            }
            return "";
        }
        break;
    }
    s
}

fn extract_from_db(sql: &str) -> Option<String> {
    let tokens: Vec<&str> = sql.split_whitespace().collect();
    for i in 0..tokens.len() {
        if (tokens[i].eq_ignore_ascii_case("FROM") || tokens[i].eq_ignore_ascii_case("IN"))
            && i + 1 < tokens.len()
        {
            return Some(unquote_ident(tokens[i + 1]));
        }
    }
    None
}

fn extract_quoted_eq_value(sql: &str, column_upper: &str) -> Option<String> {
    let upper = sql.to_ascii_uppercase();
    let idx = upper.find(column_upper)?;
    let rest = &sql[idx + column_upper.len()..];
    let eq_idx = rest.find('=')?;
    let after_eq = rest[eq_idx + 1..].trim_start();
    if let Some(stripped) = after_eq.strip_prefix('\'') {
        let end = stripped.find('\'')?;
        return Some(stripped[..end].to_string());
    }
    if let Some(stripped) = after_eq.strip_prefix('"') {
        let end = stripped.find('"')?;
        return Some(stripped[..end].to_string());
    }
    None
}

fn extract_like_pattern(sql: &str) -> Option<String> {
    let like_pos = find_top_level_keyword_first(sql, "LIKE")?;
    let after = sql[like_pos + 4..].trim_start();
    if let Some(stripped) = after.strip_prefix('\'') {
        let mut pat = String::new();
        let mut chars = stripped.chars();
        while let Some(c) = chars.next() {
            if c == '\'' {
                break;
            }
            if c == '\\' {
                if let Some(next) = chars.next() {
                    pat.push('\\');
                    pat.push(next);
                }
            } else {
                pat.push(c);
            }
        }
        return Some(pat);
    }
    if let Some(stripped) = after.strip_prefix('"') {
        if let Some(end) = stripped.find('"') {
            return Some(stripped[..end].to_string());
        }
    }
    None
}

/// Resolves the conflict target column(s) for `INSERT ... ON DUPLICATE KEY UPDATE`:
/// prefers a UNIQUE index whose columns are all present in the INSERT column list (e.g. `wp_options.option_name`),
/// otherwise falls back to the table's PRIMARY KEY column(s).
fn resolve_conflict_columns(conn: &SqliteConn, table_name: &str, insert_sql: &str) -> Vec<String> {
    let insert_cols: HashSet<String> = extract_insert_column_list(insert_sql)
        .into_iter()
        .map(|c| c.to_ascii_lowercase())
        .collect();

    // 1. Check UNIQUE indexes via PRAGMA index_list + PRAGMA index_info
    if let Ok(mut idx_stmt) =
        conn.prepare(&format!("PRAGMA index_list({})", quote_double(table_name)))
    {
        let idx_list: Vec<(String, i64, String)> = idx_stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3).unwrap_or_default(),
                ))
            })
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .collect();

        for (idx_name, is_unique, origin) in idx_list {
            if is_unique == 0 || origin == "pk" {
                continue;
            }
            if let Ok(mut info_stmt) =
                conn.prepare(&format!("PRAGMA index_info({})", quote_double(&idx_name)))
            {
                let cols: Vec<String> = info_stmt
                    .query_map([], |r| r.get::<_, String>(2))
                    .ok()
                    .into_iter()
                    .flatten()
                    .flatten()
                    .collect();
                if !cols.is_empty()
                    && (insert_cols.is_empty()
                        || cols.iter().all(|c| insert_cols.contains(&c.to_ascii_lowercase())))
                {
                    return cols;
                }
            }
        }
    }

    // 2. Fall back to PRIMARY KEY columns
    if let Ok(mut pk_stmt) =
        conn.prepare(&format!("PRAGMA table_info({})", quote_double(table_name)))
    {
        let mut pk_cols: Vec<(i64, String)> = pk_stmt
            .query_map([], |r| Ok((r.get::<_, i64>(5)?, r.get::<_, String>(1)?)))
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .filter(|(pk, _)| *pk > 0)
            .collect();
        pk_cols.sort_by_key(|(pk, _)| *pk);
        return pk_cols.into_iter().map(|(_, name)| name).collect();
    }

    Vec::new()
}

fn extract_insert_column_list(sql: &str) -> Vec<String> {
    let Some(into_pos) = find_top_level_keyword_first(sql, "INTO") else {
        return Vec::new();
    };
    let rest = sql[into_pos + 4..].trim_start();
    let (_, after_tbl) = split_first_ident(rest);
    let after_tbl = after_tbl.trim_start();
    if !after_tbl.starts_with('(') {
        return Vec::new();
    }
    let Some(close) = find_matching_paren(after_tbl, 0) else {
        return Vec::new();
    };
    after_tbl[1..close]
        .split(',')
        .map(unquote_ident)
        .filter(|s| !s.is_empty())
        .collect()
}

fn translate_dml_sql(sql: &str) -> String {
    let mut out = convert_mysql_string_escapes(sql);
    // Strip SELECT locking clauses (`FOR UPDATE SKIP LOCKED`, `LOCK IN SHARE MODE`)
    out = strip_select_locking_clauses(&out);
    // Convert MySQL `INSERT [IGNORE] INTO tbl SET col = val, ...`
    out = rewrite_insert_set(&out);
    // Convert MySQL `INSERT IGNORE INTO` -> `INSERT OR IGNORE INTO`
    let upper = out.to_ascii_uppercase();
    if upper.starts_with("INSERT IGNORE ") {
        out = format!("INSERT OR IGNORE {}", &out[14..]);
    }
    // Rewrite MySQL `UPDATE t1 JOIN t2 ON ... SET ...` -> SQLite `UPDATE ... FROM`
    out = rewrite_update_join(&out);
    // WordPress / WooCommerce / Action Scheduler multi-table & JOIN deletes
    out = rewrite_wordpress_multi_delete(&out);
    // Rewrite MySQL CAST(... AS UNSIGNED/DECIMAL/CHAR/DATETIME) & CONVERT(...)
    out = rewrite_mysql_casts(&out);
    // Rewrite TIMESTAMPDIFF(UNIT, d1, d2) -> MYSQL_TIMESTAMPDIFF('UNIT', d1, d2)
    out = rewrite_timestampdiff(&out);
    // Rewrite SUBSTRING(s FROM pos FOR len) -> SUBSTR(s, pos, len)
    out = rewrite_substring_from(&out);
    // Rewrite DATE_ADD/DATE_SUB and +/- INTERVAL n UNIT
    out = rewrite_date_intervals(&out);
    // Rewrite EXTRACT(YEAR FROM x)
    out = rewrite_extract_expr(&out);
    // Rewrite GROUP_CONCAT(... ORDER BY ... SEPARATOR ...)
    out = rewrite_group_concat(&out);
    // Rewrite JSON arrow operators -> and ->>
    out = rewrite_json_arrows(&out);
    // Rewrite RLIKE -> REGEXP, <=> -> IS, && -> AND, strip BINARY & non-SQLite COLLATE
    out = rewrite_misc_mysql_operators(&out);
    // Convert `LIMIT offset, count` -> `LIMIT count OFFSET offset`
    out = rewrite_mysql_limit_comma(&out);
    // Rewrite `DELETE/UPDATE ... LIMIT n` to `WHERE rowid IN (SELECT rowid ... LIMIT n)`
    out = rewrite_delete_or_update_limit(&out);
    out
}

fn rewrite_mysql_limit_comma(sql: &str) -> String {
    let upper = sql.to_ascii_uppercase();
    let Some(limit_pos) = upper.rfind(" LIMIT ") else {
        return sql.to_string();
    };
    let after = sql[limit_pos + 7..].trim();
    if let Some((a, b)) = after.split_once(',') {
        let offset = a.trim();
        let count = b.trim().trim_end_matches(';').trim();
        if offset.chars().all(|c| c.is_ascii_digit())
            && count.chars().all(|c| c.is_ascii_digit())
            && !offset.is_empty()
            && !count.is_empty()
        {
            return format!("{} LIMIT {} OFFSET {}", &sql[..limit_pos], count, offset);
        }
    }
    sql.to_string()
}

/// Translates MySQL `CREATE TABLE (...) ENGINE=... CHARSET=...` into SQLite-compatible DDL
/// plus separate `CREATE INDEX IF NOT EXISTS` statements for MySQL `KEY` / `INDEX` clauses.
pub fn translate_create_table_with_indexes(sql: &str) -> (String, Vec<String>) {
    let Some(open_paren) = sql.find('(') else {
        return (sql.to_string(), Vec::new());
    };
    let Some(close_paren) = find_matching_paren(sql, open_paren) else {
        return (sql.to_string(), Vec::new());
    };

    let header = sql[..open_paren].trim();
    let table_name = header
        .split_whitespace()
        .last()
        .map(unquote_ident)
        .unwrap_or_default();
    let body = &sql[open_paren + 1..close_paren];
    let parts = split_top_level_commas(body);

    let mut translated_items: Vec<String> = Vec::new();
    let mut secondary_indexes: Vec<String> = Vec::new();
    let mut table_pk_cols: Vec<String> = Vec::new();

    // First pass: check if there's a standalone `PRIMARY KEY (col)` paired with an AUTO_INCREMENT column
    for part in &parts {
        let trimmed = part.trim();
        let upper = trimmed.to_ascii_uppercase();
        if upper.starts_with("PRIMARY KEY") {
            if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                let cleaned_cols = strip_index_prefix_lengths(&trimmed[p1 + 1..p2]);
                let cols: Vec<String> = cleaned_cols
                    .split(',')
                    .map(unquote_ident)
                    .filter(|s| !s.is_empty())
                    .collect();
                if cols.len() == 1 {
                    table_pk_cols = cols;
                }
            }
        }
    }

    let mut promoted_pk_col: Option<String> = None;

    for (idx_i, part) in parts.iter().enumerate() {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let upper = trimmed.to_ascii_uppercase();

        // Convert MySQL non-unique secondary index clauses inside CREATE TABLE into CREATE INDEX statements
        if upper.starts_with("KEY ")
            || upper.starts_with("INDEX ")
            || upper.starts_with("FULLTEXT ")
            || upper.starts_with("SPATIAL ")
        {
            if !table_name.is_empty() && !upper.starts_with("FULLTEXT ") && !upper.starts_with("SPATIAL ") {
                if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                    let prefix = trimmed[..p1].trim();
                    let raw_key = prefix.split_whitespace().nth(1).unwrap_or("");
                    let key_clean = unquote_ident(raw_key);
                    let idx_name = if key_clean.is_empty() {
                        format!("idx_{table_name}_{idx_i}")
                    } else {
                        format!("idx_{table_name}_{key_clean}")
                    };
                    let cols = strip_index_prefix_lengths(&trimmed[p1 + 1..p2]);
                    secondary_indexes.push(format!(
                        "CREATE INDEX IF NOT EXISTS {} ON {} ({cols})",
                        quote_double(&idx_name),
                        quote_double(&table_name)
                    ));
                }
            }
            continue;
        }

        // Convert `UNIQUE KEY idx_name (col(191))` / `UNIQUE INDEX idx_name (col)` -> `UNIQUE (col)`
        if upper.starts_with("UNIQUE KEY") || upper.starts_with("UNIQUE INDEX") {
            if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                let cols = strip_index_prefix_lengths(&trimmed[p1 + 1..p2]);
                translated_items.push(format!("UNIQUE ({cols})"));
            }
            continue;
        }

        if upper.starts_with("PRIMARY KEY") {
            if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                let cols = strip_index_prefix_lengths(&trimmed[p1 + 1..p2]);
                translated_items.push(format!("PRIMARY KEY ({cols})"));
            } else {
                translated_items.push(trimmed.to_string());
            }
            continue;
        }

        if upper.starts_with("CONSTRAINT ")
            || upper.starts_with("FOREIGN KEY")
            || upper.starts_with("UNIQUE")
            || upper.starts_with("CHECK")
        {
            translated_items.push(strip_index_prefix_lengths(trimmed));
            continue;
        }

        let (col_ident_raw, _) = split_first_ident(trimmed);
        let col_ident = unquote_ident(col_ident_raw);
        let is_single_table_pk = table_pk_cols.len() == 1
            && table_pk_cols[0].eq_ignore_ascii_case(&col_ident)
            && upper.contains("AUTO_INCREMENT");

        if is_single_table_pk {
            promoted_pk_col = Some(col_ident);
            let with_pk = format!("{trimmed} PRIMARY KEY");
            translated_items.push(translate_column_def(&with_pk));
        } else {
            translated_items.push(translate_column_def(trimmed));
        }
    }

    if promoted_pk_col.is_some() {
        translated_items.retain(|item| !item.to_ascii_uppercase().starts_with("PRIMARY KEY"));
    }

    let create_sql = format!("{header} (\n  {}\n)", translated_items.join(",\n  "));
    (create_sql, secondary_indexes)
}

#[allow(dead_code)]
pub fn translate_create_table(sql: &str) -> String {
    translate_create_table_with_indexes(sql).0
}

fn translate_column_def(raw: &str) -> String {
    let trimmed = strip_column_comment(raw.trim());
    let upper = trimmed.to_ascii_uppercase();
    let (col_ident, rest) = split_first_ident(&trimmed);
    let col_name = unquote_ident(col_ident);

    if upper.contains("AUTO_INCREMENT") {
        let mut out = format!("{} INTEGER PRIMARY KEY AUTOINCREMENT", quote_double(&col_name));
        if upper.contains("NOT NULL") {
            out.push_str(" NOT NULL");
        }
        return out;
    }

    let mut cleaned_rest = rest.trim().to_string();
    // Replace ENUM(...) and SET(...) with TEXT
    cleaned_rest = replace_enum_with_text(&cleaned_rest);
    cleaned_rest = replace_set_type_with_text(&cleaned_rest);
    // Strip any CHARACTER SET <x> / CHARSET <x> / COLLATE <x>
    cleaned_rest = strip_any_charset_collate(&cleaned_rest);
    // Remove MySQL-only keywords
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "ON UPDATE CURRENT_TIMESTAMP");
    cleaned_rest = remove_ci_word(&cleaned_rest, "UNSIGNED");
    cleaned_rest = remove_ci_word(&cleaned_rest, "ZEROFILL");

    format!("{} {}", quote_double(&col_name), cleaned_rest.trim())
}

fn strip_mysql_column_position(action: &str) -> String {
    let upper = action.to_ascii_uppercase();
    if let Some(pos) = upper.rfind(" AFTER ") {
        return action[..pos].trim().to_string();
    }
    if upper.ends_with(" FIRST") {
        return action[..action.len() - 6].trim().to_string();
    }
    action.to_string()
}

fn strip_column_comment(s: &str) -> String {
    let upper = s.to_ascii_uppercase();
    if let Some(pos) = upper.find(" COMMENT ") {
        let after = &s[pos + 9..].trim_start();
        if let Some(stripped) = after.strip_prefix('\'') {
            if let Some(end) = stripped.find('\'') {
                let tail = &stripped[end + 1..];
                return format!("{} {}", s[..pos].trim_end(), tail.trim_start())
                    .trim()
                    .to_string();
            }
        }
    }
    s.to_string()
}

fn replace_enum_with_text(s: &str) -> String {
    let upper = s.to_ascii_uppercase();
    let Some(pos) = upper.find("ENUM(") else {
        return s.to_string();
    };
    let open = pos + 4;
    let Some(close) = find_matching_paren(s, open) else {
        return s.to_string();
    };
    format!("{}TEXT{}", &s[..pos], &s[close + 1..])
}

fn remove_ci_phrase(s: &str, phrase_upper: &str) -> String {
    let mut current = s.to_string();
    loop {
        let upper = current.to_ascii_uppercase();
        let Some(pos) = upper.find(phrase_upper) else {
            break;
        };
        current = format!(
            "{} {}",
            current[..pos].trim_end(),
            current[pos + phrase_upper.len()..].trim_start()
        )
        .trim()
        .to_string();
    }
    current
}

fn remove_ci_word(s: &str, word_upper: &str) -> String {
    let tokens: Vec<&str> = s
        .split_whitespace()
        .filter(|t| !t.eq_ignore_ascii_case(word_upper))
        .collect();
    tokens.join(" ")
}

fn find_matching_paren(s: &str, open_idx: usize) -> Option<usize> {
    let mut depth = 0i32;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    for (idx, ch) in s[open_idx..].char_indices() {
        if ch == '\'' && !in_double && !in_backtick {
            in_single = !in_single;
            continue;
        }
        if ch == '"' && !in_single && !in_backtick {
            in_double = !in_double;
            continue;
        }
        if ch == '`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            continue;
        }
        if in_single || in_double || in_backtick {
            continue;
        }
        if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            depth -= 1;
            if depth == 0 {
                return Some(open_idx + idx);
            }
        }
    }
    None
}

fn split_top_level_commas(body: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut depth = 0i32;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;

    for ch in body.chars() {
        if ch == '\'' && !in_double && !in_backtick {
            in_single = !in_single;
            current.push(ch);
            continue;
        }
        if ch == '"' && !in_single && !in_backtick {
            in_double = !in_double;
            current.push(ch);
            continue;
        }
        if ch == '`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            current.push(ch);
            continue;
        }
        if !in_single && !in_double && !in_backtick {
            if ch == '(' {
                depth += 1;
            } else if ch == ')' {
                depth = (depth - 1).max(0);
            } else if ch == ',' && depth == 0 {
                parts.push(current.trim().to_string());
                current.clear();
                continue;
            }
        }
        current.push(ch);
    }
    if !current.trim().is_empty() {
        parts.push(current.trim().to_string());
    }
    parts
}

fn map_sqlite_err(err: rusqlite::Error) -> SqlErr {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("no such table") {
        (1146, "42S02", msg)
    } else if lower.contains("unique constraint failed") {
        (1062, "23000", msg)
    } else if lower.contains("not null constraint failed") {
        (1048, "23000", msg)
    } else if lower.contains("already exists") {
        (1050, "42S01", msg)
    } else if lower.contains("no such column") {
        (1054, "42S22", msg)
    } else {
        (1064, "42000", msg)
    }
}

fn split_qualified_table(raw: &str, default_db: Option<&str>) -> (Option<String>, String) {
    if let Some((left, right)) = raw.split_once('.') {
        (
            Some(unquote_ident(left)),
            unquote_ident(right),
        )
    } else {
        (default_db.map(|s| s.to_string()), unquote_ident(raw))
    }
}

fn extract_ddl_table_name(sql: &str) -> Option<String> {
    let tokens: Vec<&str> = sql.split_whitespace().collect();
    let mut i = 0usize;
    while i < tokens.len() {
        let up = tokens[i].to_ascii_uppercase();
        if matches!(up.as_str(), "TABLE" | "VIEW") {
            i += 1;
            if i + 2 < tokens.len()
                && tokens[i].eq_ignore_ascii_case("IF")
                && tokens[i + 1].eq_ignore_ascii_case("NOT")
                && tokens[i + 2].eq_ignore_ascii_case("EXISTS")
            {
                i += 3;
            } else if i + 1 < tokens.len()
                && tokens[i].eq_ignore_ascii_case("IF")
                && tokens[i + 1].eq_ignore_ascii_case("EXISTS")
            {
                i += 2;
            }
            if let Some(raw) = tokens.get(i) {
                let name = raw.split('(').next().unwrap_or(raw);
                let clean = unquote_ident(name);
                if !clean.is_empty() {
                    return Some(clean);
                }
            }
            break;
        }
        i += 1;
    }
    None
}

fn extract_create_index_table_name(sql: &str) -> Option<String> {
    let tokens: Vec<&str> = sql.split_whitespace().collect();
    for i in 0..tokens.len() {
        if tokens[i].eq_ignore_ascii_case("ON") {
            if let Some(raw) = tokens.get(i + 1) {
                let name = raw.split('(').next().unwrap_or(raw);
                let clean = unquote_ident(name);
                if !clean.is_empty() {
                    return Some(clean);
                }
            }
        }
    }
    None
}

fn extract_dml_table_name(sql: &str, keyword: &str) -> Option<String> {
    let tokens: Vec<&str> = sql.split_whitespace().collect();
    for i in 0..tokens.len() {
        if tokens[i].eq_ignore_ascii_case(keyword) {
            if let Some(raw) = tokens.get(i + 1) {
                let trimmed = raw.trim_end_matches(&['(', ',', ';'][..]);
                if !trimmed.starts_with('(') {
                    let clean = unquote_ident(trimmed);
                    if !clean.is_empty() {
                        return Some(clean);
                    }
                }
            }
        }
    }
    None
}

fn extract_update_table_name(sql: &str) -> Option<String> {
    let tokens: Vec<&str> = sql.split_whitespace().collect();
    let mut i = 1usize; // after UPDATE
    while i < tokens.len() {
        let up = tokens[i].to_ascii_uppercase();
        if matches!(up.as_str(), "LOW_PRIORITY" | "IGNORE") {
            i += 1;
            continue;
        }
        let clean = unquote_ident(tokens[i].trim_end_matches(&[',', ';'][..]));
        if !clean.is_empty() {
            return Some(clean);
        }
        break;
    }
    None
}

fn extract_select_table_names(sql: &str) -> Vec<String> {
    let mut tables = Vec::new();
    // Tokenize ignoring quoted strings so string literals containing "FROM" or "JOIN" are skipped
    let mut words = Vec::new();
    let chars: Vec<char> = sql.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == '\'' || c == '"' {
            let q = c;
            i += 1;
            while i < chars.len() {
                if chars[i] == '\\' && i + 1 < chars.len() {
                    i += 2;
                    continue;
                }
                if chars[i] == q {
                    i += 1;
                    break;
                }
                i += 1;
            }
            continue;
        }
        if c == '`' {
            let start = i;
            i += 1;
            while i < chars.len() && chars[i] != '`' {
                i += 1;
            }
            if i < chars.len() {
                i += 1;
            }
            let ident: String = chars[start..i].iter().collect();
            words.push(ident);
            continue;
        }
        if c.is_whitespace() || matches!(c, '(' | ')' | ',' | ';') {
            if matches!(c, '(' | ')') {
                words.push(c.to_string());
            }
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len()
            && !chars[i].is_whitespace()
            && !matches!(chars[i], '(' | ')' | ',' | ';' | '\'' | '"')
        {
            i += 1;
        }
        let w: String = chars[start..i].iter().collect();
        words.push(w);
    }

    // Collect CTE names (`WITH cte_name AS (`) so we don't treat virtual CTEs as real tables
    let mut cte_names: HashSet<String> = HashSet::new();
    for idx in 0..words.len() {
        if words[idx].eq_ignore_ascii_case("AS")
            && words.get(idx + 1).map(String::as_str) == Some("(")
            && idx >= 1
        {
            let candidate = words[idx - 1].trim_matches('`').to_ascii_lowercase();
            if !candidate.is_empty() && candidate != ")" {
                cte_names.insert(candidate);
            }
        }
    }

    for idx in 0..words.len() {
        if words[idx].eq_ignore_ascii_case("FROM") || words[idx].eq_ignore_ascii_case("JOIN") {
            if let Some(next) = words.get(idx + 1) {
                if next == "(" || next.eq_ignore_ascii_case("DUAL") {
                    continue;
                }
                // Skip EXTRACT(YEAR FROM col) / SUBSTRING(x FROM 1)
                if words[idx].eq_ignore_ascii_case("FROM") && idx >= 2 {
                    let prev_prev = words[idx - 2].to_ascii_uppercase();
                    if prev_prev == "(" {
                        continue;
                    }
                }
                let cleaned = next.trim_matches('`').to_string();
                if !cleaned.is_empty()
                    && !cleaned.eq_ignore_ascii_case("INFORMATION_SCHEMA")
                    && !cte_names.contains(&cleaned.to_ascii_lowercase())
                {
                    tables.push(cleaned);
                }
            }
        }
    }
    tables
}
