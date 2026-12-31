use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::functions::FunctionFlags;
use rusqlite::types::{Value as SqliteValue, ValueRef as SqliteValueRef};
use rusqlite::{params_from_iter, Connection as SqliteConn};

use crate::features::mysql_server::models::DEFAULT_MYSQL_VERSION;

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
    conn_id: u32,
    current_db: Option<String>,
    sqlite_conn: Option<SqliteConn>,
    last_insert_id: u64,
}

impl SqlEngine {
    pub fn new(data_dir: PathBuf, username: String, conn_id: u32) -> Self {
        Self {
            data_dir,
            username,
            conn_id,
            current_db: None,
            sqlite_conn: None,
            last_insert_id: 0,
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
        register_mysql_functions(&conn, Some(db_name), &self.username, self.conn_id);
        Ok(conn)
    }

    pub fn select_database(&mut self, raw_name: &str) -> Result<(), SqlErr> {
        let db = sanitize_db_name(raw_name)?;
        if db.eq_ignore_ascii_case("information_schema") {
            self.current_db = Some("information_schema".to_string());
            self.sqlite_conn = None;
            return Ok(());
        }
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

        // 1. Session SET commands
        if upper.starts_with("SET ") {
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
            return self.handle_describe_table(rest, None);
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
        if upper == "START TRANSACTION" || upper == "BEGIN" || upper == "BEGIN WORK" {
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

        // 9. CREATE TABLE translation
        if upper.starts_with("CREATE TABLE") || upper.starts_with("CREATE TEMPORARY TABLE") {
            let translated = translate_create_table(cleaned);
            let conn = self.ensure_conn()?;
            conn.execute_batch(&translated).map_err(map_sqlite_err)?;
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: 0,
            });
        }

        // 10. ALTER TABLE (supports CHANGE COLUMN / MODIFY COLUMN via safe rebuild + ADD/DROP/RENAME)
        if upper.starts_with("ALTER TABLE ") {
            return self.handle_alter_table(cleaned);
        }

        // 11. Standard SQL execution on active database (or in-memory fallback for pure SELECT expressions)
        let is_result_query = upper.starts_with("SELECT")
            || upper.starts_with("WITH")
            || upper.starts_with("EXPLAIN")
            || upper.starts_with("PRAGMA");

        let translated = translate_dml_sql(cleaned);
        let sqlite_params: Vec<SqliteValue> = params.iter().map(cell_to_sqlite_value).collect();

        if is_result_query && self.current_db.is_none() {
            // Allow `SELECT 1 + 1`, `SELECT NOW()`, etc. without selecting a DB
            let mem = SqliteConn::open_in_memory().map_err(map_sqlite_err)?;
            register_mysql_functions(&mem, None, &self.username, self.conn_id);
            return run_select_on_conn(&mem, &translated, &sqlite_params);
        }

        let conn = self.ensure_conn()?;
        if is_result_query {
            run_select_on_conn(conn, &translated, &sqlite_params)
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
        if upper.starts_with("SHOW TABLES") || upper.starts_with("SHOW FULL TABLES") {
            let full = upper.starts_with("SHOW FULL TABLES");
            let target_db = extract_from_db(sql)
                .or_else(|| self.current_db.clone())
                .ok_or_else(|| (1046, "3D000", "No database selected".to_string()))?;

            let db_clean = sanitize_db_name(&target_db)?;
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
            // SHOW [FULL] COLUMNS FROM `tbl` [FROM `db`]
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
            return self.handle_describe_table(tbl, db_override);
        }

        if upper.starts_with("SHOW CREATE TABLE") {
            let tbl_raw = sql[17..].trim();
            let tbl = unquote_ident(tbl_raw);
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
                ("collation_server", "utf8mb4_general_ci"),
                ("max_allowed_packet", "67108864"),
                ("sql_mode", "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION"),
                ("time_zone", "SYSTEM"),
                ("autocommit", "ON"),
            ];
            let rows = vars
                .into_iter()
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
            let db_clean = self
                .current_db
                .clone()
                .ok_or_else(|| (1046, "3D000", "No database selected".to_string()))?;
            let conn = self.open_sqlite_for(&db_clean)?;
            let mut stmt = conn
                .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
                .map_err(map_sqlite_err)?;
            let names: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(map_sqlite_err)?
                .flatten()
                .collect();
            let rows = names
                .into_iter()
                .map(|n| {
                    vec![
                        CellValue::Text(n),
                        CellValue::Text("InnoDB".into()),
                        CellValue::Integer(10),
                        CellValue::Text("Dynamic".into()),
                        CellValue::Integer(0),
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
                ],
                rows,
            });
        }

        if upper.starts_with("SHOW INDEX") || upper.starts_with("SHOW KEYS") {
            return Ok(QueryOutcome::ResultSet {
                columns: vec![
                    ColumnMeta { name: "Table".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Non_unique".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Key_name".into(), col_type: ColumnType::Text },
                    ColumnMeta { name: "Seq_in_index".into(), col_type: ColumnType::Integer },
                    ColumnMeta { name: "Column_name".into(), col_type: ColumnType::Text },
                ],
                rows: Vec::new(),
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

        Ok(QueryOutcome::ResultSet {
            columns: vec![
                ColumnMeta { name: "Field".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Type".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Null".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Key".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Default".into(), col_type: ColumnType::Text },
                ColumnMeta { name: "Extra".into(), col_type: ColumnType::Text },
            ],
            rows,
        })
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
            let mut rows = Vec::new();
            for db in target_dbs {
                if let Ok(conn) = self.open_sqlite_for(&db) {
                    if let Ok(mut stmt) = conn.prepare(
                        "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
                    ) {
                        if let Ok(iter) = stmt.query_map([], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                        }) {
                            for (name, kind) in iter.flatten() {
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
        if upper_expr.starts_with("USER()") || upper_expr.starts_with("CURRENT_USER()") {
            return Some(QueryOutcome::ResultSet {
                columns: vec![ColumnMeta {
                    name: expr_part.to_string(),
                    col_type: ColumnType::Text,
                }],
                rows: vec![vec![CellValue::Text(format!("{}@localhost", self.username))]],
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

    fn handle_alter_table(&mut self, sql: &str) -> Result<QueryOutcome, SqlErr> {
        let rest = sql[12..].trim();
        let (raw_table, action_raw) = split_first_ident(rest);
        let table_name = unquote_ident(raw_table);
        let action = action_raw.trim();
        let action_upper = action.to_ascii_uppercase();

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
            rebuild_sqlite_table_column(conn, &table_name, &old_col, &new_col, col_def_raw)?;
            return Ok(QueryOutcome::Affected {
                rows_affected: 0,
                last_insert_id: 0,
            });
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
                quote_double(&table_name),
                translated_col
            )
        } else {
            sql.replace('`', "\"")
        };

        let conn = self.ensure_conn()?;
        conn.execute_batch(&translated).map_err(map_sqlite_err)?;
        Ok(QueryOutcome::Affected {
            rows_affected: 0,
            last_insert_id: 0,
        })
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

fn translate_dml_sql(sql: &str) -> String {
    let mut out = sql.to_string();
    // Convert MySQL `INSERT IGNORE INTO` -> `INSERT OR IGNORE INTO`
    let upper = out.to_ascii_uppercase();
    if upper.starts_with("INSERT IGNORE ") {
        out = format!("INSERT OR IGNORE {}", &out[14..]);
    }
    // Convert `LIMIT offset, count` -> `LIMIT count OFFSET offset`
    out = rewrite_mysql_limit_comma(&out);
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

/// Translates MySQL `CREATE TABLE (...) ENGINE=... CHARSET=...` into SQLite-compatible DDL.
pub fn translate_create_table(sql: &str) -> String {
    let Some(open_paren) = sql.find('(') else {
        return sql.to_string();
    };
    let Some(close_paren) = find_matching_paren(sql, open_paren) else {
        return sql.to_string();
    };

    let header = sql[..open_paren].trim();
    let body = &sql[open_paren + 1..close_paren];
    let parts = split_top_level_commas(body);

    let mut translated_items: Vec<String> = Vec::new();
    let mut table_pk_cols: Vec<String> = Vec::new();

    // First pass: check if there's a standalone `PRIMARY KEY (col)` paired with an AUTO_INCREMENT column
    for part in &parts {
        let trimmed = part.trim();
        let upper = trimmed.to_ascii_uppercase();
        if upper.starts_with("PRIMARY KEY") {
            if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                let cols: Vec<String> = trimmed[p1 + 1..p2]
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

    for part in &parts {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let upper = trimmed.to_ascii_uppercase();

        // Skip MySQL non-unique secondary index clauses inside CREATE TABLE
        if upper.starts_with("KEY ")
            || upper.starts_with("INDEX ")
            || upper.starts_with("FULLTEXT ")
            || upper.starts_with("SPATIAL ")
        {
            continue;
        }

        // Convert `UNIQUE KEY idx_name (col)` / `UNIQUE INDEX idx_name (col)` -> `UNIQUE (col)`
        if upper.starts_with("UNIQUE KEY") || upper.starts_with("UNIQUE INDEX") {
            if let (Some(p1), Some(p2)) = (trimmed.find('('), trimmed.rfind(')')) {
                translated_items.push(format!("UNIQUE ({})", &trimmed[p1 + 1..p2]));
            }
            continue;
        }

        if upper.starts_with("PRIMARY KEY") {
            // Defer: skip if we promoted a single-column AUTO_INCREMENT PK inline
            translated_items.push(trimmed.to_string());
            continue;
        }

        if upper.starts_with("CONSTRAINT ")
            || upper.starts_with("FOREIGN KEY")
            || upper.starts_with("UNIQUE")
            || upper.starts_with("CHECK")
        {
            translated_items.push(trimmed.to_string());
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

    format!("{header} (\n  {}\n)", translated_items.join(",\n  "))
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
    // Replace ENUM(...) with TEXT
    cleaned_rest = replace_enum_with_text(&cleaned_rest);
    // Remove MySQL-only keywords
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "ON UPDATE CURRENT_TIMESTAMP");
    cleaned_rest = remove_ci_word(&cleaned_rest, "UNSIGNED");
    cleaned_rest = remove_ci_word(&cleaned_rest, "ZEROFILL");
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "CHARACTER SET UTF8MB4");
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "CHARACTER SET UTF8");
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "COLLATE UTF8MB4_GENERAL_CI");
    cleaned_rest = remove_ci_phrase(&cleaned_rest, "COLLATE UTF8MB4_UNICODE_CI");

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
