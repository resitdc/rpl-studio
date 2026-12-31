use std::collections::BTreeSet;
use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use serde::{Deserialize, Serialize};

use crate::features::mysql_server::models::{MysqlGrant, MysqlUserInfo};
use crate::features::mysql_server::mysql_compat::sql_like_match;
use crate::features::mysql_server::protocol::sha1_digest;
use crate::features::mysql_server::sql_engine::SqlErr;

const USERS_FILE_NAME: &str = "mysql_users.json";

pub const ALL_PRIVILEGE_NAMES: &[&str] = &[
    "SELECT",
    "INSERT",
    "UPDATE",
    "DELETE",
    "CREATE",
    "DROP",
    "ALTER",
    "INDEX",
    "CREATE USER",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RequiredPrivilege {
    AnyAccess,
    Select,
    Insert,
    Update,
    Delete,
    Create,
    Drop,
    Alter,
    Index,
    CreateUser,
    GrantOption,
}

impl RequiredPrivilege {
    pub fn as_str(&self) -> &'static str {
        match self {
            RequiredPrivilege::AnyAccess => "USAGE",
            RequiredPrivilege::Select => "SELECT",
            RequiredPrivilege::Insert => "INSERT",
            RequiredPrivilege::Update => "UPDATE",
            RequiredPrivilege::Delete => "DELETE",
            RequiredPrivilege::Create => "CREATE",
            RequiredPrivilege::Drop => "DROP",
            RequiredPrivilege::Alter => "ALTER",
            RequiredPrivilege::Index => "INDEX",
            RequiredPrivilege::CreateUser => "CREATE USER",
            RequiredPrivilege::GrantOption => "GRANT OPTION",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredUser {
    pub username: String,
    pub host: String,
    /// Hex-encoded SHA1(SHA1(password)) for mysql_native_password, or empty string if no password.
    #[serde(default)]
    pub password_hash: String,
    #[serde(default)]
    pub is_primary_admin: bool,
    #[serde(default)]
    pub grants: Vec<MysqlGrant>,
}

impl StoredUser {
    pub fn to_info(&self) -> MysqlUserInfo {
        MysqlUserInfo {
            username: self.username.clone(),
            host: self.host.clone(),
            has_password: !self.password_hash.is_empty(),
            is_primary_admin: self.is_primary_admin,
            grants: self.grants.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct UsersFile {
    #[serde(default)]
    users: Vec<StoredUser>,
}

#[derive(Debug, Clone)]
pub struct MatchedAccount {
    pub username: String,
    pub host: String,
    pub password_hash: String,
    pub is_primary_admin: bool,
}

pub struct UserStore {
    file_path: PathBuf,
    users: RwLock<Vec<StoredUser>>,
}

impl UserStore {
    pub fn load_or_init(data_dir: &Path, admin_user: &str, admin_password: &str) -> Self {
        let _ = fs::create_dir_all(data_dir);
        let file_path = data_dir.join(USERS_FILE_NAME);
        let mut users = fs::read_to_string(&file_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<UsersFile>(&raw).ok())
            .map(|f| f.users)
            .unwrap_or_default();

        sync_primary_admin_vec(&mut users, admin_user, admin_password);
        let store = Self {
            file_path,
            users: RwLock::new(users),
        };
        let _ = store.persist();
        store
    }

    pub fn sync_primary_admin(&self, admin_user: &str, admin_password: &str) {
        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            sync_primary_admin_vec(&mut guard, admin_user, admin_password);
        }
        let _ = self.persist();
    }

    fn persist(&self) -> Result<(), String> {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        let payload = UsersFile {
            users: guard.clone(),
        };
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&payload)
            .map_err(|e| format!("Gagal serialize mysql users: {e}"))?;
        fs::write(&self.file_path, json).map_err(|e| format!("Gagal menyimpan mysql users: {e}"))
    }

    pub fn list_users(&self) -> Vec<MysqlUserInfo> {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        let mut list: Vec<MysqlUserInfo> = guard.iter().map(StoredUser::to_info).collect();
        list.sort_by(|a, b| {
            b.is_primary_admin
                .cmp(&a.is_primary_admin)
                .then_with(|| a.username.to_lowercase().cmp(&b.username.to_lowercase()))
                .then_with(|| a.host.cmp(&b.host))
        });
        list
    }

    /// Resolve the highest-precedence user account matching `(username, peer_ip)`.
    pub fn find_matching_account(&self, username: &str, peer_ip: IpAddr) -> Option<MatchedAccount> {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        let mut best: Option<(u8, &StoredUser)> = None;
        for u in guard.iter() {
            if u.username != username {
                continue;
            }
            if let Some(specificity) = host_match_specificity(&u.host, peer_ip) {
                match best {
                    None => best = Some((specificity, u)),
                    Some((best_spec, _)) if specificity > best_spec => {
                        best = Some((specificity, u))
                    }
                    _ => {}
                }
            }
        }
        best.map(|(_, u)| MatchedAccount {
            username: u.username.clone(),
            host: u.host.clone(),
            password_hash: u.password_hash.clone(),
            is_primary_admin: u.is_primary_admin,
        })
    }

    pub fn verify_auth_token(
        password_hash_hex: &str,
        scramble: &[u8; 20],
        auth_response: &[u8],
    ) -> bool {
        if password_hash_hex.is_empty() {
            return auth_response.is_empty();
        }
        let Some(stage2) = decode_hex_20(password_hash_hex) else {
            return false;
        };
        if auth_response.len() != 20 {
            return false;
        }
        let mut combined = [0u8; 40];
        combined[..20].copy_from_slice(scramble);
        combined[20..].copy_from_slice(&stage2);
        let mask = sha1_digest(&combined);
        let mut recovered_stage1 = [0u8; 20];
        for i in 0..20 {
            recovered_stage1[i] = auth_response[i] ^ mask[i];
        }
        let computed_stage2 = sha1_digest(&recovered_stage1);
        constant_time_eq_20(&computed_stage2, &stage2)
    }

    pub fn user_exists(&self, username: &str, host: &str) -> bool {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .any(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
    }

    pub fn create_user(
        &self,
        username: &str,
        host: &str,
        password: &str,
        grants: Vec<MysqlGrant>,
        if_not_exists: bool,
    ) -> Result<(), SqlErr> {
        let username = validate_username(username)?;
        let host = validate_host(host)?;
        let normalized_grants = normalize_grants(grants)?;

        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            if guard
                .iter()
                .any(|u| u.username == username && u.host.eq_ignore_ascii_case(&host))
            {
                if if_not_exists {
                    return Ok(());
                }
                return Err((
                    1396,
                    "HY000",
                    format!("Operation CREATE USER failed for '{username}'@'{host}'"),
                ));
            }
            guard.push(StoredUser {
                username,
                host,
                password_hash: hash_mysql_native_password(password),
                is_primary_admin: false,
                grants: normalized_grants,
            });
        }
        self.persist()
            .map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn alter_user_password(
        &self,
        username: &str,
        host: &str,
        new_password: &str,
        if_exists: bool,
    ) -> Result<(), SqlErr> {
        let mut found = false;
        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            for u in guard.iter_mut() {
                if u.username == username && u.host.eq_ignore_ascii_case(host) {
                    u.password_hash = hash_mysql_native_password(new_password);
                    found = true;
                    break;
                }
            }
        }
        if !found {
            if if_exists {
                return Ok(());
            }
            return Err((
                1396,
                "HY000",
                format!("Operation ALTER USER failed for '{username}'@'{host}'"),
            ));
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn update_user(
        &self,
        username: &str,
        host: &str,
        new_password: Option<&str>,
        grants: Option<Vec<MysqlGrant>>,
    ) -> Result<(), SqlErr> {
        let normalized_grants = match grants {
            Some(g) => Some(normalize_grants(g)?),
            None => None,
        };
        let mut found = false;
        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            for u in guard.iter_mut() {
                if u.username == username && u.host.eq_ignore_ascii_case(host) {
                    if let Some(pw) = new_password {
                        u.password_hash = hash_mysql_native_password(pw);
                    }
                    if let Some(ref g) = normalized_grants {
                        if !u.is_primary_admin {
                            u.grants = g.clone();
                        }
                    }
                    found = true;
                    break;
                }
            }
        }
        if !found {
            return Err((
                1396,
                "HY000",
                format!("User '{username}'@'{host}' tidak ditemukan"),
            ));
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn drop_user(&self, username: &str, host: &str, if_exists: bool) -> Result<(), SqlErr> {
        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            let Some(pos) = guard
                .iter()
                .position(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
            else {
                if if_exists {
                    return Ok(());
                }
                return Err((
                    1396,
                    "HY000",
                    format!("Operation DROP USER failed for '{username}'@'{host}'"),
                ));
            };
            if guard[pos].is_primary_admin {
                return Err((
                    1227,
                    "42000",
                    format!("Tidak dapat menghapus akun admin utama '{username}'@'{host}'"),
                ));
            }
            guard.remove(pos);
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn rename_user(
        &self,
        old_user: &str,
        old_host: &str,
        new_user: &str,
        new_host: &str,
    ) -> Result<(), SqlErr> {
        let new_user = validate_username(new_user)?;
        let new_host = validate_host(new_host)?;
        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            if guard
                .iter()
                .any(|u| u.username == new_user && u.host.eq_ignore_ascii_case(&new_host))
            {
                return Err((
                    1396,
                    "HY000",
                    format!("Operation RENAME USER failed for '{new_user}'@'{new_host}'"),
                ));
            }
            let Some(pos) = guard
                .iter()
                .position(|u| u.username == old_user && u.host.eq_ignore_ascii_case(old_host))
            else {
                return Err((
                    1396,
                    "HY000",
                    format!("Operation RENAME USER failed for '{old_user}'@'{old_host}'"),
                ));
            };
            if guard[pos].is_primary_admin {
                return Err((
                    1227,
                    "42000",
                    "Akun admin utama hanya bisa diubah lewat Pengaturan Server".into(),
                ));
            }
            guard[pos].username = new_user;
            guard[pos].host = new_host;
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn grant_privileges(
        &self,
        username: &str,
        host: &str,
        database: &str,
        table: &str,
        privileges: &[String],
        with_grant_option: bool,
        auto_create_password: Option<&str>,
    ) -> Result<(), SqlErr> {
        let username = validate_username(username)?;
        let host = validate_host(host)?;
        let db = normalize_scope_part(database)?;
        let tbl = normalize_scope_part(table)?;
        let canonical_privs = normalize_privilege_list(privileges)?;

        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            let idx = match guard
                .iter()
                .position(|u| u.username == username && u.host.eq_ignore_ascii_case(&host))
            {
                Some(i) => i,
                None => {
                    if let Some(pw) = auto_create_password {
                        guard.push(StoredUser {
                            username: username.clone(),
                            host: host.clone(),
                            password_hash: hash_mysql_native_password(pw),
                            is_primary_admin: false,
                            grants: Vec::new(),
                        });
                        guard.len() - 1
                    } else {
                        return Err((
                            1410,
                            "42000",
                            format!(
                                "You are not allowed to create a user with GRANT (user '{username}'@'{host}' does not exist)"
                            ),
                        ));
                    }
                }
            };

            let user = &mut guard[idx];
            if let Some(pw) = auto_create_password {
                if !user.is_primary_admin {
                    user.password_hash = hash_mysql_native_password(pw);
                }
            }

            if canonical_privs.is_empty() && !with_grant_option {
                // GRANT USAGE ON *.* -> no extra privileges needed
                return Ok(());
            }

            if let Some(existing) = user.grants.iter_mut().find(|g| {
                g.database.eq_ignore_ascii_case(&db) && g.table.eq_ignore_ascii_case(&tbl)
            }) {
                if canonical_privs.iter().any(|p| p == "ALL PRIVILEGES") {
                    existing.privileges = vec!["ALL PRIVILEGES".to_string()];
                } else if !existing.privileges.iter().any(|p| p == "ALL PRIVILEGES") {
                    let mut set: BTreeSet<String> = existing.privileges.iter().cloned().collect();
                    for p in &canonical_privs {
                        set.insert(p.clone());
                    }
                    existing.privileges = set.into_iter().collect();
                }
                if with_grant_option {
                    existing.with_grant_option = true;
                }
            } else {
                user.grants.push(MysqlGrant {
                    database: db,
                    table: tbl,
                    privileges: canonical_privs,
                    with_grant_option,
                });
            }
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn revoke_privileges(
        &self,
        username: &str,
        host: &str,
        database: &str,
        table: &str,
        privileges: &[String],
        revoke_all_scopes: bool,
    ) -> Result<(), SqlErr> {
        let db = normalize_scope_part(database)?;
        let tbl = normalize_scope_part(table)?;
        let canonical_privs = normalize_privilege_list(privileges)?;
        let revoke_all = canonical_privs.iter().any(|p| p == "ALL PRIVILEGES");
        let revoke_grant_option = privileges
            .iter()
            .any(|p| p.trim().eq_ignore_ascii_case("GRANT OPTION"));

        {
            let mut guard = self.users.write().unwrap_or_else(|e| e.into_inner());
            let Some(user) = guard
                .iter_mut()
                .find(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
            else {
                return Err((
                    1141,
                    "42000",
                    format!("There is no such grant defined for user '{username}' on host '{host}'"),
                ));
            };

            if user.is_primary_admin {
                return Err((
                    1227,
                    "42000",
                    "Tidak dapat mencabut hak akses akun admin utama".into(),
                ));
            }

            if revoke_all_scopes {
                user.grants.clear();
            } else {
                for g in user.grants.iter_mut() {
                    if !g.database.eq_ignore_ascii_case(&db) || !g.table.eq_ignore_ascii_case(&tbl)
                    {
                        continue;
                    }
                    if revoke_all {
                        g.privileges.clear();
                        if revoke_grant_option {
                            g.with_grant_option = false;
                        }
                    } else {
                        if g.privileges.iter().any(|p| p == "ALL PRIVILEGES") {
                            // Expand ALL PRIVILEGES so revoking one privilege leaves the rest
                            g.privileges = ALL_PRIVILEGE_NAMES
                                .iter()
                                .map(|s| (*s).to_string())
                                .collect();
                        }
                        g.privileges.retain(|p| !canonical_privs.contains(p));
                        if revoke_grant_option {
                            g.with_grant_option = false;
                        }
                    }
                }
                user.grants
                    .retain(|g| !g.privileges.is_empty() || g.with_grant_option);
            }
        }
        self.persist().map_err(|e| (1000, "HY000", e))?;
        Ok(())
    }

    pub fn is_admin(&self, username: &str, host: &str) -> bool {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .find(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
            .map(|u| {
                u.is_primary_admin
                    || u.grants.iter().any(|g| {
                        g.database == "*"
                            && g.table == "*"
                            && g.privileges.iter().any(|p| p == "ALL PRIVILEGES")
                    })
            })
            .unwrap_or(false)
    }

    pub fn has_privilege(
        &self,
        username: &str,
        host: &str,
        db: Option<&str>,
        table: Option<&str>,
        required: RequiredPrivilege,
    ) -> bool {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        let Some(user) = guard
            .iter()
            .find(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
        else {
            return false;
        };

        if user.is_primary_admin {
            return true;
        }

        for g in &user.grants {
            // Check database scope
            let db_matches = if g.database == "*" {
                true
            } else {
                match db {
                    Some(target_db) => g.database.eq_ignore_ascii_case(target_db),
                    None => false,
                }
            };
            if !db_matches {
                continue;
            }

            // Check table scope
            let tbl_matches = match required {
                RequiredPrivilege::AnyAccess => {
                    // For `USE db` / `SHOW DATABASES`, any grant on `db.*` or `db.any_tbl` allows seeing `db`.
                    match table {
                        None => true,
                        Some(target_tbl) => {
                            g.table == "*" || g.table.eq_ignore_ascii_case(target_tbl)
                        }
                    }
                }
                RequiredPrivilege::CreateUser => g.database == "*" && g.table == "*",
                _ => {
                    if g.table == "*" {
                        true
                    } else {
                        match table {
                            Some(target_tbl) => g.table.eq_ignore_ascii_case(target_tbl),
                            None => false,
                        }
                    }
                }
            };
            if !tbl_matches {
                continue;
            }

            match required {
                RequiredPrivilege::AnyAccess => {
                    if !g.privileges.is_empty() || g.with_grant_option {
                        return true;
                    }
                }
                RequiredPrivilege::GrantOption => {
                    if g.with_grant_option {
                        return true;
                    }
                }
                other => {
                    let needed = other.as_str();
                    if g.privileges
                        .iter()
                        .any(|p| p == "ALL PRIVILEGES" || p.eq_ignore_ascii_case(needed))
                    {
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn format_grants_for(&self, username: &str, host: &str) -> Result<Vec<String>, SqlErr> {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        let Some(user) = guard
            .iter()
            .find(|u| u.username == username && u.host.eq_ignore_ascii_case(host))
        else {
            return Err((
                1141,
                "42000",
                format!("There is no such grant defined for user '{username}' on host '{host}'"),
            ));
        };

        let mut lines = Vec::new();
        let has_global = user
            .grants
            .iter()
            .any(|g| g.database == "*" && g.table == "*");
        if !has_global {
            lines.push(format!(
                "GRANT USAGE ON *.* TO '{}'@'{}'",
                user.username, user.host
            ));
        }

        for g in &user.grants {
            let privs = if g.privileges.is_empty() {
                "USAGE".to_string()
            } else {
                g.privileges.join(", ")
            };
            let db_part = if g.database == "*" {
                "*".to_string()
            } else {
                format!("`{}`", g.database)
            };
            let tbl_part = if g.table == "*" {
                "*".to_string()
            } else {
                format!("`{}`", g.table)
            };
            let suffix = if g.with_grant_option {
                " WITH GRANT OPTION"
            } else {
                ""
            };
            lines.push(format!(
                "GRANT {privs} ON {db_part}.{tbl_part} TO '{}'@'{}'{suffix}",
                user.username, user.host
            ));
        }

        Ok(lines)
    }

    pub fn find_user_by_name_any_host(&self, username: &str) -> Option<(String, String)> {
        let guard = self.users.read().unwrap_or_else(|e| e.into_inner());
        guard
            .iter()
            .find(|u| u.username == username)
            .map(|u| (u.username.clone(), u.host.clone()))
    }
}

fn sync_primary_admin_vec(users: &mut Vec<StoredUser>, admin_user: &str, admin_password: &str) {
    let username = if admin_user.trim().is_empty() {
        "root".to_string()
    } else {
        admin_user.trim().to_string()
    };
    let password_hash = hash_mysql_native_password(admin_password);
    let admin_grants = vec![MysqlGrant {
        database: "*".to_string(),
        table: "*".to_string(),
        privileges: vec!["ALL PRIVILEGES".to_string()],
        with_grant_option: true,
    }];

    if let Some(existing) = users.iter_mut().find(|u| u.is_primary_admin) {
        existing.username = username;
        existing.host = "%".to_string();
        existing.password_hash = password_hash;
        existing.grants = admin_grants;
    } else if let Some(existing) = users
        .iter_mut()
        .find(|u| u.username == username && (u.host == "%" || u.host.eq_ignore_ascii_case("localhost")))
    {
        existing.is_primary_admin = true;
        existing.host = "%".to_string();
        existing.password_hash = password_hash;
        existing.grants = admin_grants;
    } else {
        users.insert(
            0,
            StoredUser {
                username,
                host: "%".to_string(),
                password_hash,
                is_primary_admin: true,
                grants: admin_grants,
            },
        );
    }
}

pub fn hash_mysql_native_password(password: &str) -> String {
    if password.is_empty() {
        return String::new();
    }
    let stage1 = sha1_digest(password.as_bytes());
    let stage2 = sha1_digest(&stage1);
    stage2.iter().map(|b| format!("{b:02x}")).collect()
}

fn decode_hex_20(hex: &str) -> Option<[u8; 20]> {
    if hex.len() != 40 {
        return None;
    }
    let mut out = [0u8; 20];
    for i in 0..20 {
        out[i] = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

fn constant_time_eq_20(a: &[u8; 20], b: &[u8; 20]) -> bool {
    let mut diff = 0u8;
    for i in 0..20 {
        diff |= a[i] ^ b[i];
    }
    diff == 0
}

/// Returns specificity score if `pattern` matches `peer_ip`, or `None` if it doesn't match.
/// Higher score = higher precedence (exact host > wildcard IP > `%`).
pub fn host_match_specificity(pattern: &str, peer_ip: IpAddr) -> Option<u8> {
    let pat = pattern.trim();
    if pat.is_empty() || pat == "%" {
        return Some(1);
    }
    let ip_str = peer_ip.to_string();
    if pat.eq_ignore_ascii_case("localhost") || pat == "127.0.0.1" || pat == "::1" {
        return if peer_ip.is_loopback() { Some(3) } else { None };
    }
    if pat.eq_ignore_ascii_case(&ip_str) {
        return Some(3);
    }
    if pat.contains('%') || pat.contains('_') {
        return if sql_like_match(&ip_str, pat) {
            Some(2)
        } else {
            None
        };
    }
    None
}

fn validate_username(raw: &str) -> Result<String, SqlErr> {
    let u = raw.trim();
    if u.is_empty() || u.len() > 64 {
        return Err((
            1470,
            "HY000",
            format!("Username '{u}' tidak valid (1-64 karakter)"),
        ));
    }
    if u.contains('\'') || u.contains('"') || u.contains('`') || u.contains('\0') {
        return Err((
            1470,
            "HY000",
            format!("Username '{u}' mengandung karakter tidak diizinkan"),
        ));
    }
    Ok(u.to_string())
}

fn validate_host(raw: &str) -> Result<String, SqlErr> {
    let h = raw.trim();
    if h.is_empty() {
        return Ok("%".to_string());
    }
    if h.len() > 255 || h.contains('\'') || h.contains('"') || h.contains('`') || h.contains('\0') {
        return Err((1470, "HY000", format!("Host '{h}' tidak valid")));
    }
    Ok(h.to_string())
}

fn normalize_scope_part(raw: &str) -> Result<String, SqlErr> {
    let cleaned = raw
        .trim()
        .trim_matches('`')
        .trim_matches('"')
        .trim_matches('\'');
    if cleaned.is_empty() || cleaned == "*" {
        return Ok("*".to_string());
    }
    if cleaned.len() > 64
        || !cleaned
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err((1102, "42000", format!("Invalid scope identifier '{cleaned}'")));
    }
    Ok(cleaned.to_string())
}

fn normalize_privilege_list(privileges: &[String]) -> Result<Vec<String>, SqlErr> {
    let mut set = BTreeSet::new();
    for raw in privileges {
        let up = raw
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_uppercase();
        if up.is_empty() || up == "USAGE" || up == "GRANT OPTION" {
            continue;
        }
        if up == "ALL" || up == "ALL PRIVILEGES" {
            return Ok(vec!["ALL PRIVILEGES".to_string()]);
        }
        if ALL_PRIVILEGE_NAMES.contains(&up.as_str()) {
            set.insert(up);
        } else {
            return Err((
                1064,
                "42000",
                format!("Unsupported privilege '{raw}'"),
            ));
        }
    }
    Ok(set.into_iter().collect())
}

fn normalize_grants(grants: Vec<MysqlGrant>) -> Result<Vec<MysqlGrant>, SqlErr> {
    let mut out = Vec::new();
    for g in grants {
        let db = normalize_scope_part(&g.database)?;
        let tbl = normalize_scope_part(&g.table)?;
        let privs = normalize_privilege_list(&g.privileges)?;
        if privs.is_empty() && !g.with_grant_option {
            continue;
        }
        out.push(MysqlGrant {
            database: db,
            table: tbl,
            privileges: privs,
            with_grant_option: g.with_grant_option,
        });
    }
    Ok(out)
}

// ============================================================================
// SQL DCL Parser (CREATE USER, ALTER USER, DROP USER, RENAME USER, SET PASSWORD,
// GRANT, REVOKE, SHOW GRANTS)
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DclCommand {
    CreateUser {
        if_not_exists: bool,
        username: String,
        host: String,
        password: String,
    },
    AlterUser {
        if_exists: bool,
        username: String,
        host: String,
        password: String,
    },
    SetPassword {
        target: Option<(String, String)>,
        password: String,
    },
    DropUser {
        if_exists: bool,
        users: Vec<(String, String)>,
    },
    RenameUser {
        old_user: String,
        old_host: String,
        new_user: String,
        new_host: String,
    },
    Grant {
        privileges: Vec<String>,
        database: String,
        table: String,
        username: String,
        host: String,
        identified_by: Option<String>,
        with_grant_option: bool,
    },
    Revoke {
        privileges: Vec<String>,
        database: String,
        table: String,
        username: String,
        host: String,
        all_scopes: bool,
    },
    ShowGrants {
        target: Option<(String, String)>,
    },
}

#[derive(Debug, Clone)]
enum DclToken {
    Word(String),
    Quoted(String),
    Symbol(char),
}

fn tokenize_dcl(sql: &str) -> Vec<DclToken> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = sql.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c == '\'' || c == '"' || c == '`' {
            let quote = c;
            i += 1;
            let mut val = String::new();
            while i < chars.len() {
                if chars[i] == '\\' && i + 1 < chars.len() && quote != '`' {
                    val.push(chars[i + 1]);
                    i += 2;
                    continue;
                }
                if chars[i] == quote {
                    if i + 1 < chars.len() && chars[i + 1] == quote {
                        val.push(quote);
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                val.push(chars[i]);
                i += 1;
            }
            tokens.push(DclToken::Quoted(val));
            continue;
        }
        if matches!(c, '@' | '.' | ',' | '*' | '=' | '(' | ')' | ';') {
            tokens.push(DclToken::Symbol(c));
            i += 1;
            continue;
        }
        let start = i;
        while i < chars.len()
            && !chars[i].is_whitespace()
            && !matches!(
                chars[i],
                '\'' | '"' | '`' | '@' | '.' | ',' | '*' | '=' | '(' | ')' | ';'
            )
        {
            i += 1;
        }
        let word: String = chars[start..i].iter().collect();
        tokens.push(DclToken::Word(word));
    }
    tokens
}

fn tok_is_word(tokens: &[DclToken], idx: usize, expected: &str) -> bool {
    matches!(tokens.get(idx), Some(DclToken::Word(w)) if w.eq_ignore_ascii_case(expected))
}

fn tok_is_sym(tokens: &[DclToken], idx: usize, expected: char) -> bool {
    matches!(tokens.get(idx), Some(DclToken::Symbol(c)) if *c == expected)
}

fn tok_str(tokens: &[DclToken], idx: usize) -> Option<&str> {
    match tokens.get(idx) {
        Some(DclToken::Word(s)) | Some(DclToken::Quoted(s)) => Some(s.as_str()),
        Some(DclToken::Symbol('*')) => Some("*"),
        _ => None,
    }
}

fn parse_user_host(tokens: &[DclToken], pos: &mut usize) -> Result<(String, String), SqlErr> {
    let Some(user) = tok_str(tokens, *pos) else {
        return Err((1064, "42000", "Expected username in SQL user statement".into()));
    };
    let username = user.to_string();
    *pos += 1;
    let host = if tok_is_sym(tokens, *pos, '@') {
        *pos += 1;
        let Some(h) = tok_str(tokens, *pos) else {
            return Err((1064, "42000", "Expected host after '@' in SQL user statement".into()));
        };
        *pos += 1;
        h.to_string()
    } else {
        "%".to_string()
    };
    Ok((username, host))
}

fn parse_identified_by(tokens: &[DclToken], pos: &mut usize) -> Option<String> {
    if !tok_is_word(tokens, *pos, "IDENTIFIED") {
        return None;
    }
    let mut i = *pos + 1;
    // Skip optional `WITH <plugin_name>`
    if tok_is_word(tokens, i, "WITH") {
        i += 2;
    }
    if tok_is_word(tokens, i, "BY") {
        i += 1;
        if let Some(pw) = tok_str(tokens, i) {
            *pos = i + 1;
            return Some(pw.to_string());
        }
    }
    None
}

pub fn try_parse_dcl(sql: &str) -> Result<Option<DclCommand>, SqlErr> {
    let tokens = tokenize_dcl(sql);
    if tokens.is_empty() {
        return Ok(None);
    }

    // CREATE USER
    if tok_is_word(&tokens, 0, "CREATE") && tok_is_word(&tokens, 1, "USER") {
        let mut pos = 2usize;
        let mut if_not_exists = false;
        if tok_is_word(&tokens, pos, "IF")
            && tok_is_word(&tokens, pos + 1, "NOT")
            && tok_is_word(&tokens, pos + 2, "EXISTS")
        {
            if_not_exists = true;
            pos += 3;
        }
        let (username, host) = parse_user_host(&tokens, &mut pos)?;
        let password = parse_identified_by(&tokens, &mut pos).unwrap_or_default();
        return Ok(Some(DclCommand::CreateUser {
            if_not_exists,
            username,
            host,
            password,
        }));
    }

    // ALTER USER
    if tok_is_word(&tokens, 0, "ALTER") && tok_is_word(&tokens, 1, "USER") {
        let mut pos = 2usize;
        let mut if_exists = false;
        if tok_is_word(&tokens, pos, "IF") && tok_is_word(&tokens, pos + 1, "EXISTS") {
            if_exists = true;
            pos += 2;
        }
        let (username, host) = parse_user_host(&tokens, &mut pos)?;
        let password = parse_identified_by(&tokens, &mut pos).ok_or_else(|| {
            (
                1064,
                "42000",
                "Expected IDENTIFIED BY '...' in ALTER USER".to_string(),
            )
        })?;
        return Ok(Some(DclCommand::AlterUser {
            if_exists,
            username,
            host,
            password,
        }));
    }

    // SET PASSWORD [FOR 'u'@'h'] = 'pass' | PASSWORD('pass')
    if tok_is_word(&tokens, 0, "SET") && tok_is_word(&tokens, 1, "PASSWORD") {
        let mut pos = 2usize;
        let target = if tok_is_word(&tokens, pos, "FOR") {
            pos += 1;
            Some(parse_user_host(&tokens, &mut pos)?)
        } else {
            None
        };
        if !tok_is_sym(&tokens, pos, '=') {
            return Err((1064, "42000", "Expected '=' in SET PASSWORD".into()));
        }
        pos += 1;
        let password = if tok_is_word(&tokens, pos, "PASSWORD")
            && tok_is_sym(&tokens, pos + 1, '(')
        {
            let pw = tok_str(&tokens, pos + 2).unwrap_or_default().to_string();
            pw
        } else {
            tok_str(&tokens, pos)
                .ok_or_else(|| (1064, "42000", "Expected password string in SET PASSWORD".into()))?
                .to_string()
        };
        return Ok(Some(DclCommand::SetPassword { target, password }));
    }

    // DROP USER [IF EXISTS] 'u'@'h' [, ...]
    if tok_is_word(&tokens, 0, "DROP") && tok_is_word(&tokens, 1, "USER") {
        let mut pos = 2usize;
        let mut if_exists = false;
        if tok_is_word(&tokens, pos, "IF") && tok_is_word(&tokens, pos + 1, "EXISTS") {
            if_exists = true;
            pos += 2;
        }
        let mut users = Vec::new();
        loop {
            users.push(parse_user_host(&tokens, &mut pos)?);
            if tok_is_sym(&tokens, pos, ',') {
                pos += 1;
            } else {
                break;
            }
        }
        return Ok(Some(DclCommand::DropUser { if_exists, users }));
    }

    // RENAME USER 'old'@'h' TO 'new'@'h'
    if tok_is_word(&tokens, 0, "RENAME") && tok_is_word(&tokens, 1, "USER") {
        let mut pos = 2usize;
        let (old_user, old_host) = parse_user_host(&tokens, &mut pos)?;
        if !tok_is_word(&tokens, pos, "TO") {
            return Err((1064, "42000", "Expected TO in RENAME USER".into()));
        }
        pos += 1;
        let (new_user, new_host) = parse_user_host(&tokens, &mut pos)?;
        return Ok(Some(DclCommand::RenameUser {
            old_user,
            old_host,
            new_user,
            new_host,
        }));
    }

    // GRANT <privs> ON <db>.<tbl> TO 'u'@'h' [IDENTIFIED BY 'p'] [WITH GRANT OPTION]
    if tok_is_word(&tokens, 0, "GRANT") {
        let mut pos = 1usize;
        let privileges = parse_privilege_clause(&tokens, &mut pos, "ON")?;
        if !tok_is_word(&tokens, pos, "ON") {
            return Err((1064, "42000", "Expected ON in GRANT statement".into()));
        }
        pos += 1;
        let (database, table) = parse_scope(&tokens, &mut pos)?;
        if !tok_is_word(&tokens, pos, "TO") {
            return Err((1064, "42000", "Expected TO in GRANT statement".into()));
        }
        pos += 1;
        let (username, host) = parse_user_host(&tokens, &mut pos)?;
        let identified_by = parse_identified_by(&tokens, &mut pos);
        let with_grant_option = tok_is_word(&tokens, pos, "WITH")
            && tok_is_word(&tokens, pos + 1, "GRANT")
            && tok_is_word(&tokens, pos + 2, "OPTION");
        return Ok(Some(DclCommand::Grant {
            privileges,
            database,
            table,
            username,
            host,
            identified_by,
            with_grant_option,
        }));
    }

    // REVOKE <privs> ON <db>.<tbl> FROM 'u'@'h'
    // or REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'u'@'h'
    if tok_is_word(&tokens, 0, "REVOKE") {
        let mut pos = 1usize;
        let has_on = (pos..tokens.len()).any(|i| tok_is_word(&tokens, i, "ON"));
        if !has_on {
            let privileges = parse_privilege_clause(&tokens, &mut pos, "FROM")?;
            if !tok_is_word(&tokens, pos, "FROM") {
                return Err((1064, "42000", "Expected FROM in REVOKE statement".into()));
            }
            pos += 1;
            let (username, host) = parse_user_host(&tokens, &mut pos)?;
            return Ok(Some(DclCommand::Revoke {
                privileges,
                database: "*".to_string(),
                table: "*".to_string(),
                username,
                host,
                all_scopes: true,
            }));
        }
        let privileges = parse_privilege_clause(&tokens, &mut pos, "ON")?;
        if !tok_is_word(&tokens, pos, "ON") {
            return Err((1064, "42000", "Expected ON in REVOKE statement".into()));
        }
        pos += 1;
        let (database, table) = parse_scope(&tokens, &mut pos)?;
        if !tok_is_word(&tokens, pos, "FROM") {
            return Err((1064, "42000", "Expected FROM in REVOKE statement".into()));
        }
        pos += 1;
        let (username, host) = parse_user_host(&tokens, &mut pos)?;
        return Ok(Some(DclCommand::Revoke {
            privileges,
            database,
            table,
            username,
            host,
            all_scopes: false,
        }));
    }

    // SHOW GRANTS [FOR 'u'@'h' | FOR CURRENT_USER()]
    if tok_is_word(&tokens, 0, "SHOW") && tok_is_word(&tokens, 1, "GRANTS") {
        let mut pos = 2usize;
        let target = if tok_is_word(&tokens, pos, "FOR") {
            pos += 1;
            if tok_is_word(&tokens, pos, "CURRENT_USER") {
                None
            } else {
                Some(parse_user_host(&tokens, &mut pos)?)
            }
        } else {
            None
        };
        return Ok(Some(DclCommand::ShowGrants { target }));
    }

    Ok(None)
}

fn parse_privilege_clause(
    tokens: &[DclToken],
    pos: &mut usize,
    stop_kw: &str,
) -> Result<Vec<String>, SqlErr> {
    let mut list = Vec::new();
    let mut current = Vec::new();
    while *pos < tokens.len() && !tok_is_word(tokens, *pos, stop_kw) {
        if tok_is_sym(tokens, *pos, ',') {
            if !current.is_empty() {
                list.push(current.join(" "));
                current.clear();
            }
            *pos += 1;
            continue;
        }
        if let Some(w) = tok_str(tokens, *pos) {
            current.push(w.to_string());
        }
        *pos += 1;
    }
    if !current.is_empty() {
        list.push(current.join(" "));
    }
    if list.is_empty() {
        return Err((1064, "42000", "Expected privilege list in GRANT/REVOKE".into()));
    }
    Ok(list)
}

fn parse_scope(tokens: &[DclToken], pos: &mut usize) -> Result<(String, String), SqlErr> {
    let Some(first) = tok_str(tokens, *pos) else {
        return Err((1064, "42000", "Expected database.table scope".into()));
    };
    *pos += 1;
    if tok_is_sym(tokens, *pos, '.') {
        *pos += 1;
        let Some(second) = tok_str(tokens, *pos) else {
            return Err((1064, "42000", "Expected table name after '.' in scope".into()));
        };
        *pos += 1;
        Ok((first.to_string(), second.to_string()))
    } else {
        // Single scope like `*` -> `*.*` or `db` -> `db.*`
        Ok((first.to_string(), "*".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    #[test]
    fn parses_mysql_dcl_statements() {
        assert_eq!(
            try_parse_dcl("CREATE USER IF NOT EXISTS 'siswa1'@'localhost' IDENTIFIED BY 'pass123'").unwrap(),
            Some(DclCommand::CreateUser {
                if_not_exists: true,
                username: "siswa1".into(),
                host: "localhost".into(),
                password: "pass123".into(),
            })
        );

        assert_eq!(
            try_parse_dcl("GRANT SELECT, INSERT ON `db_kelas`.* TO 'siswa1'@'%' WITH GRANT OPTION").unwrap(),
            Some(DclCommand::Grant {
                privileges: vec!["SELECT".into(), "INSERT".into()],
                database: "db_kelas".into(),
                table: "*".into(),
                username: "siswa1".into(),
                host: "%".into(),
                identified_by: None,
                with_grant_option: true,
            })
        );

        assert_eq!(
            try_parse_dcl("REVOKE INSERT ON db_kelas.* FROM 'siswa1'@'%'").unwrap(),
            Some(DclCommand::Revoke {
                privileges: vec!["INSERT".into()],
                database: "db_kelas".into(),
                table: "*".into(),
                username: "siswa1".into(),
                host: "%".into(),
                all_scopes: false,
            })
        );

        assert_eq!(
            try_parse_dcl("SHOW GRANTS FOR 'siswa1'@'localhost'").unwrap(),
            Some(DclCommand::ShowGrants {
                target: Some(("siswa1".into(), "localhost".into())),
            })
        );
    }

    #[test]
    fn host_matching_respects_specificity() {
        let local = IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1));
        let lan = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 25));
        let other = IpAddr::V4(Ipv4Addr::new(10, 0, 0, 5));

        assert_eq!(host_match_specificity("localhost", local), Some(3));
        assert_eq!(host_match_specificity("localhost", lan), None);
        assert_eq!(host_match_specificity("192.168.1.%", lan), Some(2));
        assert_eq!(host_match_specificity("192.168.1.%", other), None);
        assert_eq!(host_match_specificity("%", other), Some(1));
    }
}
