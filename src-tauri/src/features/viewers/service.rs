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
        let total_sheet_rows = range.rows().len();
        // Stop materializing cells once we pass header + MAX_SPREADSHEET_ROWS_PER_SHEET + 1 sentinel
        let cap_with_header = MAX_SPREADSHEET_ROWS_PER_SHEET + 2;
        for row in range.rows().take(cap_with_header) {
            let cells = row.iter().map(format_calamine_cell).collect();
            matrix.push(cells);
        }
        let mut sheet = matrix_to_sheet(name, matrix);
        let actual_data_rows = total_sheet_rows.saturating_sub(1);
        if actual_data_rows > sheet.total_rows {
            sheet.total_rows = actual_data_rows;
            sheet.truncated = actual_data_rows > MAX_SPREADSHEET_ROWS_PER_SHEET;
        }
        sheets.push(sheet);
    }

    Ok(sheets)
}

fn excel_serial_to_iso(serial: f64) -> String {
    if !serial.is_finite() || serial < 0.0 {
        return serial.to_string();
    }
    let whole_days = serial.floor() as i64;
    let frac = serial - serial.floor();
    // Excel 1900 epoch (with Lotus 1-2-3 leap-year bug adjustment for serial >= 60)
    let adjusted_days = if whole_days >= 60 {
        whole_days - 2
    } else {
        whole_days - 1
    };
    // Civil date from days since 1900-01-01 (Howard Hinnant's algorithm shifted to 1970-01-01)
    let days_since_unix = adjusted_days - 25567;
    let z = days_since_unix + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    let total_secs = (frac * 86400.0).round() as u64;
    if total_secs == 0 {
        format!("{year:04}-{m:02}-{d:02}")
    } else {
        let hh = (total_secs / 3600) % 24;
        let mm = (total_secs % 3600) / 60;
        let ss = total_secs % 60;
        format!("{year:04}-{m:02}-{d:02} {hh:02}:{mm:02}:{ss:02}")
    }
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
        Data::DateTime(dt) => excel_serial_to_iso(dt.as_f64()),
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

    // Use the widest row across the entire sheet so merged/short Row 1 titles never drop columns 2..N
    let col_count = matrix.iter().map(|r| r.len()).max().unwrap_or(0);
    let mut iter = matrix.into_iter();
    let mut raw_headers = iter.next().unwrap_or_default();
    raw_headers.resize(col_count, String::new());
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

fn detect_csv_delimiter(first_line: &str) -> char {
    let mut commas = 0usize;
    let mut semicolons = 0usize;
    let mut in_quotes = false;
    for ch in first_line.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            if ch == ',' {
                commas += 1;
            } else if ch == ';' {
                semicolons += 1;
            }
        }
    }
    if semicolons > commas {
        ';'
    } else {
        ','
    }
}

/// RFC 4180 CSV parser supporting quoted fields, escaped `""`, and `;` delimiter fallback.
pub fn parse_csv_matrix(input: &str) -> Vec<Vec<String>> {
    let cleaned = input.strip_prefix('\u{feff}').unwrap_or(input);
    if cleaned.trim().is_empty() {
        return Vec::new();
    }

    let first_line = cleaned.lines().next().unwrap_or("");
    let delimiter = detect_csv_delimiter(first_line);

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

    #[test]
    fn preserves_wide_columns_semicolon_csv_and_excel_dates() {
        let matrix = vec![
            vec!["Laporan Nilai".to_string()],
            vec!["Nama".to_string(), "Nilai".to_string(), "Kelas".to_string()],
            vec!["Budi".to_string(), "95".to_string(), "XI RPL".to_string()],
        ];
        let sheet = matrix_to_sheet("Sheet1".into(), matrix);
        assert_eq!(sheet.headers, vec!["Laporan Nilai", "Column 2", "Column 3"]);
        assert_eq!(sheet.rows[0], vec!["Nama", "Nilai", "Kelas"]);

        let semi_csv = "\"Kota, Negara\";Jumlah;Status\n\"Jakarta, ID\";10;OK\n";
        let parsed = parse_csv_matrix(semi_csv);
        assert_eq!(parsed[0], vec!["Kota, Negara", "Jumlah", "Status"]);
        assert_eq!(parsed[1], vec!["Jakarta, ID", "10", "OK"]);

        // 45292.5 in Excel 1900 serial date = 2024-01-01 12:00:00
        assert_eq!(excel_serial_to_iso(45292.5), "2024-01-01 12:00:00");
        assert_eq!(excel_serial_to_iso(45292.0), "2024-01-01");
    }
}
