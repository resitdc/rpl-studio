use std::collections::HashMap;
use std::io;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::features::mysql_server::models::{MysqlQueryLogEntry, DEFAULT_MYSQL_VERSION};
use crate::features::mysql_server::sql_engine::{
    CellValue, ColumnMeta, ColumnType, QueryOutcome, SqlEngine,
};
use crate::features::mysql_server::users::UserStore;

// MySQL capability flags
const CLIENT_LONG_PASSWORD: u32 = 0x0000_0001;
const CLIENT_FOUND_ROWS: u32 = 0x0000_0002;
const CLIENT_LONG_FLAG: u32 = 0x0000_0004;
const CLIENT_CONNECT_WITH_DB: u32 = 0x0000_0008;
const CLIENT_PROTOCOL_41: u32 = 0x0000_0200;
const CLIENT_TRANSACTIONS: u32 = 0x0000_2000;
const CLIENT_SECURE_CONNECTION: u32 = 0x0000_8000;
const CLIENT_MULTI_RESULTS: u32 = 0x0002_0000;
const CLIENT_PS_MULTI_RESULTS: u32 = 0x0004_0000;
const CLIENT_PLUGIN_AUTH: u32 = 0x0008_0000;
const CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA: u32 = 0x0020_0000;
const CLIENT_DEPRECATE_EOF: u32 = 0x0100_0000;

const SERVER_STATUS_AUTOCOMMIT: u16 = 0x0002;
const CHARSET_UTF8MB4_GENERAL_CI: u8 = 45;

// MySQL command codes
const COM_QUIT: u8 = 0x01;
const COM_INIT_DB: u8 = 0x02;
const COM_QUERY: u8 = 0x03;
const COM_FIELD_LIST: u8 = 0x04;
const COM_PING: u8 = 0x0E;
const COM_STMT_PREPARE: u8 = 0x16;
const COM_STMT_EXECUTE: u8 = 0x17;
const COM_STMT_CLOSE: u8 = 0x19;
const COM_STMT_RESET: u8 = 0x1A;
const COM_RESET_CONNECTION: u8 = 0x1F;

// MySQL binary field types
const MYSQL_TYPE_TINY: u8 = 0x01;
const MYSQL_TYPE_SHORT: u8 = 0x02;
const MYSQL_TYPE_LONG: u8 = 0x03;
const MYSQL_TYPE_FLOAT: u8 = 0x04;
const MYSQL_TYPE_DOUBLE: u8 = 0x05;
const MYSQL_TYPE_NULL: u8 = 0x06;
const MYSQL_TYPE_TIMESTAMP: u8 = 0x07;
const MYSQL_TYPE_LONGLONG: u8 = 0x08;
const MYSQL_TYPE_INT24: u8 = 0x09;
const MYSQL_TYPE_DATE: u8 = 0x0A;
const MYSQL_TYPE_TIME: u8 = 0x0B;
const MYSQL_TYPE_DATETIME: u8 = 0x0C;
const MYSQL_TYPE_YEAR: u8 = 0x0D;
const MYSQL_TYPE_VARCHAR: u8 = 0x0F;
const MYSQL_TYPE_NEWDECIMAL: u8 = 0xF6;
const MYSQL_TYPE_TINY_BLOB: u8 = 0xF9;
const MYSQL_TYPE_MEDIUM_BLOB: u8 = 0xFA;
const MYSQL_TYPE_LONG_BLOB: u8 = 0xFB;
const MYSQL_TYPE_BLOB: u8 = 0xFC;
const MYSQL_TYPE_VAR_STRING: u8 = 0xFD;
const MYSQL_TYPE_STRING: u8 = 0xFE;

pub type QueryLogCallback = Arc<dyn Fn(MysqlQueryLogEntry) + Send + Sync>;
pub type UsersChangedCallback = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone)]
pub struct ConnectionContext {
    pub data_dir: PathBuf,
    pub user_store: Arc<UserStore>,
    pub active_connections: Arc<AtomicUsize>,
    pub log_seq: Arc<AtomicU64>,
    pub on_query_log: QueryLogCallback,
    pub on_users_changed: UsersChangedCallback,
}

#[derive(Debug, Clone)]
struct PreparedStatement {
    sql: String,
    num_params: usize,
    param_types: Vec<(u8, bool)>,
}

/// Pure-Rust RFC 3174 SHA-1 used exclusively for MySQL `mysql_native_password` handshake auth.
pub fn sha1_digest(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x6745_2301;
    let mut h1: u32 = 0xEFCD_AB89;
    let mut h2: u32 = 0x98BA_DCFE;
    let mut h3: u32 = 0x1032_5476;
    let mut h4: u32 = 0xC3D2_E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 80];
    for chunk in padded.chunks_exact(64) {
        for (i, word) in w.iter_mut().take(16).enumerate() {
            let off = i * 4;
            *word = u32::from_be_bytes([
                chunk[off],
                chunk[off + 1],
                chunk[off + 2],
                chunk[off + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A82_7999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9_EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1B_BCDC),
                _ => (b ^ c ^ d, 0xCA62_C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

#[allow(dead_code)]
pub fn mysql_native_password_token(password: &str, scramble: &[u8; 20]) -> Vec<u8> {
    if password.is_empty() {
        return Vec::new();
    }
    let stage1 = sha1_digest(password.as_bytes());
    let stage2 = sha1_digest(&stage1);
    let mut combined = [0u8; 40];
    combined[..20].copy_from_slice(scramble);
    combined[20..].copy_from_slice(&stage2);
    let stage3 = sha1_digest(&combined);
    let mut out = vec![0u8; 20];
    for i in 0..20 {
        out[i] = stage1[i] ^ stage3[i];
    }
    out
}

fn generate_scramble(conn_id: u32) -> [u8; 20] {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut seed = [0u8; 24];
    seed[..16].copy_from_slice(&nanos.to_le_bytes());
    seed[16..20].copy_from_slice(&conn_id.to_le_bytes());
    seed[20..24].copy_from_slice(b"RPL!");
    let hash = sha1_digest(&seed);
    let mut scramble = [0u8; 20];
    // Keep scramble bytes in printable ASCII [0x21..=0x7E] (never 0x00)
    for (i, b) in hash.iter().enumerate() {
        scramble[i] = 0x21 + (*b % 93);
    }
    scramble
}

fn put_lenenc_int(buf: &mut Vec<u8>, val: u64) {
    if val < 251 {
        buf.push(val as u8);
    } else if val < (1 << 16) {
        buf.push(0xFC);
        buf.extend_from_slice(&(val as u16).to_le_bytes());
    } else if val < (1 << 24) {
        buf.push(0xFD);
        let b = (val as u32).to_le_bytes();
        buf.extend_from_slice(&b[..3]);
    } else {
        buf.push(0xFE);
        buf.extend_from_slice(&val.to_le_bytes());
    }
}

fn put_lenenc_str(buf: &mut Vec<u8>, s: &[u8]) {
    put_lenenc_int(buf, s.len() as u64);
    buf.extend_from_slice(s);
}

fn read_lenenc_int(slice: &[u8], pos: &mut usize) -> io::Result<u64> {
    if *pos >= slice.len() {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "unexpected EOF reading lenenc int",
        ));
    }
    let first = slice[*pos];
    *pos += 1;
    match first {
        0..=250 => Ok(first as u64),
        0xFC => {
            if *pos + 2 > slice.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "EOF u16"));
            }
            let v = u16::from_le_bytes([slice[*pos], slice[*pos + 1]]) as u64;
            *pos += 2;
            Ok(v)
        }
        0xFD => {
            if *pos + 3 > slice.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "EOF u24"));
            }
            let v =
                u32::from_le_bytes([slice[*pos], slice[*pos + 1], slice[*pos + 2], 0]) as u64;
            *pos += 3;
            Ok(v)
        }
        0xFE => {
            if *pos + 8 > slice.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "EOF u64"));
            }
            let mut arr = [0u8; 8];
            arr.copy_from_slice(&slice[*pos..*pos + 8]);
            *pos += 8;
            Ok(u64::from_le_bytes(arr))
        }
        _ => Ok(0),
    }
}

fn read_nul_str(slice: &[u8], pos: &mut usize) -> String {
    if *pos >= slice.len() {
        return String::new();
    }
    let start = *pos;
    while *pos < slice.len() && slice[*pos] != 0 {
        *pos += 1;
    }
    let s = String::from_utf8_lossy(&slice[start..*pos]).to_string();
    if *pos < slice.len() && slice[*pos] == 0 {
        *pos += 1;
    }
    s
}

async fn read_packet(stream: &mut TcpStream) -> io::Result<(u8, Vec<u8>)> {
    let mut full = Vec::new();
    let mut seq;
    loop {
        let mut header = [0u8; 4];
        stream.read_exact(&mut header).await?;
        let len =
            (header[0] as usize) | ((header[1] as usize) << 8) | ((header[2] as usize) << 16);
        seq = header[3];
        let mut chunk = vec![0u8; len];
        if len > 0 {
            stream.read_exact(&mut chunk).await?;
        }
        full.extend_from_slice(&chunk);
        if len < 0xFF_FFFF {
            break;
        }
    }
    Ok((seq, full))
}

async fn write_packet(stream: &mut TcpStream, seq: &mut u8, payload: &[u8]) -> io::Result<()> {
    let mut offset = 0usize;
    loop {
        let chunk_len = (payload.len() - offset).min(0xFF_FFFF);
        let header = [
            (chunk_len & 0xFF) as u8,
            ((chunk_len >> 8) & 0xFF) as u8,
            ((chunk_len >> 16) & 0xFF) as u8,
            *seq,
        ];
        *seq = seq.wrapping_add(1);
        stream.write_all(&header).await?;
        if chunk_len > 0 {
            stream
                .write_all(&payload[offset..offset + chunk_len])
                .await?;
        }
        offset += chunk_len;
        if chunk_len < 0xFF_FFFF {
            break;
        }
    }
    Ok(())
}

fn build_handshake_v10(conn_id: u32, scramble: &[u8; 20]) -> Vec<u8> {
    let caps: u32 = CLIENT_LONG_PASSWORD
        | CLIENT_FOUND_ROWS
        | CLIENT_LONG_FLAG
        | CLIENT_CONNECT_WITH_DB
        | CLIENT_PROTOCOL_41
        | CLIENT_TRANSACTIONS
        | CLIENT_SECURE_CONNECTION
        | CLIENT_MULTI_RESULTS
        | CLIENT_PS_MULTI_RESULTS
        | CLIENT_PLUGIN_AUTH
        | CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA
        | CLIENT_DEPRECATE_EOF;

    let mut pkt = Vec::with_capacity(96);
    pkt.push(0x0A); // protocol version 10
    pkt.extend_from_slice(DEFAULT_MYSQL_VERSION.as_bytes());
    pkt.push(0x00);
    pkt.extend_from_slice(&conn_id.to_le_bytes());
    pkt.extend_from_slice(&scramble[..8]);
    pkt.push(0x00);
    pkt.extend_from_slice(&((caps & 0xFFFF) as u16).to_le_bytes());
    pkt.push(CHARSET_UTF8MB4_GENERAL_CI);
    pkt.extend_from_slice(&SERVER_STATUS_AUTOCOMMIT.to_le_bytes());
    pkt.extend_from_slice(&(((caps >> 16) & 0xFFFF) as u16).to_le_bytes());
    pkt.push(21); // auth plugin data len (20 + NUL)
    pkt.extend_from_slice(&[0u8; 10]);
    pkt.extend_from_slice(&scramble[8..20]);
    pkt.push(0x00);
    pkt.extend_from_slice(b"mysql_native_password\0");
    pkt
}

fn build_ok_packet(affected_rows: u64, last_insert_id: u64, is_eof_marker: bool) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(16);
    pkt.push(if is_eof_marker { 0xFE } else { 0x00 });
    put_lenenc_int(&mut pkt, affected_rows);
    put_lenenc_int(&mut pkt, last_insert_id);
    pkt.extend_from_slice(&SERVER_STATUS_AUTOCOMMIT.to_le_bytes());
    pkt.extend_from_slice(&0u16.to_le_bytes()); // warnings
    pkt
}

fn build_eof_packet() -> Vec<u8> {
    let mut pkt = Vec::with_capacity(5);
    pkt.push(0xFE);
    pkt.extend_from_slice(&0u16.to_le_bytes()); // warnings
    pkt.extend_from_slice(&SERVER_STATUS_AUTOCOMMIT.to_le_bytes());
    pkt
}

fn build_err_packet(code: u16, sql_state: &str, message: &str) -> Vec<u8> {
    let mut pkt = Vec::with_capacity(16 + message.len());
    pkt.push(0xFF);
    pkt.extend_from_slice(&code.to_le_bytes());
    pkt.push(b'#');
    let state_bytes = sql_state.as_bytes();
    for i in 0..5 {
        pkt.push(*state_bytes.get(i).unwrap_or(&b'0'));
    }
    pkt.extend_from_slice(message.as_bytes());
    pkt
}

fn column_type_to_wire(col_type: ColumnType) -> (u8, u32, u8) {
    match col_type {
        ColumnType::Integer => (MYSQL_TYPE_LONGLONG, 20, 0),
        ColumnType::Float => (MYSQL_TYPE_DOUBLE, 22, 31),
        ColumnType::Text => (MYSQL_TYPE_VAR_STRING, 65535, 0),
    }
}

fn build_column_def(schema: &str, table: &str, col: &ColumnMeta) -> Vec<u8> {
    let (wire_type, col_len, decimals) = column_type_to_wire(col.col_type);
    let mut pkt = Vec::with_capacity(64);
    put_lenenc_str(&mut pkt, b"def");
    put_lenenc_str(&mut pkt, schema.as_bytes());
    put_lenenc_str(&mut pkt, table.as_bytes());
    put_lenenc_str(&mut pkt, table.as_bytes());
    put_lenenc_str(&mut pkt, col.name.as_bytes());
    put_lenenc_str(&mut pkt, col.name.as_bytes());
    pkt.push(0x0C); // length of fixed-length fields
    pkt.extend_from_slice(&(CHARSET_UTF8MB4_GENERAL_CI as u16).to_le_bytes());
    pkt.extend_from_slice(&col_len.to_le_bytes());
    pkt.push(wire_type);
    pkt.extend_from_slice(&0u16.to_le_bytes()); // flags
    pkt.push(decimals);
    pkt.extend_from_slice(&0u16.to_le_bytes()); // filler
    pkt
}

async fn write_text_resultset(
    stream: &mut TcpStream,
    seq: &mut u8,
    schema: &str,
    columns: &[ColumnMeta],
    rows: &[Vec<CellValue>],
    deprecate_eof: bool,
) -> io::Result<()> {
    let mut count_pkt = Vec::new();
    put_lenenc_int(&mut count_pkt, columns.len() as u64);
    write_packet(stream, seq, &count_pkt).await?;

    for col in columns {
        let def = build_column_def(schema, "", col);
        write_packet(stream, seq, &def).await?;
    }

    if !deprecate_eof {
        write_packet(stream, seq, &build_eof_packet()).await?;
    }

    for row in rows {
        let mut row_pkt = Vec::new();
        for cell in row {
            match cell {
                CellValue::Null => row_pkt.push(0xFB),
                CellValue::Integer(i) => put_lenenc_str(&mut row_pkt, i.to_string().as_bytes()),
                CellValue::Float(f) => put_lenenc_str(&mut row_pkt, f.to_string().as_bytes()),
                CellValue::Text(s) => put_lenenc_str(&mut row_pkt, s.as_bytes()),
                CellValue::Bytes(b) => put_lenenc_str(&mut row_pkt, b),
            }
        }
        write_packet(stream, seq, &row_pkt).await?;
    }

    if deprecate_eof {
        write_packet(stream, seq, &build_ok_packet(0, 0, true)).await?;
    } else {
        write_packet(stream, seq, &build_eof_packet()).await?;
    }
    Ok(())
}

async fn write_binary_resultset(
    stream: &mut TcpStream,
    seq: &mut u8,
    schema: &str,
    columns: &[ColumnMeta],
    rows: &[Vec<CellValue>],
    deprecate_eof: bool,
) -> io::Result<()> {
    let mut count_pkt = Vec::new();
    put_lenenc_int(&mut count_pkt, columns.len() as u64);
    write_packet(stream, seq, &count_pkt).await?;

    for col in columns {
        let def = build_column_def(schema, "", col);
        write_packet(stream, seq, &def).await?;
    }

    if !deprecate_eof {
        write_packet(stream, seq, &build_eof_packet()).await?;
    }

    let bitmap_len = (columns.len() + 7 + 2) / 8;
    for row in rows {
        let mut row_pkt = Vec::new();
        row_pkt.push(0x00); // binary row header
        let mut null_bitmap = vec![0u8; bitmap_len];
        for (i, cell) in row.iter().enumerate() {
            if matches!(cell, CellValue::Null) {
                let bit_pos = i + 2;
                null_bitmap[bit_pos / 8] |= 1 << (bit_pos % 8);
            }
        }
        row_pkt.extend_from_slice(&null_bitmap);

        for (i, cell) in row.iter().enumerate() {
            if matches!(cell, CellValue::Null) {
                continue;
            }
            let col_type = columns
                .get(i)
                .map(|c| c.col_type)
                .unwrap_or(ColumnType::Text);
            match col_type {
                ColumnType::Integer => {
                    let v = match cell {
                        CellValue::Integer(n) => *n,
                        CellValue::Float(f) => *f as i64,
                        CellValue::Text(s) => s.parse::<i64>().unwrap_or(0),
                        CellValue::Bytes(b) => String::from_utf8_lossy(b).parse::<i64>().unwrap_or(0),
                        CellValue::Null => 0,
                    };
                    row_pkt.extend_from_slice(&v.to_le_bytes());
                }
                ColumnType::Float => {
                    let v = match cell {
                        CellValue::Float(f) => *f,
                        CellValue::Integer(n) => *n as f64,
                        CellValue::Text(s) => s.parse::<f64>().unwrap_or(0.0),
                        CellValue::Bytes(b) => String::from_utf8_lossy(b).parse::<f64>().unwrap_or(0.0),
                        CellValue::Null => 0.0,
                    };
                    row_pkt.extend_from_slice(&v.to_le_bytes());
                }
                ColumnType::Text => match cell {
                    CellValue::Text(s) => put_lenenc_str(&mut row_pkt, s.as_bytes()),
                    CellValue::Bytes(b) => put_lenenc_str(&mut row_pkt, b),
                    CellValue::Integer(n) => put_lenenc_str(&mut row_pkt, n.to_string().as_bytes()),
                    CellValue::Float(f) => put_lenenc_str(&mut row_pkt, f.to_string().as_bytes()),
                    CellValue::Null => {}
                },
            }
        }
        write_packet(stream, seq, &row_pkt).await?;
    }

    if deprecate_eof {
        write_packet(stream, seq, &build_ok_packet(0, 0, true)).await?;
    } else {
        write_packet(stream, seq, &build_eof_packet()).await?;
    }
    Ok(())
}

fn count_placeholders(sql: &str) -> usize {
    let mut count = 0usize;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut prev_escape = false;
    for ch in sql.chars() {
        if prev_escape {
            prev_escape = false;
            continue;
        }
        if ch == '\\' && (in_single || in_double) {
            prev_escape = true;
            continue;
        }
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
        if ch == '?' && !in_single && !in_double && !in_backtick {
            count += 1;
        }
    }
    count
}

fn decode_binary_param(
    data: &[u8],
    pos: &mut usize,
    field_type: u8,
    unsigned: bool,
) -> io::Result<CellValue> {
    match field_type {
        MYSQL_TYPE_NULL => Ok(CellValue::Null),
        MYSQL_TYPE_TINY => {
            if *pos + 1 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "tiny"));
            }
            let b = data[*pos];
            *pos += 1;
            let v = if unsigned { b as i64 } else { (b as i8) as i64 };
            Ok(CellValue::Integer(v))
        }
        MYSQL_TYPE_SHORT | MYSQL_TYPE_YEAR => {
            if *pos + 2 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "short"));
            }
            let arr = [data[*pos], data[*pos + 1]];
            *pos += 2;
            let v = if unsigned {
                u16::from_le_bytes(arr) as i64
            } else {
                i16::from_le_bytes(arr) as i64
            };
            Ok(CellValue::Integer(v))
        }
        MYSQL_TYPE_LONG | MYSQL_TYPE_INT24 => {
            if *pos + 4 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "long"));
            }
            let arr = [data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3]];
            *pos += 4;
            let v = if unsigned {
                u32::from_le_bytes(arr) as i64
            } else {
                i32::from_le_bytes(arr) as i64
            };
            Ok(CellValue::Integer(v))
        }
        MYSQL_TYPE_LONGLONG => {
            if *pos + 8 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "longlong"));
            }
            let mut arr = [0u8; 8];
            arr.copy_from_slice(&data[*pos..*pos + 8]);
            *pos += 8;
            if unsigned {
                let u = u64::from_le_bytes(arr);
                if u <= i64::MAX as u64 {
                    Ok(CellValue::Integer(u as i64))
                } else {
                    Ok(CellValue::Text(u.to_string()))
                }
            } else {
                Ok(CellValue::Integer(i64::from_le_bytes(arr)))
            }
        }
        MYSQL_TYPE_FLOAT => {
            if *pos + 4 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "float"));
            }
            let arr = [data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3]];
            *pos += 4;
            Ok(CellValue::Float(f32::from_le_bytes(arr) as f64))
        }
        MYSQL_TYPE_DOUBLE => {
            if *pos + 8 > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "double"));
            }
            let mut arr = [0u8; 8];
            arr.copy_from_slice(&data[*pos..*pos + 8]);
            *pos += 8;
            Ok(CellValue::Float(f64::from_le_bytes(arr)))
        }
        MYSQL_TYPE_DATE | MYSQL_TYPE_DATETIME | MYSQL_TYPE_TIMESTAMP => {
            if *pos >= data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "date len"));
            }
            let len = data[*pos] as usize;
            *pos += 1;
            if *pos + len > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "date body"));
            }
            let body = &data[*pos..*pos + len];
            *pos += len;
            if len == 0 {
                return Ok(CellValue::Text("0000-00-00".into()));
            }
            let year = u16::from_le_bytes([body[0], body[1]]);
            let month = body[2];
            let day = body[3];
            if len >= 7 {
                let h = body[4];
                let m = body[5];
                let s = body[6];
                Ok(CellValue::Text(format!(
                    "{year:04}-{month:02}-{day:02} {h:02}:{m:02}:{s:02}"
                )))
            } else {
                Ok(CellValue::Text(format!("{year:04}-{month:02}-{day:02}")))
            }
        }
        MYSQL_TYPE_TIME => {
            if *pos >= data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "time len"));
            }
            let len = data[*pos] as usize;
            *pos += 1;
            if *pos + len > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "time body"));
            }
            let body = &data[*pos..*pos + len];
            *pos += len;
            if len < 8 {
                return Ok(CellValue::Text("00:00:00".into()));
            }
            let neg = if body[0] != 0 { "-" } else { "" };
            let days = u32::from_le_bytes([body[1], body[2], body[3], body[4]]);
            let hours = days * 24 + (body[5] as u32);
            let mins = body[6];
            let secs = body[7];
            Ok(CellValue::Text(format!("{neg}{hours:02}:{mins:02}:{secs:02}")))
        }
        MYSQL_TYPE_VARCHAR
        | MYSQL_TYPE_VAR_STRING
        | MYSQL_TYPE_STRING
        | MYSQL_TYPE_NEWDECIMAL
        | MYSQL_TYPE_TINY_BLOB
        | MYSQL_TYPE_MEDIUM_BLOB
        | MYSQL_TYPE_LONG_BLOB
        | MYSQL_TYPE_BLOB
        | _ => {
            let len = read_lenenc_int(data, pos)? as usize;
            if *pos + len > data.len() {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "str param"));
            }
            let bytes = &data[*pos..*pos + len];
            *pos += len;
            match std::str::from_utf8(bytes) {
                Ok(s) => Ok(CellValue::Text(s.to_string())),
                Err(_) => Ok(CellValue::Bytes(bytes.to_vec())),
            }
        }
    }
}

struct ActiveConnectionGuard(Arc<AtomicUsize>);
impl Drop for ActiveConnectionGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn should_log_query(sql: &str) -> bool {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return false;
    }
    let upper = trimmed.to_ascii_uppercase();
    // Skip noisy connection keepalive/metadata probes unless it's a real query
    if upper == "SELECT 1" || upper.starts_with("SELECT @@") {
        return false;
    }
    true
}

pub async fn handle_client_connection(
    mut stream: TcpStream,
    peer_addr: SocketAddr,
    conn_id: u32,
    ctx: ConnectionContext,
) {
    let _ = stream.set_nodelay(true);
    ctx.active_connections.fetch_add(1, Ordering::SeqCst);
    let _guard = ActiveConnectionGuard(Arc::clone(&ctx.active_connections));
    let peer_ip = peer_addr.ip();
    let peer_host_display = if peer_ip.is_loopback() {
        "localhost".to_string()
    } else {
        peer_ip.to_string()
    };

    let scramble = generate_scramble(conn_id);
    let mut seq: u8 = 0;

    // 1. Send Initial Handshake v10
    if write_packet(&mut stream, &mut seq, &build_handshake_v10(conn_id, &scramble))
        .await
        .is_err()
    {
        return;
    }

    // 2. Read HandshakeResponse41
    let Ok((client_seq, resp)) = read_packet(&mut stream).await else {
        return;
    };
    seq = client_seq.wrapping_add(1);

    if resp.len() < 32 {
        let _ = write_packet(
            &mut stream,
            &mut seq,
            &build_err_packet(1043, "08S01", "Bad handshake"),
        )
        .await;
        return;
    }

    let client_flags = u32::from_le_bytes([resp[0], resp[1], resp[2], resp[3]]);
    let deprecate_eof = (client_flags & CLIENT_DEPRECATE_EOF) != 0;

    let mut pos = 32usize;
    let username = read_nul_str(&resp, &mut pos);

    let mut auth_response: Vec<u8> =
        if (client_flags & CLIENT_PLUGIN_AUTH_LENENC_CLIENT_DATA) != 0 {
            let Ok(len) = read_lenenc_int(&resp, &mut pos) else {
                return;
            };
            let end = (pos + len as usize).min(resp.len());
            let slice = resp[pos..end].to_vec();
            pos = end;
            slice
        } else if (client_flags & CLIENT_SECURE_CONNECTION) != 0 {
            if pos >= resp.len() {
                return;
            }
            let len = resp[pos] as usize;
            pos += 1;
            let end = (pos + len).min(resp.len());
            let slice = resp[pos..end].to_vec();
            pos = end;
            slice
        } else {
            read_nul_str(&resp, &mut pos).into_bytes()
        };

    let initial_db = if (client_flags & CLIENT_CONNECT_WITH_DB) != 0 && pos < resp.len() {
        let db = read_nul_str(&resp, &mut pos);
        if db.is_empty() {
            None
        } else {
            Some(db)
        }
    } else {
        None
    };

    let client_plugin = if (client_flags & CLIENT_PLUGIN_AUTH) != 0 && pos < resp.len() {
        read_nul_str(&resp, &mut pos)
    } else {
        String::new()
    };

    // 3. Look up matching user account for `(username, peer_ip)`
    let matched_account = ctx.user_store.find_matching_account(&username, peer_ip);

    // If client tried a different auth plugin (e.g., caching_sha2_password) while a password is set,
    // ask it to switch to mysql_native_password cleanly.
    let needs_plugin_switch = matched_account
        .as_ref()
        .map(|acc| !acc.password_hash.is_empty())
        .unwrap_or(false);
    if !client_plugin.is_empty()
        && client_plugin != "mysql_native_password"
        && needs_plugin_switch
    {
        let mut switch_pkt = Vec::with_capacity(48);
        switch_pkt.push(0xFE);
        switch_pkt.extend_from_slice(b"mysql_native_password\0");
        switch_pkt.extend_from_slice(&scramble);
        switch_pkt.push(0x00);
        if write_packet(&mut stream, &mut seq, &switch_pkt).await.is_err() {
            return;
        }
        let Ok((switch_seq, switch_resp)) = read_packet(&mut stream).await else {
            return;
        };
        seq = switch_seq.wrapping_add(1);
        auth_response = switch_resp;
    }

    // Verify credentials against matched account
    let Some(account) = matched_account.filter(|acc| {
        UserStore::verify_auth_token(&acc.password_hash, &scramble, &auth_response)
    }) else {
        let msg = format!(
            "Access denied for user '{}'@'{}' (using password: {})",
            username,
            peer_host_display,
            if auth_response.is_empty() { "NO" } else { "YES" }
        );
        let _ = write_packet(
            &mut stream,
            &mut seq,
            &build_err_packet(1045, "28000", &msg),
        )
        .await;
        return;
    };

    let mut engine = SqlEngine::new(
        ctx.data_dir.clone(),
        account.username,
        account.host,
        peer_host_display,
        conn_id,
        Arc::clone(&ctx.user_store),
        Arc::clone(&ctx.on_users_changed),
    );
    if let Some(ref db_name) = initial_db {
        if let Err((code, state, msg)) = engine.select_database(db_name) {
            let _ = write_packet(
                &mut stream,
                &mut seq,
                &build_err_packet(code, state, &msg),
            )
            .await;
            return;
        }
    }

    if write_packet(&mut stream, &mut seq, &build_ok_packet(0, 0, false))
        .await
        .is_err()
    {
        return;
    }

    let mut statements: HashMap<u32, PreparedStatement> = HashMap::new();
    let mut next_stmt_id: u32 = 1;

    // 4. Command Loop
    loop {
        let Ok((cmd_seq, pkt)) = read_packet(&mut stream).await else {
            break;
        };
        seq = cmd_seq.wrapping_add(1);
        if pkt.is_empty() {
            break;
        }

        let cmd = pkt[0];
        let body = &pkt[1..];

        match cmd {
            COM_QUIT => break,
            COM_PING | COM_RESET_CONNECTION | COM_STMT_RESET => {
                if write_packet(&mut stream, &mut seq, &build_ok_packet(0, 0, false))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            COM_INIT_DB => {
                let db = String::from_utf8_lossy(body).trim().to_string();
                let res = match engine.select_database(&db) {
                    Ok(()) => build_ok_packet(0, 0, false),
                    Err((code, state, msg)) => build_err_packet(code, state, &msg),
                };
                if write_packet(&mut stream, &mut seq, &res).await.is_err() {
                    break;
                }
            }
            COM_FIELD_LIST => {
                // Legacy command; respond cleanly with EOF/OK
                let end_pkt = if deprecate_eof {
                    build_ok_packet(0, 0, true)
                } else {
                    build_eof_packet()
                };
                if write_packet(&mut stream, &mut seq, &end_pkt).await.is_err() {
                    break;
                }
            }
            COM_QUERY => {
                let sql = String::from_utf8_lossy(body).to_string();
                let started = Instant::now();
                let db_snapshot = engine.current_database().map(|s| s.to_string());
                let outcome = engine.execute_query(&sql, &[]);
                let duration_ms = started.elapsed().as_millis() as u64;

                match outcome {
                    Ok(QueryOutcome::ResultSet { columns, rows }) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: true,
                                error: None,
                                rows_affected: rows.len() as u64,
                            });
                        }
                        let schema = engine.current_database().unwrap_or("");
                        if write_text_resultset(
                            &mut stream,
                            &mut seq,
                            schema,
                            &columns,
                            &rows,
                            deprecate_eof,
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                    Ok(QueryOutcome::Affected {
                        rows_affected,
                        last_insert_id,
                    }) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: true,
                                error: None,
                                rows_affected,
                            });
                        }
                        if write_packet(
                            &mut stream,
                            &mut seq,
                            &build_ok_packet(rows_affected, last_insert_id, false),
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                    Err((code, state, msg)) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: false,
                                error: Some(msg.clone()),
                                rows_affected: 0,
                            });
                        }
                        if write_packet(
                            &mut stream,
                            &mut seq,
                            &build_err_packet(code, state, &msg),
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                }
            }
            COM_STMT_PREPARE => {
                let sql = String::from_utf8_lossy(body).to_string();
                let num_params = count_placeholders(&sql);
                let stmt_id = next_stmt_id;
                next_stmt_id = next_stmt_id.wrapping_add(1).max(1);

                statements.insert(
                    stmt_id,
                    PreparedStatement {
                        sql: sql.clone(),
                        num_params,
                        param_types: vec![(MYSQL_TYPE_VAR_STRING, false); num_params],
                    },
                );

                // Probe column count if it's a SELECT-like query
                let probed_cols = engine.probe_statement_columns(&sql);
                let num_cols = probed_cols.len();

                let mut ok_pkt = Vec::with_capacity(12);
                ok_pkt.push(0x00);
                ok_pkt.extend_from_slice(&stmt_id.to_le_bytes());
                ok_pkt.extend_from_slice(&(num_cols as u16).to_le_bytes());
                ok_pkt.extend_from_slice(&(num_params as u16).to_le_bytes());
                ok_pkt.push(0x00); // reserved
                ok_pkt.extend_from_slice(&0u16.to_le_bytes()); // warning count

                if write_packet(&mut stream, &mut seq, &ok_pkt).await.is_err() {
                    break;
                }

                let schema = engine.current_database().unwrap_or("");
                if num_params > 0 {
                    for idx in 0..num_params {
                        let pmeta = ColumnMeta {
                            name: format!("?{}", idx + 1),
                            col_type: ColumnType::Text,
                        };
                        if write_packet(&mut stream, &mut seq, &build_column_def(schema, "", &pmeta))
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                    if !deprecate_eof
                        && write_packet(&mut stream, &mut seq, &build_eof_packet())
                            .await
                            .is_err()
                    {
                        return;
                    }
                }

                if num_cols > 0 {
                    for col in &probed_cols {
                        if write_packet(&mut stream, &mut seq, &build_column_def(schema, "", col))
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                    if !deprecate_eof
                        && write_packet(&mut stream, &mut seq, &build_eof_packet())
                            .await
                            .is_err()
                    {
                        return;
                    }
                }
            }
            COM_STMT_EXECUTE => {
                if body.len() < 9 {
                    let _ = write_packet(
                        &mut stream,
                        &mut seq,
                        &build_err_packet(1210, "HY000", "Malformed COM_STMT_EXECUTE"),
                    )
                    .await;
                    continue;
                }
                let stmt_id = u32::from_le_bytes([body[0], body[1], body[2], body[3]]);
                let Some(stmt) = statements.get_mut(&stmt_id) else {
                    let _ = write_packet(
                        &mut stream,
                        &mut seq,
                        &build_err_packet(1243, "HY000", "Unknown prepared statement handler"),
                    )
                    .await;
                    continue;
                };

                let num_params = stmt.num_params;
                let mut params: Vec<CellValue> = Vec::with_capacity(num_params);
                let mut decode_err: Option<String> = None;

                if num_params > 0 {
                    let bitmap_len = (num_params + 7) / 8;
                    let mut p = 9usize;
                    if p + bitmap_len + 1 > body.len() {
                        decode_err = Some("Truncated parameter buffer".into());
                    } else {
                        let null_bitmap = &body[p..p + bitmap_len];
                        p += bitmap_len;
                        let new_params_bound = body[p];
                        p += 1;
                        if new_params_bound == 1 {
                            if p + num_params * 2 > body.len() {
                                decode_err = Some("Truncated parameter type descriptors".into());
                            } else {
                                let mut next_types = Vec::with_capacity(num_params);
                                for i in 0..num_params {
                                    let ftype = body[p + i * 2];
                                    let unsigned = (body[p + i * 2 + 1] & 0x80) != 0;
                                    next_types.push((ftype, unsigned));
                                }
                                stmt.param_types = next_types;
                                p += num_params * 2;
                            }
                        }

                        if decode_err.is_none() {
                            for i in 0..num_params {
                                let is_null = (null_bitmap[i / 8] & (1 << (i % 8))) != 0;
                                if is_null {
                                    params.push(CellValue::Null);
                                } else {
                                    let (ftype, unsigned) = stmt
                                        .param_types
                                        .get(i)
                                        .copied()
                                        .unwrap_or((MYSQL_TYPE_VAR_STRING, false));
                                    match decode_binary_param(body, &mut p, ftype, unsigned) {
                                        Ok(val) => params.push(val),
                                        Err(e) => {
                                            decode_err =
                                                Some(format!("Parameter decode error: {e}"));
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                if let Some(err_msg) = decode_err {
                    let _ = write_packet(
                        &mut stream,
                        &mut seq,
                        &build_err_packet(1210, "HY000", &err_msg),
                    )
                    .await;
                    continue;
                }

                let sql = stmt.sql.clone();
                let started = Instant::now();
                let db_snapshot = engine.current_database().map(|s| s.to_string());
                let outcome = engine.execute_query(&sql, &params);
                let duration_ms = started.elapsed().as_millis() as u64;

                match outcome {
                    Ok(QueryOutcome::ResultSet { columns, rows }) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: true,
                                error: None,
                                rows_affected: rows.len() as u64,
                            });
                        }
                        let schema = engine.current_database().unwrap_or("");
                        if write_binary_resultset(
                            &mut stream,
                            &mut seq,
                            schema,
                            &columns,
                            &rows,
                            deprecate_eof,
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                    Ok(QueryOutcome::Affected {
                        rows_affected,
                        last_insert_id,
                    }) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: true,
                                error: None,
                                rows_affected,
                            });
                        }
                        if write_packet(
                            &mut stream,
                            &mut seq,
                            &build_ok_packet(rows_affected, last_insert_id, false),
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                    Err((code, state, msg)) => {
                        if should_log_query(&sql) {
                            (ctx.on_query_log)(MysqlQueryLogEntry {
                                id: ctx.log_seq.fetch_add(1, Ordering::SeqCst) + 1,
                                timestamp_ms: now_ms(),
                                database: db_snapshot,
                                sql: sql.trim().to_string(),
                                duration_ms,
                                ok: false,
                                error: Some(msg.clone()),
                                rows_affected: 0,
                            });
                        }
                        if write_packet(
                            &mut stream,
                            &mut seq,
                            &build_err_packet(code, state, &msg),
                        )
                        .await
                        .is_err()
                        {
                            break;
                        }
                    }
                }
            }
            COM_STMT_CLOSE => {
                if body.len() >= 4 {
                    let stmt_id = u32::from_le_bytes([body[0], body[1], body[2], body[3]]);
                    statements.remove(&stmt_id);
                }
                // MySQL spec: COM_STMT_CLOSE sends no response packet.
            }
            other => {
                let _ = write_packet(
                    &mut stream,
                    &mut seq,
                    &build_err_packet(
                        1047,
                        "08S01",
                        &format!("Unsupported MySQL command 0x{other:02X}"),
                    ),
                )
                .await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha1_matches_rfc3174_vectors() {
        let to_hex = |b: [u8; 20]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(
            to_hex(sha1_digest(b"")),
            "da39a3ee5e6b4b0d3255bfef95601890afd80709"
        );
        assert_eq!(
            to_hex(sha1_digest(b"abc")),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
    }
}
