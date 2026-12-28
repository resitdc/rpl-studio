use std::fs;
use std::path::{Path, PathBuf};

use calamine::{open_workbook_auto, Data, Reader};

use crate::core::error::{AppError, AppResult};
use crate::features::viewers::models::{
    SpreadsheetSheet, ViewerBinaryResponse, ViewerSpreadsheetResponse,
};

const MAX_BINARY_VIEWER_BYTES: u64 = 30 * 1024 * 1024; // 30 MB guard
const MAX_SPREADSHEET_ROWS_PER_SHEET: usize = 10_000;

fn mime_type_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

pub fn read_binary_file(path_str: &str) -> AppResult<ViewerBinaryResponse> {
    let path = PathBuf::from(path_str);
    if !path.is_file() {
        return Err(AppError::InvalidInput(format!(
            "File tidak ditemukan: {path_str}"
        )));
    }

    let meta = fs::metadata(&path)?;
    if meta.len() > MAX_BINARY_VIEWER_BYTES {
        return Err(AppError::InvalidInput(
            "Ukuran file melebihi batas viewer (30 MB).".into(),
        ));
    }

    let bytes = fs::read(&path)?;
    let size_bytes = bytes.len();
    let mime_type = mime_type_from_path(&path).to_string();
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path_str.to_string());

    Ok(ViewerBinaryResponse {
        path: path_str.to_string(),
        file_name,
        mime_type,
        size_bytes,
        base64: encode_base64(&bytes),
    })
}

pub fn read_spreadsheet_file(path_str: &str) -> AppResult<ViewerSpreadsheetResponse> {
    let path = PathBuf::from(path_str);
    if !path.is_file() {
        return Err(AppError::InvalidInput(format!(
            "File tidak ditemukan: {path_str}"
        )));
    }

    let meta = fs::metadata(&path)?;
    if meta.len() > MAX_BINARY_VIEWER_BYTES {
        return Err(AppError::InvalidInput(
            "Ukuran spreadsheet melebihi batas viewer (30 MB).".into(),
        ));
    }

    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path_str.to_string());

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    let sheets = if ext == "csv" {
        let raw = fs::read_to_string(&path)
            .map_err(|e| AppError::InvalidInput(format!("Gagal membaca file CSV: {e}")))?;
        let matrix = parse_csv_matrix(&raw);
        vec![matrix_to_sheet("CSV".to_string(), matrix)]
    } else {
        read_excel_sheets(&path)?
    };

    Ok(ViewerSpreadsheetResponse {
        path: path_str.to_string(),
        file_name,
        sheets,
    })
}

fn read_excel_sheets(path: &Path) -> AppResult<Vec<SpreadsheetSheet>> {
    let mut workbook = open_workbook_auto(path)
        .map_err(|e| AppError::ExecutionFailed(format!("Gagal membaca spreadsheet: {e}")))?;

    let sheet_names = workbook.sheet_names().to_vec();
    if sheet_names.is_empty() {
        return Err(AppError::InvalidInput(
            "Tidak ada sheet yang ditemukan.".into(),
        ));
    }

    let mut sheets = Vec::with_capacity(sheet_names.len());
    for name in sheet_names {
        let Ok(range) = workbook.worksheet_range(&name) else {
            continue;
        };

        let mut matrix: Vec<Vec<String>> = Vec::new();
        for row in range.rows() {
            let cells = row.iter().map(format_calamine_cell).collect();
            matrix.push(cells);
        }
        sheets.push(matrix_to_sheet(name, matrix));
    }

    Ok(sheets)
}

fn format_calamine_cell(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(s) => s.clone(),
        Data::Int(i) => i.to_string(),
        Data::Float(f) => {
            if f.fract() == 0.0 && f.abs() < 1e15 {
                format!("{}", *f as i64)
            } else {
                f.to_string()
            }
        }
        Data::Bool(b) => b.to_string(),
        Data::DateTime(dt) => dt.to_string(),
        Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
        Data::Error(e) => format!("#{e:?}"),
    }
}

fn matrix_to_sheet(name: String, matrix: Vec<Vec<String>>) -> SpreadsheetSheet {
    if matrix.is_empty() {
        return SpreadsheetSheet {
            name,
            headers: Vec::new(),
            rows: Vec::new(),
            total_rows: 0,
            truncated: false,
        };
    }

    let mut iter = matrix.into_iter();
    let raw_headers = iter.next().unwrap_or_default();
    let col_count = raw_headers.len();
    let headers: Vec<String> = raw_headers
        .into_iter()
        .enumerate()
        .map(|(i, h)| {
            let trimmed = h.trim();
            if trimmed.is_empty() {
                format!("Column {}", i + 1)
            } else {
                trimmed.to_string()
            }
        })
        .collect();

    let all_rows: Vec<Vec<String>> = iter.collect();
    let total_rows = all_rows.len();
    let truncated = total_rows > MAX_SPREADSHEET_ROWS_PER_SHEET;

    let rows: Vec<Vec<String>> = all_rows
        .into_iter()
        .take(MAX_SPREADSHEET_ROWS_PER_SHEET)
        .map(|mut r| {
            r.resize(col_count, String::new());
            r
        })
        .collect();

    SpreadsheetSheet {
        name,
        headers,
        rows,
        total_rows,
        truncated,
    }
}

/// RFC 4180 CSV parser supporting quoted fields, escaped `""`, and `;` delimiter fallback.
pub fn parse_csv_matrix(input: &str) -> Vec<Vec<String>> {
    let cleaned = input.strip_prefix('\u{feff}').unwrap_or(input);
    if cleaned.trim().is_empty() {
        return Vec::new();
    }

    let first_line = cleaned.lines().next().unwrap_or("");
    let delimiter = if first_line.contains(',') {
        ','
    } else if first_line.contains(';') {
        ';'
    } else {
        ','
    };

    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut current_field = String::new();
    let mut in_quotes = false;
    let mut chars = cleaned.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    current_field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                current_field.push(ch);
            }
        } else if ch == '"' && current_field.is_empty() {
            in_quotes = true;
        } else if ch == delimiter {
            current_row.push(std::mem::take(&mut current_field));
        } else if ch == '\n' {
            current_row.push(std::mem::take(&mut current_field));
            rows.push(std::mem::take(&mut current_row));
        } else if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            current_row.push(std::mem::take(&mut current_field));
            rows.push(std::mem::take(&mut current_row));
        } else {
            current_field.push(ch);
        }
    }

    if !current_field.is_empty() || !current_row.is_empty() {
        current_row.push(current_field);
        rows.push(current_row);
    }

    rows
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);

    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = chunk.get(1).copied().unwrap_or(0);
        let b2 = chunk.get(2).copied().unwrap_or(0);

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }

    out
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
        let dir = std::env::temp_dir().join(format!("rpl_viewer_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parse_csv_handles_quoted_commas_and_escaped_quotes() {
        let csv = "Nama,Kota,Catatan\n\"Budi, S.Kom\",\"Bandung\",\"Halo \"\"Dunia\"\"\"\nAndi,Jakarta,OK\n";
        let matrix = parse_csv_matrix(csv);
        assert_eq!(matrix.len(), 3);
        assert_eq!(matrix[0], vec!["Nama", "Kota", "Catatan"]);
        assert_eq!(matrix[1], vec!["Budi, S.Kom", "Bandung", "Halo \"Dunia\""]);
        assert_eq!(matrix[2], vec!["Andi", "Jakarta", "OK"]);
    }

    #[test]
    fn read_spreadsheet_and_binary_return_structured_payloads() {
        let root = make_temp_dir("files");

        let csv_path = root.join("nilai.csv");
        fs::write(&csv_path, "Siswa,Nilai\nAlya,95\nRaka,88\n").unwrap();
        let sheet_res = read_spreadsheet_file(&csv_path.to_string_lossy()).unwrap();
        assert_eq!(sheet_res.sheets.len(), 1);
        assert_eq!(sheet_res.sheets[0].headers, vec!["Siswa", "Nilai"]);
        assert_eq!(sheet_res.sheets[0].rows.len(), 2);
        assert_eq!(sheet_res.sheets[0].rows[0], vec!["Alya", "95"]);

        let png_path = root.join("demo.png");
        fs::write(&png_path, [0x89, 0x50, 0x4E, 0x47]).unwrap();
        let bin_res = read_binary_file(&png_path.to_string_lossy()).unwrap();
        assert_eq!(bin_res.mime_type, "image/png");
        assert_eq!(bin_res.size_bytes, 4);
        assert!(!bin_res.base64.is_empty());

        let _ = fs::remove_dir_all(root);
    }
}
