import { describe, expect, it } from 'vitest';
import {
  analyzeSqlQuery,
  diagnoseRuntimeSqlError,
  type SqlSchemaContext,
} from '@/features/database/utils/sql-diagnostics';

const schoolSchema: SqlSchemaContext = {
  engine: 'sqlite',
  tables: ['siswa', 'kelas', 'nilai'],
  columnsByTable: {
    siswa: ['id', 'nama', 'kelas_id', 'email'],
    kelas: ['id', 'nama_kelas'],
    nilai: ['id', 'siswa_id', 'skor'],
  },
};

describe('SQL Diagnostics Engine (Bahasa Indonesia + Quick Fixes)', () => {
  it('detects statement & mid-query keyword typos with 1-click quick fixes', () => {
    const diags = analyzeSqlQuery('SELEC * FORM siswa WHER id = 1;', schoolSchema);
    expect(diags.some((d) => d.category === 'TYPO' && d.title.includes('SELEC'))).toBe(true);
    expect(diags.some((d) => d.category === 'TYPO' && d.title.includes('FORM'))).toBe(true);
    expect(diags.some((d) => d.category === 'TYPO' && d.title.includes('WHER'))).toBe(true);

    const selecFix = diags.find((d) => d.title.includes('SELEC'))?.quickFix;
    expect(selecFix?.replacementSql).toBe('SELECT * FORM siswa WHER id = 1;');
  });

  it('detects unclosed strings, unclosed comments, and unbalanced parentheses', () => {
    const unclosedStr = analyzeSqlQuery("SELECT * FROM siswa WHERE nama = 'Budi;", schoolSchema);
    expect(unclosedStr.some((d) => d.title.includes("petik tunggal"))).toBe(true);

    const unclosedParen = analyzeSqlQuery('SELECT COUNT(* FROM siswa;', schoolSchema);
    expect(unclosedParen.some((d) => d.title.includes('kurung buka'))).toBe(true);

    const unclosedComment = analyzeSqlQuery('/* catatan\nSELECT * FROM siswa;', schoolSchema);
    expect(unclosedComment.some((d) => d.title.includes('Komentar blok'))).toBe(true);
  });

  it('detects trailing commas, double commas, clause ordering errors, and = NULL comparisons', () => {
    const trailing = analyzeSqlQuery('SELECT id, nama, FROM siswa;', schoolSchema);
    const trailingDiag = trailing.find((d) => d.title.includes('Koma berlebih'));
    expect(trailingDiag?.quickFix?.replacementSql).toBe('SELECT id, nama FROM siswa;');

    const badOrder = analyzeSqlQuery('SELECT * WHERE id = 1 FROM siswa;', schoolSchema);
    expect(badOrder.some((d) => d.title.includes('WHERE muncul sebelum FROM'))).toBe(true);

    const nullCompare = analyzeSqlQuery('SELECT * FROM siswa WHERE email = NULL;', schoolSchema);
    const nullDiag = nullCompare.find((d) => d.title.includes('= NULL'));
    expect(nullDiag?.severity).toBe('warning');
    expect(nullDiag?.quickFix?.replacementSql).toBe('SELECT * FROM siswa WHERE email IS NULL;');
  });

  it('detects INSERT column vs VALUES count mismatch and UPDATE/DELETE without WHERE', () => {
    const mismatch = analyzeSqlQuery(
      "INSERT INTO siswa (id, nama, email) VALUES (1, 'Budi');",
      schoolSchema,
    );
    expect(mismatch.some((d) => d.title.includes('Jumlah kolom (3) ≠ jumlah nilai (2)'))).toBe(
      true,
    );

    const unsafeDelete = analyzeSqlQuery('DELETE FROM siswa;', schoolSchema);
    expect(unsafeDelete.some((d) => d.category === 'SAFETY' && d.severity === 'warning')).toBe(
      true,
    );
  });

  it('validates unknown tables & columns against active schema with fuzzy quick fixes', () => {
    const badTable = analyzeSqlQuery('SELECT * FROM sisw;', schoolSchema);
    const tblDiag = badTable.find((d) => d.category === 'SCHEMA' && d.title.includes('sisw'));
    expect(tblDiag?.message).toContain('siswa');
    expect(tblDiag?.quickFix?.replacementSql).toBe('SELECT * FROM siswa;');

    const badCol = analyzeSqlQuery('SELECT nma FROM siswa WHERE emal = \'a@b.c\';', schoolSchema);
    const colDiag = badCol.find((d) => d.title.includes('nma'));
    expect(colDiag?.message).toContain('nama');
    expect(colDiag?.quickFix?.replacementSql).toContain('SELECT nama FROM siswa');
  });

  it('detects SQLite / MySQL / PostgreSQL dialect mismatches', () => {
    const sqliteAi = analyzeSqlQuery(
      'CREATE TABLE tes (id INTEGER PRIMARY KEY AUTO_INCREMENT);',
      schoolSchema,
    );
    const aiDiag = sqliteAi.find((d) => d.category === 'DIALECT');
    expect(aiDiag?.quickFix?.replacementSql).toContain('AUTOINCREMENT');

    const pgBacktick = analyzeSqlQuery('SELECT * FROM `siswa`;', {
      ...schoolSchema,
      engine: 'postgres',
    });
    const btDiag = pgBacktick.find((d) => d.category === 'DIALECT');
    expect(btDiag?.quickFix?.replacementSql).toBe('SELECT * FROM "siswa";');
  });

  it('translates SQLite, MySQL, and PostgreSQL runtime errors into specific Indonesian advice', () => {
    const noTable = diagnoseRuntimeSqlError(
      'no such table: sisw',
      'SELECT * FROM sisw;',
      schoolSchema,
    );
    expect(noTable.title).toContain('Tabel "sisw" tidak ditemukan');
    expect(noTable.quickFix?.replacementSql).toBe('SELECT * FROM siswa;');

    const doubleQuoteCol = diagnoseRuntimeSqlError(
      'no such column: Budi',
      'SELECT * FROM siswa WHERE nama = "Budi";',
      schoolSchema,
    );
    expect(doubleQuoteCol.quickFix?.replacementSql).toBe(
      "SELECT * FROM siswa WHERE nama = 'Budi';",
    );

    const uniqueErr = diagnoseRuntimeSqlError(
      'UNIQUE constraint failed: siswa.email',
      "INSERT INTO siswa (nama, email) VALUES ('A', 'a@b.c');",
      schoolSchema,
    );
    expect(uniqueErr.category).toBe('CONSTRAINT');
    expect(uniqueErr.title).toContain('Data duplikat');

    const existsErr = diagnoseRuntimeSqlError(
      'table siswa already exists',
      'CREATE TABLE siswa (id INTEGER PRIMARY KEY);',
      schoolSchema,
    );
    expect(existsErr.quickFix?.replacementSql).toBe(
      'CREATE TABLE IF NOT EXISTS siswa (id INTEGER PRIMARY KEY);',
    );
  });
});
