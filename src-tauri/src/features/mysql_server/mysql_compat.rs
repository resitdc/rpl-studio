use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::functions::FunctionFlags;
use rusqlite::types::{Value as SqliteValue, ValueRef as SqliteValueRef};
use rusqlite::Connection as SqliteConn;
use sha2::{Digest, Sha256, Sha384, Sha512};

use crate::features::mysql_server::protocol::sha1_digest;

/// Case-insensitive SQL LIKE matcher supporting `%`, `_`, and backslash escapes (`\%`, `\_`).
pub fn sql_like_match(text: &str, pattern: &str) -> bool {
    let t: Vec<char> = text.to_lowercase().chars().collect();
    let mut pat_tokens: Vec<LikeToken> = Vec::new();
    let pat_lower = pattern.to_lowercase();
    let mut chars = pat_lower.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\\' {
            if let Some(next) = chars.next() {
                pat_tokens.push(LikeToken::Literal(next));
            } else {
                pat_tokens.push(LikeToken::Literal('\\'));
            }
        } else if ch == '%' {
            pat_tokens.push(LikeToken::AnySeq);
        } else if ch == '_' {
            pat_tokens.push(LikeToken::AnyOne);
        } else {
            pat_tokens.push(LikeToken::Literal(ch));
        }
    }
    like_match_dp(&t, &pat_tokens)
}

#[derive(Clone, Copy)]
enum LikeToken {
    Literal(char),
    AnyOne,
    AnySeq,
}

fn like_match_dp(t: &[char], p: &[LikeToken]) -> bool {
    let (n, m) = (t.len(), p.len());
    let mut dp = vec![vec![false; m + 1]; n + 1];
    dp[0][0] = true;
    for j in 1..=m {
        if matches!(p[j - 1], LikeToken::AnySeq) {
            dp[0][j] = dp[0][j - 1];
        }
    }
    for i in 1..=n {
        for j in 1..=m {
            dp[i][j] = match p[j - 1] {
                LikeToken::AnySeq => dp[i][j - 1] || dp[i - 1][j],
                LikeToken::AnyOne => dp[i - 1][j - 1],
                LikeToken::Literal(c) => t[i - 1] == c && dp[i - 1][j - 1],
            };
        }
    }
    dp[n][m]
}

/// Converts MySQL backslash escapes inside single-quoted string literals (`\'`, `\\`, `\"`, `\n`, `\r`, `\t`, `\0`)
/// into SQLite-compatible string literals (`''` for single quotes, literal chars for escapes).
/// Preserves LIKE wildcard escapes (`\%`, `\_`) as-is so LIKE patterns still match literally if needed.
pub fn convert_mysql_string_escapes(sql: &str) -> String {
    let mut out = String::with_capacity(sql.len());
    let mut chars = sql.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;

    while let Some(ch) = chars.next() {
        if in_single {
            if ch == '\\' {
                match chars.next() {
                    Some('\'') => out.push_str("''"),
                    Some('\\') => out.push('\\'),
                    Some('"') => out.push('"'),
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some('0') => out.push('\0'),
                    Some('b') => out.push('\x08'),
                    Some('%') => out.push_str("\\%"),
                    Some('_') => out.push_str("\\_"),
                    Some(other) => out.push(other),
                    None => out.push('\\'),
                }
            } else if ch == '\'' {
                if chars.peek() == Some(&'\'') {
                    // Standard SQL escaped quote `''`
                    out.push_str("''");
                    chars.next();
                } else {
                    in_single = false;
                    out.push('\'');
                }
            } else {
                out.push(ch);
            }
            continue;
        }

        if in_double {
            if ch == '\\' {
                if let Some(next) = chars.next() {
                    match next {
                        '"' => out.push_str("\"\""),
                        '\\' => out.push('\\'),
                        'n' => out.push('\n'),
                        'r' => out.push('\r'),
                        't' => out.push('\t'),
                        other => out.push(other),
                    }
                }
            } else if ch == '"' {
                in_double = false;
                out.push('"');
            } else {
                out.push(ch);
            }
            continue;
        }

        if in_backtick {
            if ch == '`' {
                in_backtick = false;
            }
            out.push(ch);
            continue;
        }

        match ch {
            '\'' => {
                in_single = true;
                out.push(ch);
            }
            '"' => {
                in_double = true;
                out.push(ch);
            }
            '`' => {
                in_backtick = true;
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

/// Strips MySQL prefix lengths in index column lists, e.g. `` `slug`(191), `name`(64) ASC `` -> `` `slug`, `name` ASC ``.
pub fn strip_index_prefix_lengths(cols_csv: &str) -> String {
    let mut out = String::with_capacity(cols_csv.len());
    let chars: Vec<char> = cols_csv.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '(' {
            // Check if contents are digits (prefix length like `(191)`)
            let mut j = i + 1;
            while j < chars.len() && (chars[j].is_ascii_digit() || chars[j].is_whitespace()) {
                j += 1;
            }
            if j < chars.len() && chars[j] == ')' && j > i + 1 {
                i = j + 1;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Removes any `CHARACTER SET <name>`, `CHARSET [=] <name>`, `COLLATE [=] <name>` clauses.
pub fn strip_any_charset_collate(s: &str) -> String {
    let tokens = tokenize_preserving_quoted(s);
    let mut out: Vec<String> = Vec::with_capacity(tokens.len());
    let mut i = 0usize;
    while i < tokens.len() {
        let up = tokens[i].to_ascii_uppercase();
        if up == "CHARACTER"
            && i + 1 < tokens.len()
            && tokens[i + 1].eq_ignore_ascii_case("SET")
        {
            i += 2;
            if i < tokens.len() && tokens[i] == "=" {
                i += 1;
            }
            if i < tokens.len() {
                i += 1; // skip charset name
            }
            continue;
        }
        if up == "CHARSET" || up == "COLLATE" {
            i += 1;
            if i < tokens.len() && tokens[i] == "=" {
                i += 1;
            }
            if i < tokens.len() {
                i += 1; // skip charset/collation name
            }
            continue;
        }
        out.push(tokens[i].clone());
        i += 1;
    }
    out.join(" ")
}

fn tokenize_preserving_quoted(s: &str) -> Vec<String> {
    let mut res = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut paren_depth = 0i32;

    for ch in s.chars() {
        if ch == '\'' && !in_double && !in_backtick {
            in_single = !in_single;
            cur.push(ch);
            continue;
        }
        if ch == '"' && !in_single && !in_backtick {
            in_double = !in_double;
            cur.push(ch);
            continue;
        }
        if ch == '`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            cur.push(ch);
            continue;
        }
        if !in_single && !in_double && !in_backtick {
            if ch == '(' {
                paren_depth += 1;
            } else if ch == ')' {
                paren_depth = (paren_depth - 1).max(0);
            }
            if ch.is_whitespace() && paren_depth == 0 {
                if !cur.is_empty() {
                    res.push(std::mem::take(&mut cur));
                }
                continue;
            }
        }
        cur.push(ch);
    }
    if !cur.is_empty() {
        res.push(cur);
    }
    res
}

/// Replaces `SET('a','b',...)` column types with `TEXT`.
pub fn replace_set_type_with_text(s: &str) -> String {
    let upper = s.to_ascii_uppercase();
    let mut search_from = 0usize;
    while let Some(rel) = upper[search_from..].find("SET(") {
        let pos = search_from + rel;
        let prev_ok = pos == 0
            || !upper.as_bytes()[pos - 1].is_ascii_alphanumeric()
                && upper.as_bytes()[pos - 1] != b'_';
        if prev_ok {
            let open = pos + 3;
            if let Some(close) = find_matching_paren_local(s, open) {
                return format!("{}TEXT{}", &s[..pos], &s[close + 1..]);
            }
        }
        search_from = pos + 4;
    }
    s.to_string()
}

/// Strips MySQL SELECT optimizer hints like `SQL_CALC_FOUND_ROWS`, `SQL_NO_CACHE`, `STRAIGHT_JOIN`, etc.
/// Returns `(cleaned_sql, had_sql_calc_found_rows)`.
pub fn strip_select_hints(sql: &str) -> (String, bool) {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    if !upper.starts_with("SELECT ") && !upper.starts_with("SELECT\n") && !upper.starts_with("SELECT\t") {
        return (sql.to_string(), false);
    }

    let mut had_calc = false;
    let mut rest = trimmed[6..].trim_start();
    loop {
        let rest_up = rest.to_ascii_uppercase();
        let mut matched = false;
        for hint in [
            "SQL_CALC_FOUND_ROWS",
            "SQL_NO_CACHE",
            "SQL_CACHE",
            "STRAIGHT_JOIN",
            "HIGH_PRIORITY",
            "SQL_SMALL_RESULT",
            "SQL_BIG_RESULT",
            "SQL_BUFFER_RESULT",
        ] {
            if let Some(after) = rest_up.strip_prefix(hint) {
                if after.is_empty() || after.starts_with(char::is_whitespace) {
                    if hint == "SQL_CALC_FOUND_ROWS" {
                        had_calc = true;
                    }
                    rest = rest[hint.len()..].trim_start();
                    matched = true;
                    break;
                }
            }
        }
        if !matched {
            break;
        }
    }

    (format!("SELECT {rest}"), had_calc)
}

/// Builds a `SELECT COUNT(*) FROM (...)` query that counts all rows before the outermost `LIMIT` clause.
pub fn build_count_sql_for_found_rows(select_sql: &str) -> String {
    let stripped = strip_outer_limit(select_sql);
    format!("SELECT COUNT(*) FROM ({stripped}) AS _rpl_found_rows")
}

fn strip_outer_limit(sql: &str) -> &str {
    if let Some(pos) = find_top_level_keyword_last(sql, "LIMIT") {
        sql[..pos].trim_end()
    } else {
        sql.trim_end()
    }
}

/// Finds the last top-level occurrence (outside quotes & parentheses) of an uppercase SQL keyword.
pub fn find_top_level_keyword_last(sql: &str, keyword_upper: &str) -> Option<usize> {
    let positions = find_all_top_level_keyword(sql, keyword_upper);
    positions.last().copied()
}

pub fn find_top_level_keyword_first(sql: &str, keyword_upper: &str) -> Option<usize> {
    let positions = find_all_top_level_keyword(sql, keyword_upper);
    positions.first().copied()
}

fn find_all_top_level_keyword(sql: &str, keyword_upper: &str) -> Vec<usize> {
    let mut results = Vec::new();
    let bytes = sql.as_bytes();
    let kw_len = keyword_upper.len();
    if bytes.len() < kw_len {
        return results;
    }

    let mut depth = 0i32;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut i = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\'' && !in_double && !in_backtick {
            in_single = !in_single;
            i += 1;
            continue;
        }
        if b == b'"' && !in_single && !in_backtick {
            in_double = !in_double;
            i += 1;
            continue;
        }
        if b == b'`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            i += 1;
            continue;
        }
        if !in_single && !in_double && !in_backtick {
            if b == b'(' {
                depth += 1;
            } else if b == b')' {
                depth = (depth - 1).max(0);
            } else if depth == 0 && i + kw_len <= bytes.len() {
                let prev_ok = i == 0 || (!bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'_');
                let next_ok = i + kw_len == bytes.len()
                    || (!bytes[i + kw_len].is_ascii_alphanumeric() && bytes[i + kw_len] != b'_');
                if prev_ok
                    && next_ok
                    && sql[i..i + kw_len].eq_ignore_ascii_case(keyword_upper)
                {
                    results.push(i);
                    i += kw_len;
                    continue;
                }
            }
        }
        i += 1;
    }
    results
}

/// Rewrites `INSERT [IGNORE] INTO tbl SET col1 = val1, col2 = val2` -> `INSERT [OR IGNORE] INTO tbl (col1, col2) VALUES (val1, val2)`.
pub fn rewrite_insert_set(sql: &str) -> String {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    if !upper.starts_with("INSERT ") {
        return sql.to_string();
    }
    // Must not already have VALUES or SELECT at top level
    if find_top_level_keyword_first(trimmed, "VALUES").is_some()
        || find_top_level_keyword_first(trimmed, "SELECT").is_some()
    {
        return sql.to_string();
    }
    let Some(set_pos) = find_top_level_keyword_first(trimmed, "SET") else {
        return sql.to_string();
    };

    let head = trimmed[..set_pos].trim();
    let after_set = trimmed[set_pos + 3..].trim();

    // Split optional ON DUPLICATE KEY UPDATE tail
    let (assignments_part, tail_part) =
        if let Some(odku) = find_top_level_phrase_first(after_set, "ON DUPLICATE KEY UPDATE") {
            (after_set[..odku].trim(), Some(after_set[odku..].trim()))
        } else {
            (after_set, None)
        };

    let items = split_top_level_commas_local(assignments_part);
    if items.is_empty() {
        return sql.to_string();
    }

    let mut cols = Vec::with_capacity(items.len());
    let mut vals = Vec::with_capacity(items.len());
    for item in items {
        let Some(eq_idx) = find_top_level_char(&item, '=') else {
            return sql.to_string();
        };
        cols.push(item[..eq_idx].trim().to_string());
        vals.push(item[eq_idx + 1..].trim().to_string());
    }

    let mut rebuilt = format!("{head} ({}) VALUES ({})", cols.join(", "), vals.join(", "));
    if let Some(tail) = tail_part {
        rebuilt.push(' ');
        rebuilt.push_str(tail);
    }
    rebuilt
}

/// Strips trailing MySQL SELECT locking clauses (`FOR UPDATE [SKIP LOCKED|NOWAIT]`, `FOR SHARE`, `LOCK IN SHARE MODE`).
pub fn strip_select_locking_clauses(sql: &str) -> String {
    let mut current = sql.trim_end().to_string();
    loop {
        let upper = current.to_ascii_uppercase();
        let mut stripped = false;
        for suffix in [
            " FOR UPDATE SKIP LOCKED",
            " FOR UPDATE NOWAIT",
            " FOR UPDATE",
            " FOR SHARE SKIP LOCKED",
            " FOR SHARE NOWAIT",
            " FOR SHARE",
            " LOCK IN SHARE MODE",
        ] {
            if upper.ends_with(suffix) {
                current.truncate(current.len() - suffix.len());
                current = current.trim_end().to_string();
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }
    current
}

/// Rewrites MySQL `CAST(expr AS <mysql_type>)` and `CONVERT(expr USING ...)` / `CONVERT(expr, <type>)`
/// to SQLite-compatible `CAST(expr AS INTEGER|REAL|TEXT|BLOB)`.
pub fn rewrite_mysql_casts(sql: &str) -> String {
    let mut cur = rewrite_cast_types(sql);
    cur = rewrite_convert_fn(&cur);
    cur
}

fn map_mysql_cast_type(raw_type: &str) -> &'static str {
    let up = raw_type.trim().to_ascii_uppercase();
    if up.starts_with("UNSIGNED") || up.starts_with("SIGNED") || up.starts_with("INT") {
        "INTEGER"
    } else if up.starts_with("DECIMAL")
        || up.starts_with("NUMERIC")
        || up.starts_with("DOUBLE")
        || up.starts_with("FLOAT")
        || up.starts_with("REAL")
    {
        "REAL"
    } else if up.starts_with("BINARY") || up.starts_with("BLOB") {
        "BLOB"
    } else {
        "TEXT"
    }
}

fn rewrite_cast_types(sql: &str) -> String {
    let mut current = sql.to_string();
    let mut search_from = 0usize;
    while let Some(rel) = current[search_from..].to_ascii_uppercase().find("CAST(") {
        let pos = search_from + rel;
        let prev_ok = pos == 0
            || (!current.as_bytes()[pos - 1].is_ascii_alphanumeric()
                && current.as_bytes()[pos - 1] != b'_');
        if !prev_ok {
            search_from = pos + 5;
            continue;
        }
        let open = pos + 4;
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = &current[open + 1..close];
        if let Some(as_pos) = find_top_level_keyword_last(inner, "AS") {
            let expr = inner[..as_pos].trim();
            let raw_ty = inner[as_pos + 2..].trim();
            let mapped = map_mysql_cast_type(raw_ty);
            let repl = format!("CAST({expr} AS {mapped})");
            current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
            search_from = pos + repl.len();
        } else {
            search_from = close + 1;
        }
    }
    current
}

fn rewrite_convert_fn(sql: &str) -> String {
    let mut current = sql.to_string();
    let mut search_from = 0usize;
    while let Some(rel) = current[search_from..].to_ascii_uppercase().find("CONVERT(") {
        let pos = search_from + rel;
        let prev_ok = pos == 0
            || (!current.as_bytes()[pos - 1].is_ascii_alphanumeric()
                && current.as_bytes()[pos - 1] != b'_');
        if !prev_ok {
            search_from = pos + 8;
            continue;
        }
        let open = pos + 7;
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = &current[open + 1..close];
        if let Some(using_pos) = find_top_level_keyword_first(inner, "USING") {
            let expr = inner[..using_pos].trim();
            let repl = format!("CAST({expr} AS TEXT)");
            current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
            search_from = pos + repl.len();
            continue;
        }
        let args = split_top_level_commas_local(inner);
        if args.len() == 2 {
            let mapped = map_mysql_cast_type(&args[1]);
            let repl = format!("CAST({} AS {mapped})", args[0].trim());
            current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
            search_from = pos + repl.len();
            continue;
        }
        search_from = close + 1;
    }
    current
}

/// Rewrites `TIMESTAMPDIFF(UNIT, d1, d2)` -> `MYSQL_TIMESTAMPDIFF('UNIT', d1, d2)` so unquoted unit keywords work.
pub fn rewrite_timestampdiff(sql: &str) -> String {
    let mut current = sql.to_string();
    let mut search_from = 0usize;
    while let Some(rel) = current[search_from..]
        .to_ascii_uppercase()
        .find("TIMESTAMPDIFF(")
    {
        let pos = search_from + rel;
        let open = pos + "TIMESTAMPDIFF".len();
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = &current[open + 1..close];
        let args = split_top_level_commas_local(inner);
        if args.len() == 3 {
            let unit = args[0].trim().trim_matches('\'').trim_matches('"');
            let repl = format!(
                "MYSQL_TIMESTAMPDIFF('{}', {}, {})",
                unit.to_ascii_uppercase(),
                args[1].trim(),
                args[2].trim()
            );
            current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
            search_from = pos + repl.len();
        } else {
            search_from = close + 1;
        }
    }
    current
}

/// Rewrites MySQL `UPDATE t1 [AS] a1 [INNER|LEFT] JOIN t2 [AS] a2 ON cond1 [JOIN ...] SET a1.c = ... [WHERE w]`
/// into SQLite 3.33+ `UPDATE t1 [AS a1] SET c = ... FROM t2 [AS] a2 [JOIN ...] WHERE (cond1) [AND (w)]`.
pub fn rewrite_update_join(sql: &str) -> String {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    if !upper.starts_with("UPDATE ") {
        return sql.to_string();
    }
    let Some(set_pos) = find_top_level_keyword_first(trimmed, "SET") else {
        return sql.to_string();
    };
    let head = trimmed[7..set_pos].trim();
    if find_top_level_keyword_first(head, "JOIN").is_none() {
        return sql.to_string();
    }

    // Locate the first join modifier (`INNER JOIN`, `LEFT OUTER JOIN`, `LEFT JOIN`, `CROSS JOIN`, `JOIN`)
    let first_join_pos = find_first_join_clause_start(head);
    let Some(join_start) = first_join_pos else {
        return sql.to_string();
    };

    let target_spec = head[..join_start].trim(); // e.g. `wp_wc_product_meta_lookup lookup` or `wp_wc_product_meta_lookup AS lookup`
    let target_tokens: Vec<&str> = target_spec.split_whitespace().collect();
    let Some(&target_table) = target_tokens.first() else {
        return sql.to_string();
    };
    let target_alias = if target_tokens.len() >= 2 {
        Some(*target_tokens.last().unwrap())
    } else {
        None
    };
    // SQLite `UPDATE` requires explicit `AS` before the target table alias
    let sqlite_target_spec = match target_alias {
        Some(alias) => format!("{target_table} AS {alias}"),
        None => target_table.to_string(),
    };

    // Strip the leading join keyword(s) so `after_first_join_kw` starts with the joined table
    let after_join = &head[join_start..];
    let Some(join_kw_pos) = find_top_level_keyword_first(after_join, "JOIN") else {
        return sql.to_string();
    };
    let joined_rest = after_join[join_kw_pos + 4..].trim();

    // Find the first `ON` condition belonging to the first joined table
    let Some(on_pos) = find_top_level_keyword_first(joined_rest, "ON") else {
        return sql.to_string();
    };
    let first_joined_table = joined_rest[..on_pos].trim();
    let after_on = joined_rest[on_pos + 2..].trim();

    // If there are additional JOINs after the first ON condition, split them out cleanly
    let (first_on_cond, extra_joins) = if let Some(next_j) = find_first_join_clause_start(after_on) {
        (after_on[..next_j].trim(), Some(after_on[next_j..].trim()))
    } else {
        (after_on, None)
    };

    // Split SET clause and optional WHERE clause
    let after_set = trimmed[set_pos + 3..].trim();
    let (set_clause, where_clause) =
        if let Some(wp) = find_top_level_keyword_first(after_set, "WHERE") {
            (after_set[..wp].trim(), Some(after_set[wp + 5..].trim()))
        } else {
            (after_set, None)
        };

    // Strip target table/alias qualifier from LHS of each SET assignment (SQLite requires unqualified LHS)
    let stripped_set = strip_set_lhs_qualifier(set_clause, target_table, target_alias);

    let from_part = match extra_joins {
        Some(ej) => format!("{first_joined_table} {ej}"),
        None => first_joined_table.to_string(),
    };

    let combined_where = match where_clause {
        Some(w) if !w.is_empty() => format!("({first_on_cond}) AND ({w})"),
        _ => first_on_cond.to_string(),
    };

    format!("UPDATE {sqlite_target_spec} SET {stripped_set} FROM {from_part} WHERE {combined_where}")
}

fn find_first_join_clause_start(s: &str) -> Option<usize> {
    let join_pos = find_top_level_keyword_first(s, "JOIN")?;
    let before = s[..join_pos].trim_end();
    let up = before.to_ascii_uppercase();
    for prefix in ["LEFT OUTER", "RIGHT OUTER", "INNER", "LEFT", "RIGHT", "CROSS"] {
        if let Some(stripped) = up.strip_suffix(prefix) {
            if stripped.is_empty() || stripped.ends_with(char::is_whitespace) {
                return Some(before.len() - prefix.len());
            }
        }
    }
    Some(join_pos)
}

fn strip_set_lhs_qualifier(set_clause: &str, table: &str, alias: Option<&str>) -> String {
    let items = split_top_level_commas_local(set_clause);
    let tbl_clean = table.trim_matches('`').trim_matches('"');
    let alias_clean = alias.map(|a| a.trim_matches('`').trim_matches('"'));

    items
        .into_iter()
        .map(|item| {
            let Some(eq_idx) = find_top_level_char(&item, '=') else {
                return item;
            };
            let lhs = item[..eq_idx].trim();
            let rhs = item[eq_idx + 1..].trim();
            let new_lhs = if let Some((qual, col)) = lhs.split_once('.') {
                let q = qual.trim().trim_matches('`').trim_matches('"');
                if q.eq_ignore_ascii_case(tbl_clean)
                    || alias_clean.is_some_and(|a| q.eq_ignore_ascii_case(a))
                {
                    col.trim().to_string()
                } else {
                    lhs.to_string()
                }
            } else {
                lhs.to_string()
            };
            format!("{new_lhs} = {rhs}")
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Rewrites `SUBSTRING(expr FROM pos [FOR len])` -> `SUBSTR(expr, pos[, len])`.
pub fn rewrite_substring_from(sql: &str) -> String {
    let mut current = sql.to_string();
    let mut search_from = 0usize;
    while let Some(rel) = current[search_from..].to_ascii_uppercase().find("SUBSTRING(") {
        let pos = search_from + rel;
        let open = pos + "SUBSTRING".len();
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = &current[open + 1..close];
        if let Some(from_pos) = find_top_level_keyword_first(inner, "FROM") {
            let expr = inner[..from_pos].trim();
            let rest = inner[from_pos + 4..].trim();
            let repl = if let Some(for_pos) = find_top_level_keyword_first(rest, "FOR") {
                format!(
                    "SUBSTR({expr}, {}, {})",
                    rest[..for_pos].trim(),
                    rest[for_pos + 3..].trim()
                )
            } else {
                format!("SUBSTR({expr}, {rest})")
            };
            current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
            search_from = pos + repl.len();
        } else {
            search_from = close + 1;
        }
    }
    current
}

/// Splits top-level comma-separated clauses (e.g. multi-action `ALTER TABLE tbl ADD ..., ADD ...`).
pub fn split_top_level_commas_pub(s: &str) -> Vec<String> {
    split_top_level_commas_local(s)
}

/// Rewrites `INSERT [OR IGNORE] INTO tbl ... ON DUPLICATE KEY UPDATE ...` into SQLite `ON CONFLICT(cols) DO UPDATE SET ...`.
pub fn rewrite_on_duplicate_key_update(sql: &str, conflict_cols: &[String]) -> String {
    let Some(odku_pos) = find_top_level_phrase_first(sql, "ON DUPLICATE KEY UPDATE") else {
        return sql.to_string();
    };

    let mut insert_part = sql[..odku_pos].trim_end().to_string();
    let update_part = sql[odku_pos + "ON DUPLICATE KEY UPDATE".len()..].trim();

    // SQLite requires a `WHERE` clause before `ON CONFLICT` when using `INSERT ... SELECT`
    if find_top_level_keyword_first(&insert_part, "SELECT").is_some()
        && find_top_level_keyword_first(&insert_part, "VALUES").is_none()
        && find_top_level_keyword_last(&insert_part, "WHERE").is_none()
    {
        insert_part.push_str(" WHERE 1=1");
    }

    // Rewrite `VALUES(col)` / `VALUES(`col`)` inside update clause to `excluded."col"`
    let rewritten_update = rewrite_values_fn_to_excluded(update_part);

    if conflict_cols.is_empty() {
        format!("{insert_part} ON CONFLICT DO UPDATE SET {rewritten_update}")
    } else {
        let target = conflict_cols
            .iter()
            .map(|c| format!("\"{}\"", c.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(", ");
        format!("{insert_part} ON CONFLICT({target}) DO UPDATE SET {rewritten_update}")
    }
}

fn rewrite_values_fn_to_excluded(update_clause: &str) -> String {
    let mut out = String::with_capacity(update_clause.len() + 16);
    let mut i = 0usize;
    let bytes = update_clause.as_bytes();
    let mut in_single = false;
    let mut in_double = false;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\'' && !in_double {
            in_single = !in_single;
            out.push('\'');
            i += 1;
            continue;
        }
        if b == b'"' && !in_single {
            in_double = !in_double;
            out.push('"');
            i += 1;
            continue;
        }
        if !in_single && !in_double && i + 6 <= bytes.len() {
            let prev_ok = i == 0 || (!bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'_');
            if prev_ok && update_clause[i..i + 6].eq_ignore_ascii_case("VALUES") {
                let mut j = i + 6;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'(' {
                    if let Some(close) = find_matching_paren_local(update_clause, j) {
                        let col_raw = update_clause[j + 1..close].trim();
                        let col_clean = col_raw.trim_matches('`').trim_matches('"');
                        out.push_str(&format!("excluded.\"{}\"", col_clean.replace('"', "\"\"")));
                        i = close + 1;
                        continue;
                    }
                }
            }
        }
        // Safe char advance for UTF-8
        let ch = update_clause[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Extracts the target table name from `INSERT [OR IGNORE | IGNORE] INTO tbl ...`.
pub fn extract_insert_table_name(sql: &str) -> Option<String> {
    let into_pos = find_top_level_keyword_first(sql, "INTO")?;
    let rest = sql[into_pos + 4..].trim_start();
    let ident: String = rest
        .chars()
        .take_while(|c| !c.is_whitespace() && *c != '(')
        .collect();
    let cleaned = ident
        .split('.')
        .next_back()
        .unwrap_or(&ident)
        .trim_matches('`')
        .trim_matches('"')
        .to_string();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

/// Rewrites single-table `DELETE FROM tbl [WHERE ...] [ORDER BY ...] LIMIT n` and `UPDATE tbl SET ... LIMIT n`
/// to SQLite-compatible `rowid IN (SELECT rowid FROM tbl ... LIMIT n)`.
pub fn rewrite_delete_or_update_limit(sql: &str) -> String {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    let Some(limit_pos) = find_top_level_keyword_last(trimmed, "LIMIT") else {
        return sql.to_string();
    };

    if upper.starts_with("DELETE FROM ") {
        let after_from = trimmed[12..].trim_start();
        let (tbl_raw, rest) = split_first_ident_local(after_from);
        if tbl_raw.is_empty() || rest.contains(',') || rest.to_ascii_uppercase().contains(" JOIN ") {
            return sql.to_string();
        }
        let sub_tail = trimmed[12 + (after_from.len() - rest.len())..].trim();
        return format!(
            "DELETE FROM {tbl_raw} WHERE rowid IN (SELECT rowid FROM {tbl_raw} {sub_tail})"
        );
    }

    if upper.starts_with("UPDATE ") {
        let after_upd = trimmed[7..].trim_start();
        let (tbl_raw, rest) = split_first_ident_local(after_upd);
        if tbl_raw.is_empty() || rest.to_ascii_uppercase().contains(" JOIN ") {
            return sql.to_string();
        }
        let before_limit = trimmed[..limit_pos].trim_end();
        let order_pos = find_top_level_keyword_last(before_limit, "ORDER");
        let where_pos = find_top_level_keyword_first(before_limit, "WHERE");
        let set_end = where_pos.or(order_pos).unwrap_or(before_limit.len());
        let set_head = trimmed[..set_end].trim_end();
        let filter_and_limit = trimmed[set_end..].trim();
        return format!(
            "{set_head} WHERE rowid IN (SELECT rowid FROM {tbl_raw} {filter_and_limit})"
        );
    }

    sql.to_string()
}

/// Handles WordPress transient cleanup multi-alias deletes:
/// `DELETE a, b FROM wp_options a, wp_options b WHERE ...` -> translates to safe single-table `DELETE FROM wp_options WHERE ...`
/// and `DELETE alias FROM tbl [AS] alias WHERE ...` -> `DELETE FROM tbl WHERE ...`.
pub fn rewrite_wordpress_multi_delete(sql: &str) -> String {
    let trimmed = sql.trim();
    let upper = trimmed.to_ascii_uppercase();
    if !upper.starts_with("DELETE ") || upper.starts_with("DELETE FROM ") {
        return sql.to_string();
    }
    let Some(from_pos) = find_top_level_keyword_first(trimmed, "FROM") else {
        return sql.to_string();
    };
    let where_pos = find_top_level_keyword_first(trimmed, "WHERE");
    let from_clause = match where_pos {
        Some(wp) => trimmed[from_pos + 4..wp].trim(),
        None => trimmed[from_pos + 4..].trim(),
    };
    let where_clause = where_pos.map(|wp| trimmed[wp + 5..].trim());

    // Pattern 1: WordPress `DELETE a, b FROM wp_options a, wp_options b WHERE a.option_name LIKE '_transient_%' ...`
    let from_tables = split_top_level_commas_local(from_clause);
    if from_tables.len() == 2 {
        let p1: Vec<&str> = from_tables[0].split_whitespace().collect();
        let p2: Vec<&str> = from_tables[1].split_whitespace().collect();
        if p1.len() >= 2 && p2.len() >= 2 && p1[0].eq_ignore_ascii_case(p2[0]) {
            let tbl = p1[0];
            let a1 = p1.last().copied().unwrap_or("a");
            let a2 = p2.last().copied().unwrap_or("b");
            if let Some(wc) = where_clause {
                return format!(
                    "DELETE FROM {tbl} WHERE rowid IN (SELECT {a1}.rowid FROM {from_clause} WHERE {wc}) OR rowid IN (SELECT {a2}.rowid FROM {from_clause} WHERE {wc})"
                );
            }
        }
    }

    // Pattern 1b: WooCommerce / Action Scheduler JOIN delete:
    // `DELETE logs FROM wp_actionscheduler_logs [AS] logs LEFT JOIN wp_actionscheduler_actions actions ON ... WHERE ...`
    if find_top_level_keyword_first(from_clause, "JOIN").is_some() {
        let target_alias = trimmed[7..from_pos]
            .trim()
            .split(',')
            .next()
            .unwrap_or("")
            .trim()
            .trim_end_matches(".*");
        if let Some(join_start) = find_first_join_clause_start(from_clause) {
            let first_tbl_spec = from_clause[..join_start].trim();
            let first_tokens: Vec<&str> = first_tbl_spec.split_whitespace().collect();
            if let Some(&first_tbl) = first_tokens.first() {
                let first_alias = first_tokens.last().copied().unwrap_or(first_tbl);
                let sel_alias = if target_alias.is_empty() {
                    first_alias
                } else {
                    target_alias
                };
                let where_part = where_clause
                    .map(|w| format!(" WHERE {w}"))
                    .unwrap_or_default();
                return format!(
                    "DELETE FROM {first_tbl} WHERE rowid IN (SELECT {sel_alias}.rowid FROM {from_clause}{where_part})"
                );
            }
        }
    }

    // Pattern 2: `DELETE t FROM tbl [AS] t WHERE ...`
    if from_tables.len() == 1 {
        let p: Vec<&str> = from_tables[0].split_whitespace().collect();
        if p.len() >= 2 {
            let tbl = p[0];
            let alias = p.last().copied().unwrap_or("");
            if !alias.is_empty() {
                if let Some(wc) = where_clause {
                    let cleaned_where = wc.replace(&format!("{alias}."), "");
                    return format!("DELETE FROM {tbl} WHERE {cleaned_where}");
                }
                return format!("DELETE FROM {tbl}");
            }
        }
    }

    sql.to_string()
}

/// Rewrites `DATE_ADD(expr, INTERVAL n UNIT)` and `DATE_SUB(expr, INTERVAL n UNIT)`
/// and `expr +/- INTERVAL n UNIT` into `MYSQL_DATE_ADD(expr, n, 'UNIT')` / `MYSQL_DATE_SUB(...)`.
pub fn rewrite_date_intervals(sql: &str) -> String {
    let mut cur = rewrite_date_add_sub_fn(sql, "DATE_ADD", "MYSQL_DATE_ADD");
    cur = rewrite_date_add_sub_fn(&cur, "DATE_SUB", "MYSQL_DATE_SUB");
    cur = rewrite_infix_interval(&cur);
    cur
}

fn rewrite_date_add_sub_fn(sql: &str, fn_name: &str, target_fn: &str) -> String {
    let mut current = sql.to_string();
    loop {
        let upper = current.to_ascii_uppercase();
        let needle = format!("{fn_name}(");
        let Some(pos) = upper.find(&needle) else {
            break;
        };
        let open = pos + fn_name.len();
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = &current[open + 1..close];
        let args = split_top_level_commas_local(inner);
        if args.len() == 2 {
            let arg1 = args[0].trim();
            let arg2 = args[1].trim();
            let arg2_up = arg2.to_ascii_uppercase();
            if let Some(after_int) = arg2_up.strip_prefix("INTERVAL ") {
                let raw_after = arg2[9..].trim();
                let parts: Vec<&str> = raw_after.split_whitespace().collect();
                if parts.len() >= 2 {
                    let unit = parts.last().unwrap().to_ascii_uppercase();
                    let val_expr = parts[..parts.len() - 1].join(" ");
                    let _ = after_int;
                    let replacement = format!("{target_fn}({arg1}, {val_expr}, '{unit}')");
                    current = format!("{}{}{}", &current[..pos], replacement, &current[close + 1..]);
                    continue;
                }
            }
        }
        break;
    }
    current
}

fn rewrite_infix_interval(sql: &str) -> String {
    let mut current = sql.to_string();
    for _ in 0..8 {
        let Some(int_pos) = find_top_level_keyword_first(&current, "INTERVAL") else {
            break;
        };
        // Find preceding `+` or `-`
        let before = current[..int_pos].trim_end();
        let (is_sub, op_char_idx) = if let Some(stripped) = before.strip_suffix('-') {
            (true, stripped.len())
        } else if let Some(stripped) = before.strip_suffix('+') {
            (false, stripped.len())
        } else {
            break;
        };
        let lhs_full = current[..op_char_idx].trim_end();
        // Extract the left expression token (e.g. `NOW()`, `'2026-01-01'`, `wp_posts.post_date`)
        let lhs_start = find_lhs_expr_start(lhs_full);
        let lhs_expr = lhs_full[lhs_start..].trim();
        let after_interval = current[int_pos + 8..].trim_start();
        let after_tokens: Vec<&str> = after_interval.split_whitespace().collect();
        if after_tokens.len() < 2 {
            break;
        }
        let val_tok = after_tokens[0];
        let unit_raw = after_tokens[1].trim_end_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
        let unit_up = unit_raw.to_ascii_uppercase();
        if !matches!(
            unit_up.as_str(),
            "SECOND" | "MINUTE" | "HOUR" | "DAY" | "WEEK" | "MONTH" | "YEAR"
                | "SECONDS" | "MINUTES" | "HOURS" | "DAYS" | "WEEKS" | "MONTHS" | "YEARS"
        ) {
            break;
        }
        // Locate exact end of unit token in `current`
        let val_rel = current[int_pos + 8..].find(val_tok).unwrap_or(0);
        let after_val_offset = int_pos + 8 + val_rel + val_tok.len();
        let unit_rel = current[after_val_offset..].find(unit_raw).unwrap_or(0);
        let end_idx = after_val_offset + unit_rel + unit_raw.len();

        let fn_name = if is_sub { "MYSQL_DATE_SUB" } else { "MYSQL_DATE_ADD" };
        let repl = format!("{fn_name}({lhs_expr}, {val_tok}, '{unit_up}')");
        current = format!("{}{}{}", &current[..lhs_start], repl, &current[end_idx..]);
    }
    current
}

fn find_lhs_expr_start(s: &str) -> usize {
    let bytes = s.as_bytes();
    if bytes.is_empty() {
        return 0;
    }
    let mut i = bytes.len();
    // If ends with `)`, walk back to matching `(` and include preceding function name
    if bytes[i - 1] == b')' {
        let mut depth = 0i32;
        while i > 0 {
            i -= 1;
            if bytes[i] == b')' {
                depth += 1;
            } else if bytes[i] == b'(' {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
        }
        while i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_') {
            i -= 1;
        }
        return i;
    }
    // If ends with `'`, walk back to opening `'`
    if bytes[i - 1] == b'\'' {
        i -= 1;
        while i > 0 {
            i -= 1;
            if bytes[i] == b'\'' {
                break;
            }
        }
        return i;
    }
    // Otherwise walk back identifier/dot/backtick
    while i > 0
        && (bytes[i - 1].is_ascii_alphanumeric()
            || bytes[i - 1] == b'_'
            || bytes[i - 1] == b'.'
            || bytes[i - 1] == b'`')
    {
        i -= 1;
    }
    i
}

/// Rewrites `GROUP_CONCAT([DISTINCT] expr [ORDER BY ...] [SEPARATOR 'sep'])` into SQLite `GROUP_CONCAT(...)`.
pub fn rewrite_group_concat(sql: &str) -> String {
    let mut current = sql.to_string();
    let mut search_from = 0usize;
    while let Some(rel) = current[search_from..].to_ascii_uppercase().find("GROUP_CONCAT(") {
        let pos = search_from + rel;
        let open = pos + "GROUP_CONCAT".len();
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = current[open + 1..close].trim();
        let inner_up = inner.to_ascii_uppercase();
        if !inner_up.contains(" SEPARATOR ") && !inner_up.contains(" ORDER BY ") {
            search_from = close + 1;
            continue;
        }

        let mut sep: Option<String> = None;
        let mut expr_part = inner.to_string();
        if let Some(sep_pos) = find_top_level_keyword_last(&expr_part, "SEPARATOR") {
            sep = Some(expr_part[sep_pos + 9..].trim().to_string());
            expr_part = expr_part[..sep_pos].trim().to_string();
        }
        if let Some(ord_pos) = find_top_level_keyword_last(&expr_part, "ORDER") {
            expr_part = expr_part[..ord_pos].trim().to_string();
        }

        let replacement = if let Some(s) = sep {
            if expr_part.to_ascii_uppercase().starts_with("DISTINCT ") {
                // SQLite does not allow 2 args with DISTINCT in GROUP_CONCAT; drop DISTINCT or use default comma if sep is ','
                if s == "','" || s == "\",\"" {
                    format!("GROUP_CONCAT({expr_part})")
                } else {
                    let clean_expr = expr_part[9..].trim();
                    format!("GROUP_CONCAT({clean_expr}, {s})")
                }
            } else {
                format!("GROUP_CONCAT({expr_part}, {s})")
            }
        } else {
            format!("GROUP_CONCAT({expr_part})")
        };

        current = format!("{}{}{}", &current[..pos], replacement, &current[close + 1..]);
        search_from = pos + replacement.len();
    }
    current
}

/// Rewrites `EXTRACT(UNIT FROM expr)` -> `YEAR(expr)` / `MONTH(expr)` / `DAYOFMONTH(expr)` etc.
pub fn rewrite_extract_expr(sql: &str) -> String {
    let mut current = sql.to_string();
    loop {
        let upper = current.to_ascii_uppercase();
        let Some(pos) = upper.find("EXTRACT(") else {
            break;
        };
        let open = pos + 7;
        let Some(close) = find_matching_paren_local(&current, open) else {
            break;
        };
        let inner = current[open + 1..close].trim();
        let Some(from_pos) = find_top_level_keyword_first(inner, "FROM") else {
            break;
        };
        let unit = inner[..from_pos].trim().to_ascii_uppercase();
        let expr = inner[from_pos + 4..].trim();
        let target = match unit.as_str() {
            "YEAR" => "YEAR",
            "MONTH" => "MONTH",
            "DAY" => "DAYOFMONTH",
            "HOUR" => "HOUR",
            "MINUTE" => "MINUTE",
            "SECOND" => "SECOND",
            _ => break,
        };
        let repl = format!("{target}({expr})");
        current = format!("{}{}{}", &current[..pos], repl, &current[close + 1..]);
    }
    current
}

/// Rewrites MySQL JSON operators `col->>'$.a'` -> `JSON_UNQUOTE(JSON_EXTRACT(col, '$.a'))`
/// and `col->'$.a'` -> `JSON_EXTRACT(col, '$.a')`.
pub fn rewrite_json_arrows(sql: &str) -> String {
    let mut current = sql.to_string();
    for (op, unquote) in [("->>", true), ("->", false)] {
        for _ in 0..8 {
            let Some(pos) = find_outside_quotes(&current, op) else {
                break;
            };
            let lhs_full = current[..pos].trim_end();
            let lhs_start = find_lhs_expr_start(lhs_full);
            let lhs = lhs_full[lhs_start..].trim();
            let after = current[pos + op.len()..].trim_start();
            if !after.starts_with('\'') {
                break;
            }
            let Some(end_q) = after[1..].find('\'') else {
                break;
            };
            let path_lit = &after[..end_q + 2];
            let after_offset = current[pos + op.len()..].find('\'').unwrap_or(0);
            let end_idx = pos + op.len() + after_offset + end_q + 2;
            let repl = if unquote {
                format!("JSON_UNQUOTE(JSON_EXTRACT({lhs}, {path_lit}))")
            } else {
                format!("JSON_EXTRACT({lhs}, {path_lit})")
            };
            current = format!("{}{}{}", &current[..lhs_start], repl, &current[end_idx..]);
        }
    }
    current
}

/// Strips standalone `BINARY ` operator prefix in predicates (`WHERE BINARY col = 'x'`),
/// converts ` RLIKE ` to ` REGEXP `, `<=>` to ` IS `, and `&&` to ` AND `.
pub fn rewrite_misc_mysql_operators(sql: &str) -> String {
    let mut out = replace_outside_quotes(sql, "<=>", " IS ");
    out = replace_outside_quotes(&out, "&&", " AND ");
    // Replace standalone `RLIKE` with `REGEXP`
    for pos in find_all_top_level_keyword(&out, "RLIKE").into_iter().rev() {
        out.replace_range(pos..pos + 5, "REGEXP");
    }
    // Strip standalone `BINARY` keyword when used as operator (not column type inside CREATE TABLE)
    for pos in find_all_top_level_keyword(&out, "BINARY").into_iter().rev() {
        let after = out[pos + 6..].trim_start();
        if !after.starts_with('(') {
            out.replace_range(pos..pos + 6, "");
        }
    }
    // Strip `COLLATE <name>` in queries (e.g. `ORDER BY name COLLATE utf8mb4_unicode_ci`)
    for pos in find_all_top_level_keyword(&out, "COLLATE").into_iter().rev() {
        let after = &out[pos + 7..];
        let trimmed_after = after.trim_start();
        let ws_len = after.len() - trimmed_after.len();
        let coll_len = trimmed_after
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
            .map(|c| c.len_utf8())
            .sum::<usize>();
        let coll_name = &trimmed_after[..coll_len];
        if !coll_name.eq_ignore_ascii_case("NOCASE")
            && !coll_name.eq_ignore_ascii_case("BINARY")
            && !coll_name.eq_ignore_ascii_case("RTRIM")
        {
            out.replace_range(pos..pos + 7 + ws_len + coll_len, "");
        }
    }
    out
}

fn replace_outside_quotes(s: &str, needle: &str, replacement: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let nlen = needle.len();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut i = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\'' && !in_double && !in_backtick {
            in_single = !in_single;
            out.push('\'');
            i += 1;
            continue;
        }
        if b == b'"' && !in_single && !in_backtick {
            in_double = !in_double;
            out.push('"');
            i += 1;
            continue;
        }
        if b == b'`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            out.push('`');
            i += 1;
            continue;
        }
        if !in_single
            && !in_double
            && !in_backtick
            && i + nlen <= bytes.len()
            && &s[i..i + nlen] == needle
        {
            out.push_str(replacement);
            i += nlen;
            continue;
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn find_outside_quotes(s: &str, needle: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    let nlen = needle.len();
    if bytes.len() < nlen {
        return None;
    }
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut i = 0usize;
    while i + nlen <= bytes.len() {
        let b = bytes[i];
        if b == b'\'' && !in_double && !in_backtick {
            in_single = !in_single;
            i += 1;
            continue;
        }
        if b == b'"' && !in_single && !in_backtick {
            in_double = !in_double;
            i += 1;
            continue;
        }
        if b == b'`' && !in_single && !in_double {
            in_backtick = !in_backtick;
            i += 1;
            continue;
        }
        if !in_single && !in_double && !in_backtick && &s[i..i + nlen] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

pub fn find_top_level_phrase_first(sql: &str, phrase_upper: &str) -> Option<usize> {
    let words: Vec<&str> = phrase_upper.split_whitespace().collect();
    if words.is_empty() {
        return None;
    }
    let first_positions = find_all_top_level_keyword(sql, words[0]);
    for pos in first_positions {
        let tail = &sql[pos..];
        let tail_words: Vec<&str> = tail.split_whitespace().take(words.len()).collect();
        if tail_words.len() == words.len()
            && tail_words
                .iter()
                .zip(words.iter())
                .all(|(a, b)| a.eq_ignore_ascii_case(b))
        {
            return Some(pos);
        }
    }
    None
}

fn find_top_level_char(s: &str, target: char) -> Option<usize> {
    let mut depth = 0i32;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    for (idx, ch) in s.char_indices() {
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
        if !in_single && !in_double && !in_backtick {
            if ch == '(' {
                depth += 1;
            } else if ch == ')' {
                depth = (depth - 1).max(0);
            } else if depth == 0 && ch == target {
                return Some(idx);
            }
        }
    }
    None
}

fn find_matching_paren_local(s: &str, open_idx: usize) -> Option<usize> {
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

fn split_top_level_commas_local(body: &str) -> Vec<String> {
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

fn split_first_ident_local(s: &str) -> (&str, &str) {
    let trimmed = s.trim_start();
    if let Some(rest) = trimmed.strip_prefix('`') {
        if let Some(end) = rest.find('`') {
            return (&trimmed[..end + 2], trimmed[end + 2..].trim_start());
        }
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return (&trimmed[..end + 2], trimmed[end + 2..].trim_start());
        }
    }
    let end = trimmed
        .find(|c: char| c.is_whitespace() || c == '(' || c == ',')
        .unwrap_or(trimmed.len());
    (&trimmed[..end], trimmed[end..].trim_start())
}

// =========================================================================
// Date / Time Parsing & Arithmetic (Pure Rust, zero external crates)
// =========================================================================

#[derive(Debug, Clone, Copy)]
struct ParsedDateTime {
    year: i64,
    month: u32,
    day: u32,
    hour: u32,
    minute: u32,
    second: u32,
}

fn parse_mysql_datetime(raw: &str) -> Option<ParsedDateTime> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let (date_part, time_part) = match s.find([' ', 'T']) {
        Some(idx) => (&s[..idx], Some(s[idx + 1..].trim())),
        None => (s, None),
    };
    let d_parts: Vec<&str> = date_part.split('-').collect();
    if d_parts.len() != 3 {
        return None;
    }
    let year: i64 = d_parts[0].parse().ok()?;
    let month: u32 = d_parts[1].parse().ok()?;
    let day: u32 = d_parts[2].parse().ok()?;

    let (hour, minute, second) = if let Some(tp) = time_part {
        let tp_clean = tp.split(['.', 'Z', '+']).next().unwrap_or(tp);
        let t_parts: Vec<&str> = tp_clean.split(':').collect();
        let h = t_parts.first().and_then(|v| v.parse().ok()).unwrap_or(0);
        let m = t_parts.get(1).and_then(|v| v.parse().ok()).unwrap_or(0);
        let sec = t_parts.get(2).and_then(|v| v.parse().ok()).unwrap_or(0);
        (h, m, sec)
    } else {
        (0, 0, 0)
    };

    Some(ParsedDateTime {
        year,
        month,
        day,
        hour,
        minute,
        second,
    })
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * mp + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + (doe as i64) - 719468
}

fn civil_from_days_i64(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

fn datetime_to_unix(dt: ParsedDateTime) -> i64 {
    let days = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1));
    days * 86400 + (dt.hour as i64) * 3600 + (dt.minute as i64) * 60 + (dt.second as i64)
}

fn unix_to_datetime(secs: i64) -> ParsedDateTime {
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400) as u32;
    let (year, month, day) = civil_from_days_i64(days);
    ParsedDateTime {
        year,
        month,
        day,
        hour: rem / 3600,
        minute: (rem % 3600) / 60,
        second: rem % 60,
    }
}

fn format_dt(dt: ParsedDateTime) -> String {
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second
    )
}

fn is_leap_year(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0)
}

fn days_in_month(y: i64, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(y) { 29 } else { 28 },
        _ => 30,
    }
}

fn add_interval_to_dt(dt: ParsedDateTime, delta: i64, unit: &str) -> ParsedDateTime {
    match unit.to_ascii_uppercase().as_str() {
        "SECOND" | "SECONDS" => unix_to_datetime(datetime_to_unix(dt) + delta),
        "MINUTE" | "MINUTES" => unix_to_datetime(datetime_to_unix(dt) + delta * 60),
        "HOUR" | "HOURS" => unix_to_datetime(datetime_to_unix(dt) + delta * 3600),
        "DAY" | "DAYS" => unix_to_datetime(datetime_to_unix(dt) + delta * 86400),
        "WEEK" | "WEEKS" => unix_to_datetime(datetime_to_unix(dt) + delta * 7 * 86400),
        "MONTH" | "MONTHS" => {
            let total_m = dt.year * 12 + (dt.month as i64 - 1) + delta;
            let new_y = total_m.div_euclid(12);
            let new_m = (total_m.rem_euclid(12) + 1) as u32;
            let new_d = dt.day.min(days_in_month(new_y, new_m));
            ParsedDateTime {
                year: new_y,
                month: new_m,
                day: new_d,
                ..dt
            }
        }
        "YEAR" | "YEARS" => {
            let new_y = dt.year + delta;
            let new_d = dt.day.min(days_in_month(new_y, dt.month));
            ParsedDateTime {
                year: new_y,
                day: new_d,
                ..dt
            }
        }
        _ => dt,
    }
}

fn format_mysql_date(dt: ParsedDateTime, fmt: &str) -> String {
    const MONTHS: [&str; 12] = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ];
    const MONTHS_SHORT: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    const DAYS: [&str; 7] = [
        "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
    ];
    const DAYS_SHORT: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    let days_since_epoch = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1));
    // 1970-01-01 was Thursday (index 4 in Sun=0..Sat=6)
    let dow = (days_since_epoch + 4).rem_euclid(7) as usize;
    let m_idx = (dt.month.clamp(1, 12) - 1) as usize;
    let hour12 = match dt.hour % 12 {
        0 => 12,
        h => h,
    };

    let mut out = String::new();
    let mut chars = fmt.chars();
    while let Some(ch) = chars.next() {
        if ch != '%' {
            out.push(ch);
            continue;
        }
        match chars.next() {
            Some('Y') => out.push_str(&format!("{:04}", dt.year)),
            Some('y') => out.push_str(&format!("{:02}", dt.year.rem_euclid(100))),
            Some('m') => out.push_str(&format!("{:02}", dt.month)),
            Some('c') => out.push_str(&dt.month.to_string()),
            Some('d') => out.push_str(&format!("{:02}", dt.day)),
            Some('e') => out.push_str(&dt.day.to_string()),
            Some('H') => out.push_str(&format!("{:02}", dt.hour)),
            Some('k') => out.push_str(&dt.hour.to_string()),
            Some('h') | Some('I') => out.push_str(&format!("{:02}", hour12)),
            Some('l') => out.push_str(&hour12.to_string()),
            Some('i') => out.push_str(&format!("{:02}", dt.minute)),
            Some('s') | Some('S') => out.push_str(&format!("{:02}", dt.second)),
            Some('p') => out.push_str(if dt.hour < 12 { "AM" } else { "PM" }),
            Some('M') => out.push_str(MONTHS[m_idx]),
            Some('b') => out.push_str(MONTHS_SHORT[m_idx]),
            Some('W') => out.push_str(DAYS[dow]),
            Some('a') => out.push_str(DAYS_SHORT[dow]),
            Some('w') => out.push_str(&dow.to_string()),
            Some('T') => out.push_str(&format!("{:02}:{:02}:{:02}", dt.hour, dt.minute, dt.second)),
            Some('%') => out.push('%'),
            Some(other) => out.push(other),
            None => out.push('%'),
        }
    }
    out
}

// =========================================================================
// Pure-Rust MD5 (RFC 1321) — zero extra crates
// =========================================================================

pub fn md5_hex(input: &[u8]) -> String {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];

    let mut msg = input.to_vec();
    let bit_len = (input.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    let (mut a0, mut b0, mut c0, mut d0): (u32, u32, u32, u32) =
        (0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476);

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            *w = u32::from_le_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            b = b.wrapping_add(
                a.wrapping_add(f)
                    .wrapping_add(K[i])
                    .wrapping_add(m[g])
                    .rotate_left(S[i]),
            );
            a = temp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut digest = [0u8; 16];
    digest[0..4].copy_from_slice(&a0.to_le_bytes());
    digest[4..8].copy_from_slice(&b0.to_le_bytes());
    digest[8..12].copy_from_slice(&c0.to_le_bytes());
    digest[12..16].copy_from_slice(&d0.to_le_bytes());
    bytes_to_hex(&digest)
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

// =========================================================================
// Minimal Pure-Rust Case-Insensitive REGEXP Matcher (MySQL REGEXP)
// =========================================================================

pub fn simple_regexp_match(pattern: &str, text: &str) -> bool {
    let pat_lower = pattern.to_lowercase();
    let txt_lower = text.to_lowercase();
    for branch in split_regex_alternation(&pat_lower) {
        if branch_matches(&branch, &txt_lower) {
            return true;
        }
    }
    false
}

fn split_regex_alternation(p: &str) -> Vec<String> {
    let mut res = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut in_class = false;
    let mut escaped = false;
    for ch in p.chars() {
        if escaped {
            cur.push(ch);
            escaped = false;
            continue;
        }
        if ch == '\\' {
            cur.push(ch);
            escaped = true;
            continue;
        }
        if ch == '[' && !in_class {
            in_class = true;
            cur.push(ch);
            continue;
        }
        if ch == ']' && in_class {
            in_class = false;
            cur.push(ch);
            continue;
        }
        if !in_class {
            if ch == '(' {
                depth += 1;
            } else if ch == ')' {
                depth = (depth - 1).max(0);
            } else if ch == '|' && depth == 0 {
                res.push(std::mem::take(&mut cur));
                continue;
            }
        }
        cur.push(ch);
    }
    res.push(cur);
    res
}

#[derive(Clone)]
enum RxAtom {
    Any,
    Lit(char),
    Digit,
    Word,
    Space,
    Class { negated: bool, chars: Vec<char>, ranges: Vec<(char, char)> },
}

impl RxAtom {
    fn matches(&self, c: char) -> bool {
        match self {
            RxAtom::Any => c != '\n',
            RxAtom::Lit(x) => c == *x,
            RxAtom::Digit => c.is_ascii_digit(),
            RxAtom::Word => c.is_ascii_alphanumeric() || c == '_',
            RxAtom::Space => c.is_whitespace(),
            RxAtom::Class { negated, chars, ranges } => {
                let hit = chars.contains(&c) || ranges.iter().any(|(a, b)| c >= *a && c <= *b);
                if *negated { !hit } else { hit }
            }
        }
    }
}

#[derive(Clone)]
struct RxTerm {
    atom: RxAtom,
    min: usize,
    max: Option<usize>,
}

fn branch_matches(branch: &str, text: &str) -> bool {
    let anchored_start = branch.starts_with('^');
    let mut inner = if anchored_start { &branch[1..] } else { branch };
    let anchored_end = inner.ends_with('$') && !inner.ends_with("\\$");
    if anchored_end {
        inner = &inner[..inner.len() - 1];
    }
    let terms = compile_rx_terms(inner);
    let tchars: Vec<char> = text.chars().collect();
    if anchored_start {
        match_terms_at(&terms, 0, &tchars, 0, anchored_end)
    } else {
        for start in 0..=tchars.len() {
            if match_terms_at(&terms, 0, &tchars, start, anchored_end) {
                return true;
            }
        }
        false
    }
}

fn compile_rx_terms(p: &str) -> Vec<RxTerm> {
    let mut terms = Vec::new();
    let chars: Vec<char> = p.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let atom = if chars[i] == '\\' && i + 1 < chars.len() {
            i += 1;
            let a = match chars[i] {
                'd' => RxAtom::Digit,
                'w' => RxAtom::Word,
                's' => RxAtom::Space,
                c => RxAtom::Lit(c),
            };
            i += 1;
            a
        } else if chars[i] == '.' {
            i += 1;
            RxAtom::Any
        } else if chars[i] == '[' {
            i += 1;
            let negated = i < chars.len() && chars[i] == '^';
            if negated {
                i += 1;
            }
            let mut list = Vec::new();
            let mut ranges = Vec::new();
            while i < chars.len() && chars[i] != ']' {
                if i + 2 < chars.len() && chars[i + 1] == '-' && chars[i + 2] != ']' {
                    ranges.push((chars[i], chars[i + 2]));
                    i += 3;
                } else {
                    list.push(chars[i]);
                    i += 1;
                }
            }
            if i < chars.len() && chars[i] == ']' {
                i += 1;
            }
            RxAtom::Class { negated, chars: list, ranges }
        } else if chars[i] == '(' || chars[i] == ')' {
            i += 1;
            continue;
        } else {
            let c = chars[i];
            i += 1;
            RxAtom::Lit(c)
        };

        let (min, max) = if i < chars.len() {
            match chars[i] {
                '*' => { i += 1; (0, None) }
                '+' => { i += 1; (1, None) }
                '?' => { i += 1; (0, Some(1)) }
                _ => (1, Some(1)),
            }
        } else {
            (1, Some(1))
        };
        terms.push(RxTerm { atom, min, max });
    }
    terms
}

fn match_terms_at(
    terms: &[RxTerm],
    ti: usize,
    text: &[char],
    pos: usize,
    anchored_end: bool,
) -> bool {
    if ti == terms.len() {
        return !anchored_end || pos == text.len();
    }
    let term = &terms[ti];
    let limit = term.max.unwrap_or(text.len().saturating_sub(pos));
    let mut matched = 0usize;
    while matched < limit && pos + matched < text.len() && term.atom.matches(text[pos + matched]) {
        matched += 1;
    }
    for count in (term.min..=matched).rev() {
        if match_terms_at(terms, ti + 1, text, pos + count, anchored_end) {
            return true;
        }
    }
    false
}

// =========================================================================
// JSON Path Extract Helper (MySQL JSON_EXTRACT / JSON_UNQUOTE)
// =========================================================================

fn json_extract_path<'a>(doc: &'a serde_json::Value, path: &str) -> Option<&'a serde_json::Value> {
    let trimmed = path.trim();
    let rest = trimmed.strip_prefix('$')?;
    let mut cur = doc;
    let mut chars = rest.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '.' {
            let mut key = String::new();
            while let Some(&c) = chars.peek() {
                if c == '.' || c == '[' {
                    break;
                }
                key.push(c);
                chars.next();
            }
            let key_clean = key.trim_matches('"');
            cur = cur.get(key_clean)?;
        } else if ch == '[' {
            let mut idx_str = String::new();
            for c in chars.by_ref() {
                if c == ']' {
                    break;
                }
                idx_str.push(c);
            }
            let idx: usize = idx_str.trim().parse().ok()?;
            cur = cur.get(idx)?;
        }
    }
    Some(cur)
}

fn raw_arg_to_string(v: SqliteValueRef<'_>) -> Option<String> {
    match v {
        SqliteValueRef::Null => None,
        SqliteValueRef::Integer(n) => Some(n.to_string()),
        SqliteValueRef::Real(f) => Some(f.to_string()),
        SqliteValueRef::Text(b) => Some(String::from_utf8_lossy(b).to_string()),
        SqliteValueRef::Blob(b) => Some(String::from_utf8_lossy(b).to_string()),
    }
}

fn raw_arg_to_f64(v: SqliteValueRef<'_>) -> Option<f64> {
    match v {
        SqliteValueRef::Null => None,
        SqliteValueRef::Integer(n) => Some(n as f64),
        SqliteValueRef::Real(f) => Some(f),
        SqliteValueRef::Text(b) => String::from_utf8_lossy(b).trim().parse::<f64>().ok(),
        SqliteValueRef::Blob(_) => None,
    }
}

fn current_unix_i64() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

// =========================================================================
// Register Extended MySQL Functions on SQLite Connection
// =========================================================================

pub fn register_extended_mysql_functions(
    conn: &SqliteConn,
    found_rows_ref: Arc<Mutex<i64>>,
) {
    let det = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    let utf8 = FunctionFlags::SQLITE_UTF8;

    // Session / WordPress lock & row-count functions
    let fr = Arc::clone(&found_rows_ref);
    let _ = conn.create_scalar_function("FOUND_ROWS", 0, utf8, move |_| {
        Ok(*fr.lock().unwrap_or_else(|e| e.into_inner()))
    });
    let _ = conn.create_scalar_function("GET_LOCK", 2, utf8, |_| Ok(1i64));
    let _ = conn.create_scalar_function("RELEASE_LOCK", 1, utf8, |_| Ok(1i64));
    let _ = conn.create_scalar_function("IS_FREE_LOCK", 1, utf8, |_| Ok(1i64));
    let _ = conn.create_scalar_function("IS_USED_LOCK", 1, utf8, |_| Ok(SqliteValue::Null));

    // Date & Time functions
    let _ = conn.create_scalar_function("SYSDATE", 0, utf8, |_| {
        Ok(format_dt(unix_to_datetime(current_unix_i64())))
    });
    let _ = conn.create_scalar_function("UTC_TIMESTAMP", 0, utf8, |_| {
        Ok(format_dt(unix_to_datetime(current_unix_i64())))
    });
    let _ = conn.create_scalar_function("UTC_DATE", 0, utf8, |_| {
        let dt = unix_to_datetime(current_unix_i64());
        Ok(format!("{:04}-{:02}-{:02}", dt.year, dt.month, dt.day))
    });
    let _ = conn.create_scalar_function("UTC_TIME", 0, utf8, |_| {
        let dt = unix_to_datetime(current_unix_i64());
        Ok(format!("{:02}:{:02}:{:02}", dt.hour, dt.minute, dt.second))
    });
    let _ = conn.create_scalar_function("UNIX_TIMESTAMP", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        Ok(match parse_mysql_datetime(&s) {
            Some(dt) => SqliteValue::Integer(datetime_to_unix(dt)),
            None => SqliteValue::Integer(0),
        })
    });
    let _ = conn.create_scalar_function("FROM_UNIXTIME", 1, det, |ctx| {
        let Some(n) = raw_arg_to_f64(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Text(format_dt(unix_to_datetime(n as i64))))
    });
    let _ = conn.create_scalar_function("FROM_UNIXTIME", 2, det, |ctx| {
        let (Some(n), Some(fmt)) = (raw_arg_to_f64(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Text(format_mysql_date(unix_to_datetime(n as i64), &fmt)))
    });
    let _ = conn.create_scalar_function("YEAR", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(dt.year))
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("MONTH", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(dt.month as i64))
            .unwrap_or(SqliteValue::Null))
    });
    for name in ["DAY", "DAYOFMONTH"] {
        let _ = conn.create_scalar_function(name, 1, det, |ctx| {
            Ok(raw_arg_to_string(ctx.get_raw(0))
                .and_then(|s| parse_mysql_datetime(&s))
                .map(|dt| SqliteValue::Integer(dt.day as i64))
                .unwrap_or(SqliteValue::Null))
        });
    }
    let _ = conn.create_scalar_function("DAYOFWEEK", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| {
                let d = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1));
                SqliteValue::Integer((d + 4).rem_euclid(7) + 1) // Sun=1..Sat=7
            })
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("HOUR", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(dt.hour as i64))
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("MINUTE", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(dt.minute as i64))
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("SECOND", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(dt.second as i64))
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("DATEDIFF", 2, det, |ctx| {
        let (Some(a), Some(b)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        match (parse_mysql_datetime(&a), parse_mysql_datetime(&b)) {
            (Some(da), Some(db)) => Ok(SqliteValue::Integer(
                days_from_civil(da.year, da.month.max(1), da.day.max(1))
                    - days_from_civil(db.year, db.month.max(1), db.day.max(1)),
            )),
            _ => Ok(SqliteValue::Null),
        }
    });
    let _ = conn.create_scalar_function("DATE_FORMAT", 2, det, |ctx| {
        let (Some(raw), Some(fmt)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        Ok(match parse_mysql_datetime(&raw) {
            Some(dt) => SqliteValue::Text(format_mysql_date(dt, &fmt)),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("MYSQL_DATE_ADD", 3, det, |ctx| {
        let (Some(raw), Some(n), Some(unit)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_f64(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        Ok(match parse_mysql_datetime(&raw) {
            Some(dt) => SqliteValue::Text(format_dt(add_interval_to_dt(dt, n as i64, &unit))),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("MYSQL_DATE_SUB", 3, det, |ctx| {
        let (Some(raw), Some(n), Some(unit)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_f64(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        Ok(match parse_mysql_datetime(&raw) {
            Some(dt) => SqliteValue::Text(format_dt(add_interval_to_dt(dt, -(n as i64), &unit))),
            None => SqliteValue::Null,
        })
    });

    // String functions
    for name in ["CHAR_LENGTH", "CHARACTER_LENGTH"] {
        let _ = conn.create_scalar_function(name, 1, det, |ctx| {
            Ok(match raw_arg_to_string(ctx.get_raw(0)) {
                Some(s) => SqliteValue::Integer(s.chars().count() as i64),
                None => SqliteValue::Null,
            })
        });
    }
    let _ = conn.create_scalar_function("LOCATE", 2, det, |ctx| {
        let (Some(sub), Some(s)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let pos = s
            .to_lowercase()
            .find(&sub.to_lowercase())
            .map(|b| s[..b].chars().count() as i64 + 1)
            .unwrap_or(0);
        Ok(SqliteValue::Integer(pos))
    });
    let _ = conn.create_scalar_function("LOCATE", 3, det, |ctx| {
        let (Some(sub), Some(s), Some(start)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_string(ctx.get_raw(1)),
            raw_arg_to_f64(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let skip = (start as i64 - 1).max(0) as usize;
        let tail: String = s.chars().skip(skip).collect();
        let pos = tail
            .to_lowercase()
            .find(&sub.to_lowercase())
            .map(|b| skip as i64 + tail[..b].chars().count() as i64 + 1)
            .unwrap_or(0);
        Ok(SqliteValue::Integer(pos))
    });
    let _ = conn.create_scalar_function("SUBSTRING_INDEX", 3, det, |ctx| {
        let (Some(s), Some(delim), Some(cnt)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_string(ctx.get_raw(1)),
            raw_arg_to_f64(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let count = cnt as i64;
        if delim.is_empty() || count == 0 {
            return Ok(SqliteValue::Text(String::new()));
        }
        let parts: Vec<&str> = s.split(&delim).collect();
        let out = if count > 0 {
            let take = (count as usize).min(parts.len());
            parts[..take].join(&delim)
        } else {
            let take = ((-count) as usize).min(parts.len());
            parts[parts.len() - take..].join(&delim)
        };
        Ok(SqliteValue::Text(out))
    });
    let _ = conn.create_scalar_function("LPAD", 3, det, |ctx| {
        let (Some(s), Some(len), Some(pad)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_f64(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let target = (len as i64).max(0) as usize;
        let chars: Vec<char> = s.chars().collect();
        if chars.len() >= target {
            return Ok(SqliteValue::Text(chars[..target].iter().collect()));
        }
        if pad.is_empty() {
            return Ok(SqliteValue::Text(String::new()));
        }
        let need = target - chars.len();
        let prefix: String = pad.chars().cycle().take(need).collect();
        Ok(SqliteValue::Text(format!("{prefix}{s}")))
    });
    let _ = conn.create_scalar_function("RPAD", 3, det, |ctx| {
        let (Some(s), Some(len), Some(pad)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_f64(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let target = (len as i64).max(0) as usize;
        let chars: Vec<char> = s.chars().collect();
        if chars.len() >= target {
            return Ok(SqliteValue::Text(chars[..target].iter().collect()));
        }
        if pad.is_empty() {
            return Ok(SqliteValue::Text(String::new()));
        }
        let need = target - chars.len();
        let suffix: String = pad.chars().cycle().take(need).collect();
        Ok(SqliteValue::Text(format!("{s}{suffix}")))
    });
    let _ = conn.create_scalar_function("REPEAT", 2, det, |ctx| {
        let (Some(s), Some(n)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let count = (n as i64).clamp(0, 10000) as usize;
        Ok(SqliteValue::Text(s.repeat(count)))
    });
    let _ = conn.create_scalar_function("REVERSE", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Text(s.chars().rev().collect()),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("SPACE", 1, det, |ctx| {
        let Some(n) = raw_arg_to_f64(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Text(" ".repeat((n as i64).clamp(0, 10000) as usize)))
    });
    let _ = conn.create_scalar_function("LCASE", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Text(s.to_lowercase()),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("UCASE", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Text(s.to_uppercase()),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("FIND_IN_SET", 2, det, |ctx| {
        let (Some(needle), Some(list)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        if list.is_empty() {
            return Ok(SqliteValue::Integer(0));
        }
        let pos = list
            .split(',')
            .position(|item| item.eq_ignore_ascii_case(&needle))
            .map(|i| i as i64 + 1)
            .unwrap_or(0);
        Ok(SqliteValue::Integer(pos))
    });
    let _ = conn.create_scalar_function("FIELD", -1, det, |ctx| {
        if ctx.len() < 2 {
            return Ok(SqliteValue::Integer(0));
        }
        let Some(target) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Integer(0));
        };
        for i in 1..ctx.len() {
            if let Some(item) = raw_arg_to_string(ctx.get_raw(i)) {
                if item.eq_ignore_ascii_case(&target) {
                    return Ok(SqliteValue::Integer(i as i64));
                }
            }
        }
        Ok(SqliteValue::Integer(0))
    });
    let _ = conn.create_scalar_function("ISNULL", 1, det, |ctx| {
        Ok(SqliteValue::Integer(if matches!(ctx.get_raw(0), SqliteValueRef::Null) { 1 } else { 0 }))
    });
    let _ = conn.create_scalar_function("MD5", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Text(md5_hex(s.as_bytes())),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("SHA1", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Text(bytes_to_hex(&sha1_digest(s.as_bytes()))),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("SHA2", 2, det, |ctx| {
        let (Some(s), Some(bits)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let hex = match bits as i64 {
            256 | 0 => bytes_to_hex(&Sha256::digest(s.as_bytes())),
            384 => bytes_to_hex(&Sha384::digest(s.as_bytes())),
            512 => bytes_to_hex(&Sha512::digest(s.as_bytes())),
            _ => return Ok(SqliteValue::Null),
        };
        Ok(SqliteValue::Text(hex))
    });

    // Math functions
    let _ = conn.create_scalar_function("RAND", 0, utf8, |_| {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(12345);
        Ok(((nanos as f64) % 1_000_000.0) / 1_000_000.0)
    });
    for name in ["CEIL", "CEILING"] {
        let _ = conn.create_scalar_function(name, 1, det, |ctx| {
            Ok(raw_arg_to_f64(ctx.get_raw(0))
                .map(|v| SqliteValue::Integer(v.ceil() as i64))
                .unwrap_or(SqliteValue::Null))
        });
    }
    let _ = conn.create_scalar_function("FLOOR", 1, det, |ctx| {
        Ok(raw_arg_to_f64(ctx.get_raw(0))
            .map(|v| SqliteValue::Integer(v.floor() as i64))
            .unwrap_or(SqliteValue::Null))
    });
    for name in ["POW", "POWER"] {
        let _ = conn.create_scalar_function(name, 2, det, |ctx| {
            match (raw_arg_to_f64(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) {
                (Some(a), Some(b)) => Ok(SqliteValue::Real(a.powf(b))),
                _ => Ok(SqliteValue::Null),
            }
        });
    }
    let _ = conn.create_scalar_function("SQRT", 1, det, |ctx| {
        Ok(raw_arg_to_f64(ctx.get_raw(0))
            .and_then(|v| if v >= 0.0 { Some(SqliteValue::Real(v.sqrt())) } else { None })
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("MOD", 2, det, |ctx| {
        match (raw_arg_to_f64(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) {
            (Some(a), Some(b)) if b != 0.0 => Ok(SqliteValue::Real(a % b)),
            _ => Ok(SqliteValue::Null),
        }
    });
    let _ = conn.create_scalar_function("LEAST", -1, det, |ctx| {
        let mut best: Option<f64> = None;
        for i in 0..ctx.len() {
            let Some(v) = raw_arg_to_f64(ctx.get_raw(i)) else {
                return Ok(SqliteValue::Null);
            };
            best = Some(match best {
                Some(b) => b.min(v),
                None => v,
            });
        }
        Ok(best.map(SqliteValue::Real).unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("GREATEST", -1, det, |ctx| {
        let mut best: Option<f64> = None;
        for i in 0..ctx.len() {
            let Some(v) = raw_arg_to_f64(ctx.get_raw(i)) else {
                return Ok(SqliteValue::Null);
            };
            best = Some(match best {
                Some(b) => b.max(v),
                None => v,
            });
        }
        Ok(best.map(SqliteValue::Real).unwrap_or(SqliteValue::Null))
    });

    // JSON functions (MySQL 5.7/8.0 using existing serde_json)
    let _ = conn.create_scalar_function("JSON_VALID", 1, det, |ctx| {
        Ok(match raw_arg_to_string(ctx.get_raw(0)) {
            Some(s) => SqliteValue::Integer(if serde_json::from_str::<serde_json::Value>(&s).is_ok() { 1 } else { 0 }),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("JSON_EXTRACT", 2, det, |ctx| {
        let (Some(doc_str), Some(path)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let Ok(doc) = serde_json::from_str::<serde_json::Value>(&doc_str) else {
            return Ok(SqliteValue::Null);
        };
        Ok(match json_extract_path(&doc, &path) {
            Some(val) => SqliteValue::Text(val.to_string()),
            None => SqliteValue::Null,
        })
    });
    let _ = conn.create_scalar_function("JSON_UNQUOTE", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        if let Ok(serde_json::Value::String(inner)) = serde_json::from_str::<serde_json::Value>(&s) {
            Ok(SqliteValue::Text(inner))
        } else {
            Ok(SqliteValue::Text(s))
        }
    });
    let _ = conn.create_scalar_function("JSON_LENGTH", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&s) else {
            return Ok(SqliteValue::Null);
        };
        let len = match val {
            serde_json::Value::Array(a) => a.len() as i64,
            serde_json::Value::Object(m) => m.len() as i64,
            _ => 1,
        };
        Ok(SqliteValue::Integer(len))
    });
    let _ = conn.create_scalar_function("JSON_TYPE", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&s) else {
            return Ok(SqliteValue::Null);
        };
        let kind = match val {
            serde_json::Value::Null => "NULL",
            serde_json::Value::Bool(_) => "BOOLEAN",
            serde_json::Value::Number(n) if n.is_i64() || n.is_u64() => "INTEGER",
            serde_json::Value::Number(_) => "DOUBLE",
            serde_json::Value::String(_) => "STRING",
            serde_json::Value::Array(_) => "ARRAY",
            serde_json::Value::Object(_) => "OBJECT",
        };
        Ok(SqliteValue::Text(kind.to_string()))
    });

    // REGEXP operator (SQLite calls `regexp(pattern, value)`)
    let _ = conn.create_scalar_function("REGEXP", 2, det, |ctx| {
        let (Some(pat), Some(val)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Integer(0));
        };
        Ok(SqliteValue::Integer(if simple_regexp_match(&pat, &val) { 1 } else { 0 }))
    });

    // MySQL-compatible LIKE (case-insensitive + backslash escapes `\_` and `\%`, matching WordPress queries)
    let _ = conn.create_scalar_function("LIKE", 2, det, |ctx| {
        let (Some(pat), Some(val)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Integer(if sql_like_match(&val, &pat) { 1 } else { 0 }))
    });

    // WooCommerce Analytics & Geolocation functions
    let _ = conn.create_scalar_function("CONVERT_TZ", 3, det, |ctx| {
        let (Some(raw), Some(from_tz), Some(to_tz)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_string(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let Some(dt) = parse_mysql_datetime(&raw) else {
            return Ok(SqliteValue::Null);
        };
        let from_off = parse_tz_offset_secs(&from_tz);
        let to_off = parse_tz_offset_secs(&to_tz);
        let shifted = unix_to_datetime(datetime_to_unix(dt) - from_off + to_off);
        Ok(SqliteValue::Text(format_dt(shifted)))
    });
    let _ = conn.create_scalar_function("MYSQL_TIMESTAMPDIFF", 3, det, |ctx| {
        let (Some(unit), Some(a), Some(b)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_string(ctx.get_raw(1)),
            raw_arg_to_string(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let (Some(da), Some(db)) = (parse_mysql_datetime(&a), parse_mysql_datetime(&b)) else {
            return Ok(SqliteValue::Null);
        };
        let diff_secs = datetime_to_unix(db) - datetime_to_unix(da);
        let res = match unit.to_ascii_uppercase().as_str() {
            "SECOND" | "SECONDS" => diff_secs,
            "MINUTE" | "MINUTES" => diff_secs / 60,
            "HOUR" | "HOURS" => diff_secs / 3600,
            "DAY" | "DAYS" => diff_secs / 86400,
            "WEEK" | "WEEKS" => diff_secs / (7 * 86400),
            "MONTH" | "MONTHS" => (db.year - da.year) * 12 + (db.month as i64 - da.month as i64),
            "YEAR" | "YEARS" => db.year - da.year,
            _ => diff_secs,
        };
        Ok(SqliteValue::Integer(res))
    });
    let _ = conn.create_scalar_function("QUARTER", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| SqliteValue::Integer(((dt.month.saturating_sub(1)) / 3 + 1) as i64))
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("LAST_DAY", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| {
                let d = days_in_month(dt.year, dt.month.clamp(1, 12));
                SqliteValue::Text(format!("{:04}-{:02}-{:02}", dt.year, dt.month, d))
            })
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("DAYOFYEAR", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| {
                let doy = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1))
                    - days_from_civil(dt.year, 1, 1)
                    + 1;
                SqliteValue::Integer(doy)
            })
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("WEEKDAY", 1, det, |ctx| {
        Ok(raw_arg_to_string(ctx.get_raw(0))
            .and_then(|s| parse_mysql_datetime(&s))
            .map(|dt| {
                let d = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1));
                // Mon=0..Sun=6
                SqliteValue::Integer((d + 3).rem_euclid(7))
            })
            .unwrap_or(SqliteValue::Null))
    });
    for arity in [1, 2] {
        let _ = conn.create_scalar_function("WEEK", arity, det, |ctx| {
            Ok(raw_arg_to_string(ctx.get_raw(0))
                .and_then(|s| parse_mysql_datetime(&s))
                .map(|dt| {
                    let doy = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1))
                        - days_from_civil(dt.year, 1, 1);
                    SqliteValue::Integer((doy / 7) + 1)
                })
                .unwrap_or(SqliteValue::Null))
        });
        let _ = conn.create_scalar_function("YEARWEEK", arity, det, |ctx| {
            Ok(raw_arg_to_string(ctx.get_raw(0))
                .and_then(|s| parse_mysql_datetime(&s))
                .map(|dt| {
                    let doy = days_from_civil(dt.year, dt.month.max(1), dt.day.max(1))
                        - days_from_civil(dt.year, 1, 1);
                    let w = (doy / 7) + 1;
                    SqliteValue::Integer(dt.year * 100 + w)
                })
                .unwrap_or(SqliteValue::Null))
        });
    }
    let _ = conn.create_scalar_function("STR_TO_DATE", 2, det, |ctx| {
        let (Some(s), Some(fmt)) = (raw_arg_to_string(ctx.get_raw(0)), raw_arg_to_string(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        Ok(parse_str_to_date(&s, &fmt)
            .map(SqliteValue::Text)
            .unwrap_or(SqliteValue::Null))
    });
    let _ = conn.create_scalar_function("INET_ATON", 1, det, |ctx| {
        let Some(ip_str) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        let Ok(ip) = ip_str.trim().parse::<std::net::Ipv4Addr>() else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Integer(u32::from(ip) as i64))
    });
    let _ = conn.create_scalar_function("INET_NTOA", 1, det, |ctx| {
        let Some(n) = raw_arg_to_f64(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        if n < 0.0 || n > (u32::MAX as f64) {
            return Ok(SqliteValue::Null);
        }
        let ip = std::net::Ipv4Addr::from(n as u32);
        Ok(SqliteValue::Text(ip.to_string()))
    });
    let _ = conn.create_scalar_function("CRC32", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        Ok(SqliteValue::Integer(crc32_ieee(s.as_bytes()) as i64))
    });
    let _ = conn.create_scalar_function("TRUNCATE", 2, det, |ctx| {
        let (Some(v), Some(d)) = (raw_arg_to_f64(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let factor = 10f64.powi((d as i32).clamp(-15, 15));
        Ok(SqliteValue::Real((v * factor).trunc() / factor))
    });
    let _ = conn.create_scalar_function("FORMAT", 2, det, |ctx| {
        let (Some(v), Some(d)) = (raw_arg_to_f64(ctx.get_raw(0)), raw_arg_to_f64(ctx.get_raw(1))) else {
            return Ok(SqliteValue::Null);
        };
        let dec = (d as i64).clamp(0, 10) as usize;
        Ok(SqliteValue::Text(format_number_with_commas(v, dec)))
    });
    let _ = conn.create_scalar_function("UNHEX", 1, det, |ctx| {
        let Some(s) = raw_arg_to_string(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        let trimmed = s.trim();
        if trimmed.len() % 2 != 0 {
            return Ok(SqliteValue::Null);
        }
        let mut bytes = Vec::with_capacity(trimmed.len() / 2);
        for pair in trimmed.as_bytes().chunks_exact(2) {
            let Ok(h) = std::str::from_utf8(pair) else {
                return Ok(SqliteValue::Null);
            };
            let Ok(b) = u8::from_str_radix(h, 16) else {
                return Ok(SqliteValue::Null);
            };
            bytes.push(b);
        }
        Ok(SqliteValue::Blob(bytes))
    });
    let _ = conn.create_scalar_function("MID", 3, det, |ctx| {
        let (Some(s), Some(pos), Some(len)) = (
            raw_arg_to_string(ctx.get_raw(0)),
            raw_arg_to_f64(ctx.get_raw(1)),
            raw_arg_to_f64(ctx.get_raw(2)),
        ) else {
            return Ok(SqliteValue::Null);
        };
        let chars: Vec<char> = s.chars().collect();
        let p = pos as i64;
        let start = if p > 0 {
            (p - 1) as usize
        } else if p < 0 {
            chars.len().saturating_sub((-p) as usize)
        } else {
            return Ok(SqliteValue::Text(String::new()));
        };
        let take = (len as i64).max(0) as usize;
        let out: String = chars.into_iter().skip(start).take(take).collect();
        Ok(SqliteValue::Text(out))
    });
    let _ = conn.create_scalar_function("ELT", -1, det, |ctx| {
        if ctx.len() < 2 {
            return Ok(SqliteValue::Null);
        }
        let Some(n) = raw_arg_to_f64(ctx.get_raw(0)) else {
            return Ok(SqliteValue::Null);
        };
        let idx = n as i64;
        if idx < 1 || (idx as usize) >= ctx.len() {
            return Ok(SqliteValue::Null);
        }
        Ok(raw_arg_to_string(ctx.get_raw(idx as usize))
            .map(SqliteValue::Text)
            .unwrap_or(SqliteValue::Null))
    });
}

fn parse_tz_offset_secs(tz: &str) -> i64 {
    let t = tz.trim();
    if t.eq_ignore_ascii_case("UTC")
        || t.eq_ignore_ascii_case("GMT")
        || t.eq_ignore_ascii_case("SYSTEM")
        || t == "Z"
    {
        return 0;
    }
    // Common IANA shortcuts (Indonesia + common global)
    match t {
        "Asia/Jakarta" | "Asia/Bangkok" | "WIB" => return 7 * 3600,
        "Asia/Makassar" | "Asia/Singapore" | "WITA" => return 8 * 3600,
        "Asia/Jayapura" | "Asia/Tokyo" | "WIT" => return 9 * 3600,
        _ => {}
    }
    let sign = if t.starts_with('-') { -1i64 } else { 1i64 };
    let body = t.trim_start_matches(['+', '-']);
    let parts: Vec<&str> = body.split(':').collect();
    let h: i64 = parts.first().and_then(|s| s.parse().ok()).unwrap_or(0);
    let m: i64 = parts.get(1).and_then(|s| s.parse().ok()).unwrap_or(0);
    sign * (h * 3600 + m * 60)
}

fn parse_str_to_date(s: &str, fmt: &str) -> Option<String> {
    if let Some(dt) = parse_mysql_datetime(s) {
        return Some(format_dt(dt));
    }
    // Extract digits in order of format tokens (%Y, %y, %m, %d, %H, %i, %s)
    let nums: Vec<i64> = s
        .split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .filter_map(|p| p.parse::<i64>().ok())
        .collect();
    let mut year = 1970i64;
    let mut month = 1u32;
    let mut day = 1u32;
    let mut hour = 0u32;
    let mut min = 0u32;
    let mut sec = 0u32;
    let mut ni = 0usize;
    let mut chars = fmt.chars();
    let mut has_time = false;
    while let Some(ch) = chars.next() {
        if ch == '%' {
            if let Some(spec) = chars.next() {
                if let Some(&val) = nums.get(ni) {
                    match spec {
                        'Y' => { year = val; ni += 1; }
                        'y' => { year = if val >= 70 { 1900 + val } else { 2000 + val }; ni += 1; }
                        'm' | 'c' => { month = val as u32; ni += 1; }
                        'd' | 'e' => { day = val as u32; ni += 1; }
                        'H' | 'k' | 'h' | 'I' => { hour = val as u32; has_time = true; ni += 1; }
                        'i' => { min = val as u32; has_time = true; ni += 1; }
                        's' | 'S' => { sec = val as u32; has_time = true; ni += 1; }
                        _ => {}
                    }
                }
            }
        }
    }
    if ni == 0 {
        return None;
    }
    if has_time {
        Some(format!("{year:04}-{month:02}-{day:02} {hour:02}:{min:02}:{sec:02}"))
    } else {
        Some(format!("{year:04}-{month:02}-{day:02}"))
    }
}

fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in bytes {
        crc ^= b as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn format_number_with_commas(v: f64, decimals: usize) -> String {
    let raw = format!("{:.*}", decimals, v);
    let (neg, rest) = match raw.strip_prefix('-') {
        Some(r) => ("-", r),
        None => ("", raw.as_str()),
    };
    let (int_part, frac_part) = match rest.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (rest, None),
    };
    let mut grouped = String::new();
    for (idx, ch) in int_part.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    let int_fmt: String = grouped.chars().rev().collect();
    match frac_part {
        Some(f) => format!("{neg}{int_fmt}.{f}"),
        None => format!("{neg}{int_fmt}"),
    }
}
