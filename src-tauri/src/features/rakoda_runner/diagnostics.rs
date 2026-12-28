use serde::Serialize;

use errors::RplError;
use lexer::Lexer;
use parser::Parser as RplParser;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RakodaDiagnostic {
    pub line: usize,
    pub column: usize,
    pub end_column: usize,
    pub severity: String,
    pub message: String,
    pub suggestion: Option<String>,
}

fn rpl_error_to_diagnostic(err: &RplError, code: &str) -> RakodaDiagnostic {
    let (line, column, message, suggestion) = match err {
        RplError::Sintaks {
            pesan,
            lokasi,
            saran,
        } => (lokasi.baris, lokasi.kolom, pesan.clone(), saran.clone()),
        RplError::VariabelTidakDitemukan {
            nama,
            lokasi,
            saran,
        } => (
            lokasi.baris,
            lokasi.kolom,
            format!("Variabel '{nama}' belum dibuat."),
            saran.clone(),
        ),
        RplError::FungsiTidakDitemukan {
            nama,
            lokasi,
            saran,
        } => (
            lokasi.baris,
            lokasi.kolom,
            format!("Fungsi '{nama}' tidak ditemukan."),
            saran.clone(),
        ),
        RplError::TipeData {
            pesan,
            lokasi,
            saran,
        } => (
            lokasi.baris,
            lokasi.kolom,
            format!("Tipe data tidak cocok: {pesan}"),
            saran.clone(),
        ),
        RplError::Runtime { pesan, lokasi } => {
            (lokasi.baris, lokasi.kolom, pesan.clone(), None)
        }
        RplError::Internal { pesan } => (1, 1, pesan.clone(), None),
    };

    let safe_line = line.max(1);
    let safe_col = column.max(1);
    let line_len = code
        .lines()
        .nth(safe_line.saturating_sub(1))
        .map(|l| l.chars().count())
        .unwrap_or(safe_col);
    let end_column = (safe_col + 1).max(line_len + 1);

    RakodaDiagnostic {
        line: safe_line,
        column: safe_col,
        end_column,
        severity: "error".to_string(),
        message,
        suggestion,
    }
}

/// Runs the real Rakoda lexer, error-tolerant parser, and static typechecker
/// in memory (< 2ms typical) to return real-time IDE diagnostics.
pub fn check_rakoda_diagnostics(code: &str) -> Vec<RakodaDiagnostic> {
    if code.trim().is_empty() {
        return Vec::new();
    }

    let mut lexer = Lexer::new(code);
    let tokens = match lexer.tokenize() {
        Ok(tokens) => tokens,
        Err(err) => return vec![rpl_error_to_diagnostic(&err, code)],
    };

    let mut parser = RplParser::new(tokens);
    let mut program = parser.parse_program();
    let parse_errors = std::mem::take(&mut program.errors);

    let mut diagnostics: Vec<RakodaDiagnostic> = parse_errors
        .iter()
        .map(|err| rpl_error_to_diagnostic(err, code))
        .collect();

    if diagnostics.is_empty() {
        let mut checker = typechecker::TypeChecker::new();
        let check_result = checker.check(&program);
        for err in check_result.errors {
            let safe_line = err.lokasi.baris.max(1);
            let safe_col = err.lokasi.kolom.max(1);
            let line_len = code
                .lines()
                .nth(safe_line.saturating_sub(1))
                .map(|l| l.chars().count())
                .unwrap_or(safe_col);

            diagnostics.push(RakodaDiagnostic {
                line: safe_line,
                column: safe_col,
                end_column: (safe_col + 1).max(line_len + 1),
                severity: "warning".to_string(),
                message: err.pesan,
                suggestion: err.saran,
            });
        }
    }

    diagnostics
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valid_rakoda_code_produces_zero_syntax_errors() {
        let diags = check_rakoda_diagnostics("buat nama = \"RPL\"\ncetak(nama)\n");
        let errors: Vec<_> = diags.iter().filter(|d| d.severity == "error").collect();
        assert!(errors.is_empty(), "Unexpected errors: {errors:?}");
    }

    #[test]
    fn invalid_rakoda_syntax_reports_line_and_message() {
        let diags = check_rakoda_diagnostics("buat x = 10\njika x > 5 maka\n  cetak(x)\n");
        assert!(!diags.is_empty());
        assert_eq!(diags[0].severity, "error");
        assert!(diags[0].line >= 1);
    }
}
