import type { DbEngine } from '../types/database.types';

export type SqlDiagnosticSeverity = 'error' | 'warning' | 'info';

export type SqlDiagnosticCategory =
  | 'SYNTAX'
  | 'TYPO'
  | 'SCHEMA'
  | 'CONSTRAINT'
  | 'DIALECT'
  | 'SAFETY'
  | 'RUNTIME';

export interface SqlQuickFix {
  label: string;
  replacementSql: string;
}

export interface SqlDiagnostic {
  id: string;
  severity: SqlDiagnosticSeverity;
  category: SqlDiagnosticCategory;
  title: string;
  message: string;
  suggestion: string;
  exampleSql?: string;
  rawError?: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  quickFix?: SqlQuickFix;
}

export interface SqlSchemaContext {
  engine: DbEngine;
  tables: string[];
  columnsByTable: Record<string, string[]>;
}

interface SqlToken {
  type: 'word' | 'string' | 'ident' | 'number' | 'operator' | 'punct';
  value: string;
  raw: string;
  upper: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

const SQL_KEYWORDS = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'CREATE',
  'TABLE',
  'DROP',
  'ALTER',
  'ADD',
  'COLUMN',
  'RENAME',
  'TO',
  'INDEX',
  'VIEW',
  'TRIGGER',
  'DATABASE',
  'SCHEMA',
  'IF',
  'NOT',
  'EXISTS',
  'PRIMARY',
  'KEY',
  'FOREIGN',
  'REFERENCES',
  'UNIQUE',
  'CHECK',
  'DEFAULT',
  'NULL',
  'AUTOINCREMENT',
  'AUTO_INCREMENT',
  'SERIAL',
  'BIGSERIAL',
  'SMALLSERIAL',
  'INTEGER',
  'INT',
  'BIGINT',
  'SMALLINT',
  'TINYINT',
  'TEXT',
  'VARCHAR',
  'CHAR',
  'BOOLEAN',
  'BOOL',
  'REAL',
  'FLOAT',
  'DOUBLE',
  'DECIMAL',
  'NUMERIC',
  'BLOB',
  'DATE',
  'DATETIME',
  'TIMESTAMP',
  'TIME',
  'JSON',
  'JSONB',
  'UUID',
  'AS',
  'AND',
  'OR',
  'IN',
  'IS',
  'LIKE',
  'ILIKE',
  'GLOB',
  'BETWEEN',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'OUTER',
  'CROSS',
  'NATURAL',
  'ON',
  'USING',
  'GROUP',
  'BY',
  'HAVING',
  'ORDER',
  'ASC',
  'DESC',
  'LIMIT',
  'OFFSET',
  'DISTINCT',
  'ALL',
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'WITH',
  'RECURSIVE',
  'RETURNING',
  'CONFLICT',
  'DO',
  'NOTHING',
  'REPLACE',
  'IGNORE',
  'ABORT',
  'FAIL',
  'ROLLBACK',
  'BEGIN',
  'COMMIT',
  'TRANSACTION',
  'PRAGMA',
  'EXPLAIN',
  'TRUNCATE',
  'SHOW',
  'DESCRIBE',
  'USE',
  'TRUE',
  'FALSE',
  'CURRENT_TIMESTAMP',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CAST',
  'COLLATE',
  'CASCADE',
  'RESTRICT',
  'CONSTRAINT',
  'GENERATED',
  'ALWAYS',
  'IDENTITY',
  'OVER',
  'PARTITION',
  'WINDOW',
  'FETCH',
  'NEXT',
  'ROWS',
  'ONLY',
]);

const STATEMENT_STARTERS = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'DROP',
  'ALTER',
  'WITH',
  'REPLACE',
  'PRAGMA',
  'EXPLAIN',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SHOW',
  'DESCRIBE',
  'USE',
  'TRUNCATE',
];

const CLAUSE_KEYWORDS = [
  'FROM',
  'WHERE',
  'GROUP',
  'HAVING',
  'ORDER',
  'LIMIT',
  'OFFSET',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'VALUES',
  'INTO',
  'SET',
  'TABLE',
  'DISTINCT',
  'BETWEEN',
  'LIKE',
  'UNION',
];

const COMMON_TYPO_MAP: Record<string, string> = {
  SELEC: 'SELECT',
  SELCT: 'SELECT',
  SLECT: 'SELECT',
  SELET: 'SELECT',
  SEECT: 'SELECT',
  SELECTT: 'SELECT',
  SEELCT: 'SELECT',
  CELECT: 'SELECT',
  FORM: 'FROM',
  FRON: 'FROM',
  FRIM: 'FROM',
  FROMM: 'FROM',
  FOM: 'FROM',
  WHER: 'WHERE',
  WHRE: 'WHERE',
  WHARE: 'WHERE',
  WEHRE: 'WHERE',
  HWERE: 'WHERE',
  WHEREE: 'WHERE',
  WHREE: 'WHERE',
  INSER: 'INSERT',
  INSRT: 'INSERT',
  INSET: 'INSERT',
  ISNERT: 'INSERT',
  INOT: 'INTO',
  INTOO: 'INTO',
  VALUS: 'VALUES',
  VALES: 'VALUES',
  VAUES: 'VALUES',
  VALEUS: 'VALUES',
  VAULES: 'VALUES',
  VALUSE: 'VALUES',
  UPDAT: 'UPDATE',
  UPDTE: 'UPDATE',
  UDATE: 'UPDATE',
  DELET: 'DELETE',
  DELTE: 'DELETE',
  DLEETE: 'DELETE',
  CREAT: 'CREATE',
  CRAETE: 'CREATE',
  CERATE: 'CREATE',
  TABL: 'TABLE',
  TABEL: 'TABLE',
  TABKE: 'TABLE',
  TABBLE: 'TABLE',
  TBALE: 'TABLE',
  DROOP: 'DROP',
  DORP: 'DROP',
  ALTR: 'ALTER',
  ATLER: 'ALTER',
  ORDR: 'ORDER',
  ODER: 'ORDER',
  ORBER: 'ORDER',
  ORDRE: 'ORDER',
  GROP: 'GROUP',
  GRUOP: 'GROUP',
  GROUB: 'GROUP',
  GOUP: 'GROUP',
  LIMT: 'LIMIT',
  LIIMT: 'LIMIT',
  LMIIT: 'LIMIT',
  LMIT: 'LIMIT',
  LINIT: 'LIMIT',
  LIIT: 'LIMIT',
  LIMTI: 'LIMIT',
  LIMITT: 'LIMIT',
  LIMI: 'LIMIT',
  JOIM: 'JOIN',
  JION: 'JOIN',
  JONI: 'JOIN',
  INERR: 'INNER',
  LFET: 'LEFT',
  RIGTH: 'RIGHT',
  RGIHT: 'RIGHT',
  HAVNG: 'HAVING',
  HAVIG: 'HAVING',
  HAVIN: 'HAVING',
  DISCTINCT: 'DISTINCT',
  DISTICT: 'DISTINCT',
  DISTNCT: 'DISTINCT',
  BEETWEEN: 'BETWEEN',
  BETWEN: 'BETWEEN',
  LIKEE: 'LIKE',
  PRIMAY: 'PRIMARY',
  PRIMRY: 'PRIMARY',
  PRIMARI: 'PRIMARY',
  UNIQE: 'UNIQUE',
  UNIQU: 'UNIQUE',
  REFRENCES: 'REFERENCES',
  FOREING: 'FOREIGN',
  FORIEGN: 'FOREIGN',
  DEFAUT: 'DEFAULT',
  DEAFULT: 'DEFAULT',
  VLUES: 'VALUES',
  OFFEST: 'OFFSET',
  OFFET: 'OFFSET',
  OFFST: 'OFFSET',
  OFSET: 'OFFSET',
  TRUCATE: 'TRUNCATE',
  TRUNCTAE: 'TRUNCATE',
};

const MERGED_KEYWORD_MAP: Record<string, string> = {
  ORDERBY: 'ORDER BY',
  GROUPBY: 'GROUP BY',
  LEFTJOIN: 'LEFT JOIN',
  RIGHTJOIN: 'RIGHT JOIN',
  INNERJOIN: 'INNER JOIN',
  FULLJOIN: 'FULL JOIN',
  CROSSJOIN: 'CROSS JOIN',
  OUTERJOIN: 'OUTER JOIN',
  INSERTINTO: 'INSERT INTO',
  DELETEFROM: 'DELETE FROM',
  CREATETABLE: 'CREATE TABLE',
  DROPTABLE: 'DROP TABLE',
  ALTERTABLE: 'ALTER TABLE',
  PRIMARYKEY: 'PRIMARY KEY',
  FOREIGNKEY: 'FOREIGN KEY',
  NOTNULL: 'NOT NULL',
  ISNULL: 'IS NULL',
  ISNOTNULL: 'IS NOT NULL',
  IFEXISTS: 'IF EXISTS',
  IFNOTEXISTS: 'IF NOT EXISTS',
};

const DATA_TYPE_TYPO_MAP: Record<string, string> = {
  INTERGER: 'INTEGER',
  INTEGRE: 'INTEGER',
  INTGER: 'INTEGER',
  VARCHR: 'VARCHAR',
  VRACHAR: 'VARCHAR',
  VARCAHR: 'VARCHAR',
  VACHAR: 'VARCHAR',
  BOLEAN: 'BOOLEAN',
  BOOLEA: 'BOOLEAN',
  BOOLEN: 'BOOLEAN',
  DATTIME: 'DATETIME',
  DATETME: 'DATETIME',
  DATATIME: 'DATETIME',
  TIMESTMP: 'TIMESTAMP',
  TIMESTMAP: 'TIMESTAMP',
  DECMAL: 'DECIMAL',
  DECIML: 'DECIMAL',
  NUMERC: 'NUMERIC',
  NUMRIC: 'NUMERIC',
  STRING: 'TEXT',
};

const REPEATABLE_BLOCK_KEYWORDS = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'BY',
  'INTO',
  'SET',
  'TABLE',
  'VALUES',
  'LIMIT',
  'OFFSET',
  'ORDER',
  'GROUP',
  'HAVING',
  'JOIN',
]);

const COMPARISON_OPS = new Set([
  '=',
  '!=',
  '<>',
  '<',
  '>',
  '<=',
  '>=',
  'LIKE',
  'ILIKE',
  'IN',
  'IS',
  'BETWEEN',
]);

const AGGREGATE_FUNCTIONS = new Set([
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'GROUP_CONCAT',
  'STRING_AGG',
  'ARRAY_AGG',
  'TOTAL',
]);

const BUILTIN_FUNCTIONS = new Set([
  ...AGGREGATE_FUNCTIONS,
  'LOWER',
  'UPPER',
  'LENGTH',
  'CHAR_LENGTH',
  'SUBSTR',
  'SUBSTRING',
  'TRIM',
  'LTRIM',
  'RTRIM',
  'REPLACE',
  'CONCAT',
  'COALESCE',
  'IFNULL',
  'NULLIF',
  'ABS',
  'ROUND',
  'FLOOR',
  'CEIL',
  'CEILING',
  'NOW',
  'DATE',
  'TIME',
  'DATETIME',
  'STRFTIME',
  'EXTRACT',
  'DATE_TRUNC',
  'TYPEOF',
  'CAST',
  'IIF',
  'IF',
  'RANDOM',
  'RAND',
  'ROW_NUMBER',
  'RANK',
  'DENSE_RANK',
  'LAG',
  'LEAD',
  'JSON_EXTRACT',
  'JSON_OBJECT',
  'JSON_ARRAY',
  'EXISTS',
]);

function replaceRange(
  sql: string,
  startOffset: number,
  endOffset: number,
  replacement: string,
): string {
  return `${sql.slice(0, startOffset)}${replacement}${sql.slice(endOffset)}`;
}

/** Damerau-Levenshtein distance (treats adjacent transpositions as cost 1). */
export function damerauLevenshtein(a: string, b: string): number {
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();
  const len1 = s1.length;
  const len2 = s2.length;
  if (len1 === 0) return len2;
  if (len2 === 0) return len1;

  const dp: number[][] = Array.from({ length: len1 + 1 }, () =>
    Array.from({ length: len2 + 1 }, () => 0),
  );
  for (let i = 0; i <= len1; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= len2; j += 1) dp[0]![j] = j;

  for (let i = 1; i <= len1; i += 1) {
    for (let j = 1; j <= len2; j += 1) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        s1[i - 1] === s2[j - 2] &&
        s1[i - 2] === s2[j - 1]
      ) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }
  return dp[len1]![len2]!;
}

export function findClosestMatch(
  needle: string,
  candidates: string[],
  maxDistance?: number,
): string | null {
  if (!needle || candidates.length === 0) return null;
  const norm = needle.toLowerCase();
  const limit =
    maxDistance ?? (norm.length <= 3 ? 1 : norm.length <= 6 ? 2 : 3);
  let best: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const cNorm = cand.toLowerCase();
    if (cNorm === norm) return cand;
    const dist = damerauLevenshtein(norm, cNorm);
    if (dist <= limit && dist < bestScore) {
      bestScore = dist;
      best = cand;
    }
  }
  return best;
}

function offsetToLineCol(sql: string, offset: number): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, sql.length));
  let line = 1;
  let column = 1;
  for (let i = 0; i < clamped; i += 1) {
    if (sql[i] === '\n') {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return { line, column };
}

function tokenizeSql(sql: string): {
  tokens: SqlToken[];
  lexicalDiagnostics: SqlDiagnostic[];
} {
  const tokens: SqlToken[] = [];
  const lexicalDiagnostics: SqlDiagnostic[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = () => {
    const ch = sql[i] ?? '';
    i += 1;
    if (ch === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
    return ch;
  };

  while (i < sql.length) {
    const ch = sql[i]!;

    // Whitespace
    if (/\s/.test(ch)) {
      advance();
      continue;
    }

    // Line comment --
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') advance();
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && sql[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      advance();
      advance();
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        lexicalDiagnostics.push({
          id: `unclosed-comment-${startLine}-${startCol}`,
          severity: 'error',
          category: 'SYNTAX',
          title: 'Komentar blok /* tidak ditutup',
          message: `Komentar yang dimulai dengan "/*" pada baris ${startLine}, kolom ${startCol} belum ditutup dengan "*/".`,
          suggestion:
            'Tambahkan "*/" di akhir komentar agar sisa query tidak ikut dianggap komentar.',
          exampleSql: '/* catatan query */\nSELECT * FROM siswa;',
          startLine,
          startColumn: startCol,
          endLine: line,
          endColumn: Math.max(col, startCol + 2),
          quickFix: {
            label: 'Tutup komentar dengan */',
            replacementSql: `${sql} */`,
          },
        });
      }
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      const startOffset = i;
      const startLine = line;
      const startCol = col;
      advance();
      let closed = false;
      let val = '';
      while (i < sql.length) {
        if (sql[i] === "'") {
          advance();
          if (sql[i] === "'") {
            val += "'";
            advance();
            continue;
          }
          closed = true;
          break;
        }
        val += advance();
      }
      const raw = sql.slice(startOffset, i);
      tokens.push({
        type: 'string',
        value: val,
        raw,
        upper: val.toUpperCase(),
        startOffset,
        endOffset: i,
        startLine,
        startColumn: startCol,
        endLine: line,
        endColumn: col,
      });
      if (!closed) {
        lexicalDiagnostics.push({
          id: `unclosed-string-${startLine}-${startCol}`,
          severity: 'error',
          category: 'SYNTAX',
          title: "Tanda petik tunggal (') belum ditutup",
          message: `Teks string yang dimulai di baris ${startLine}, kolom ${startCol} tidak memiliki tanda petik tunggal penutup (').`,
          suggestion:
            "Tutup nilai teks dengan tanda petik tunggal ('). Jika di dalam teks ada apostrof seperti Jum'at, tulis dua kali: 'Jum''at'.",
          exampleSql: "SELECT * FROM siswa WHERE nama = 'Budi';",
          startLine,
          startColumn: startCol,
          endLine: line,
          endColumn: Math.max(col, startCol + 1),
          quickFix: {
            label: "Tambahkan petik penutup (')",
            replacementSql: `${sql}'`,
          },
        });
      }
      continue;
    }

    // Quoted identifiers: "...", `...`, [...]
    if (ch === '"' || ch === '`' || ch === '[') {
      const closeCh = ch === '[' ? ']' : ch;
      const startOffset = i;
      const startLine = line;
      const startCol = col;
      advance();
      let closed = false;
      let val = '';
      while (i < sql.length) {
        if (sql[i] === closeCh) {
          advance();
          if (closeCh !== ']' && sql[i] === closeCh) {
            val += closeCh;
            advance();
            continue;
          }
          closed = true;
          break;
        }
        val += advance();
      }
      const raw = sql.slice(startOffset, i);
      tokens.push({
        type: 'ident',
        value: val,
        raw,
        upper: val.toUpperCase(),
        startOffset,
        endOffset: i,
        startLine,
        startColumn: startCol,
        endLine: line,
        endColumn: col,
      });
      if (!closed) {
        lexicalDiagnostics.push({
          id: `unclosed-ident-${startLine}-${startCol}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Tanda kutip pengenal (${ch}...${closeCh}) belum ditutup`,
          message: `Nama tabel/kolom yang dibuka dengan "${ch}" di baris ${startLine}, kolom ${startCol} belum ditutup dengan "${closeCh}".`,
          suggestion: `Tambahkan "${closeCh}" setelah nama tabel atau kolom. Untuk nilai teks/string, gunakan petik tunggal ('...').`,
          startLine,
          startColumn: startCol,
          endLine: line,
          endColumn: Math.max(col, startCol + 1),
          quickFix: {
            label: `Tambahkan penutup (${closeCh})`,
            replacementSql: `${sql}${closeCh}`,
          },
        });
      }
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const startOffset = i;
      const startLine = line;
      const startCol = col;
      while (i < sql.length && /[0-9.]/.test(sql[i]!)) advance();
      const raw = sql.slice(startOffset, i);
      tokens.push({
        type: 'number',
        value: raw,
        raw,
        upper: raw,
        startOffset,
        endOffset: i,
        startLine,
        startColumn: startCol,
        endLine: line,
        endColumn: col,
      });
      continue;
    }

    // Word / identifier / keyword
    if (/[A-Za-z_]/.test(ch)) {
      const startOffset = i;
      const startLine = line;
      const startCol = col;
      while (i < sql.length && /[A-Za-z0-9_$]/.test(sql[i]!)) advance();
      const raw = sql.slice(startOffset, i);
      tokens.push({
        type: 'word',
        value: raw,
        raw,
        upper: raw.toUpperCase(),
        startOffset,
        endOffset: i,
        startLine,
        startColumn: startCol,
        endLine: line,
        endColumn: col,
      });
      continue;
    }

    // Punctuation
    if ('(),;.'.includes(ch)) {
      const startOffset = i;
      const startLine = line;
      const startCol = col;
      advance();
      tokens.push({
        type: 'punct',
        value: ch,
        raw: ch,
        upper: ch,
        startOffset,
        endOffset: i,
        startLine,
        startColumn: startCol,
        endLine: line,
        endColumn: col,
      });
      continue;
    }

    // Operators (2-char or 1-char)
    const startOffset = i;
    const startLine = line;
    const startCol = col;
    const two = sql.slice(i, i + 2);
    if (['<>', '!=', '<=', '>=', '||', '::', '->>', '->'].includes(two)) {
      advance();
      advance();
    } else {
      advance();
    }
    const raw = sql.slice(startOffset, i);
    tokens.push({
      type: 'operator',
      value: raw,
      raw,
      upper: raw,
      startOffset,
      endOffset: i,
      startLine,
      startColumn: startCol,
      endLine: line,
      endColumn: col,
    });
  }

  return { tokens, lexicalDiagnostics };
}

function splitStatements(tokens: SqlToken[]): SqlToken[][] {
  const stmts: SqlToken[][] = [];
  let current: SqlToken[] = [];
  for (const tok of tokens) {
    if (tok.type === 'punct' && tok.value === ';') {
      if (current.length > 0) {
        stmts.push(current);
        current = [];
      }
    } else {
      current.push(tok);
    }
  }
  if (current.length > 0) stmts.push(current);
  return stmts;
}

function countTupleItems(tokens: SqlToken[], openParenIdx: number): {
  count: number;
  closeIdx: number;
} {
  let depth = 0;
  let commas = 0;
  let hasContent = false;
  for (let i = openParenIdx; i < tokens.length; i += 1) {
    const t = tokens[i]!;
    if (t.type === 'punct' && t.value === '(') {
      depth += 1;
      if (depth > 1) hasContent = true;
    } else if (t.type === 'punct' && t.value === ')') {
      depth -= 1;
      if (depth === 0) {
        return { count: hasContent ? commas + 1 : 0, closeIdx: i };
      }
    } else if (depth === 1 && t.type === 'punct' && t.value === ',') {
      commas += 1;
    } else if (depth >= 1) {
      hasContent = true;
    }
  }
  return { count: -1, closeIdx: -1 };
}

function findMatchingTable(
  name: string,
  tables: string[],
): { exact: string | null; closest: string | null } {
  const lower = name.toLowerCase();
  const exact = tables.find((t) => t.toLowerCase() === lower) ?? null;
  if (exact) return { exact, closest: null };
  return { exact: null, closest: findClosestMatch(name, tables) };
}

/**
 * Real-time static SQL analyzer with schema awareness, dialect checks,
 * typo correction, clause order validation, and 1-click quick fixes.
 */
export function analyzeSqlQuery(
  sql: string,
  ctx: SqlSchemaContext,
): SqlDiagnostic[] {
  if (!sql.trim()) return [];

  const { tokens, lexicalDiagnostics } = tokenizeSql(sql);
  const diagnostics: SqlDiagnostic[] = [...lexicalDiagnostics];

  // 1. Balanced parentheses check across full query
  const parenStack: SqlToken[] = [];
  for (const tok of tokens) {
    if (tok.type === 'punct' && tok.value === '(') {
      parenStack.push(tok);
    } else if (tok.type === 'punct' && tok.value === ')') {
      if (parenStack.length === 0) {
        diagnostics.push({
          id: `extra-rparen-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: 'Tanda kurung tutup ")" berlebih',
          message: `Ditemukan tanda kurung tutup ")" pada baris ${tok.startLine}, kolom ${tok.startColumn} yang tidak memiliki pasangan kurung buka "(".`,
          suggestion:
            'Hapus tanda kurung tutup berlebih tersebut atau tambahkan kurung buka "(" yang sesuai.',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Hapus ")" berlebih',
            replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, ''),
          },
        });
      } else {
        parenStack.pop();
      }
    }
  }
  for (const openTok of parenStack) {
    diagnostics.push({
      id: `unclosed-lparen-${openTok.startLine}-${openTok.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Tanda kurung buka "(" belum ditutup',
      message: `Tanda kurung buka "(" pada baris ${openTok.startLine}, kolom ${openTok.startColumn} belum memiliki pasangan ")".`,
      suggestion:
        'Tambahkan tanda kurung tutup ")" di akhir ekspresi, fungsi, daftar kolom, atau VALUES.',
      startLine: openTok.startLine,
      startColumn: openTok.startColumn,
      endLine: openTok.endLine,
      endColumn: openTok.endColumn,
      quickFix: {
        label: 'Tambahkan ")" di akhir query',
        replacementSql: `${sql.trimEnd()})`,
      },
    });
  }

  // 2. Analyze each statement separated by ';'
  const statements = splitStatements(tokens);
  const cteNames = new Set<string>();

  for (const stmt of statements) {
    if (stmt.length === 0) continue;
    const first = stmt[0]!;

    // 2a. Check statement starter keyword typo
    if (first.type === 'word' && !SQL_KEYWORDS.has(first.upper)) {
      const knownTypo =
        COMMON_TYPO_MAP[first.upper] ??
        findClosestMatch(first.upper, STATEMENT_STARTERS, 2);
      if (knownTypo) {
        diagnostics.push({
          id: `starter-typo-${first.startLine}-${first.startColumn}`,
          severity: 'error',
          category: 'TYPO',
          title: `Salah ketik perintah SQL: "${first.raw}"`,
          message: `Perintah "${first.raw}" pada baris ${first.startLine}, kolom ${first.startColumn} tidak dikenali. Kemungkinan maksud Anda adalah "${knownTypo}".`,
          suggestion: `Ubah "${first.raw}" menjadi "${knownTypo}".`,
          exampleSql:
            knownTypo === 'SELECT'
              ? 'SELECT * FROM nama_tabel;'
              : knownTypo === 'INSERT'
                ? "INSERT INTO nama_tabel (kolom) VALUES ('nilai');"
                : knownTypo === 'UPDATE'
                  ? "UPDATE nama_tabel SET kolom = 'nilai' WHERE id = 1;"
                  : `${knownTypo} ...`,
          startLine: first.startLine,
          startColumn: first.startColumn,
          endLine: first.endLine,
          endColumn: first.endColumn,
          quickFix: {
            label: `Ubah "${first.raw}" → "${knownTypo}"`,
            replacementSql: replaceRange(
              sql,
              first.startOffset,
              first.endOffset,
              knownTypo,
            ),
          },
        });
      }
    }

    // Track CTE names in WITH ... AS (...)
    if (first.upper === 'WITH') {
      for (let i = 1; i < stmt.length - 1; i += 1) {
        const t = stmt[i]!;
        const next = stmt[i + 1]!;
        if (
          (t.type === 'word' || t.type === 'ident') &&
          next.upper === 'AS' &&
          !SQL_KEYWORDS.has(t.upper)
        ) {
          cteNames.add(t.value.toLowerCase());
        }
      }
    }

    // 2b. Per-token checks: double comma, trailing comma, = NULL, keyword typos, dialect mismatches
    let depth = 0;
    for (let i = 0; i < stmt.length; i += 1) {
      const tok = stmt[i]!;
      const prev = i > 0 ? stmt[i - 1]! : null;
      const next = i + 1 < stmt.length ? stmt[i + 1]! : null;

      if (tok.type === 'punct' && tok.value === '(') depth += 1;
      if (tok.type === 'punct' && tok.value === ')') depth = Math.max(0, depth - 1);

      // Double comma: ,,
      if (
        tok.type === 'punct' &&
        tok.value === ',' &&
        next?.type === 'punct' &&
        next.value === ','
      ) {
        diagnostics.push({
          id: `double-comma-${next.startLine}-${next.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: 'Tanda koma ganda (,,)',
          message: `Terdapat dua tanda koma berurutan di baris ${next.startLine}, kolom ${next.startColumn} tanpa nilai atau kolom di antaranya.`,
          suggestion: 'Hapus salah satu tanda koma atau isi kolom/nilai yang terlewat.',
          startLine: next.startLine,
          startColumn: next.startColumn,
          endLine: next.endLine,
          endColumn: next.endColumn,
          quickFix: {
            label: 'Hapus koma ganda',
            replacementSql: replaceRange(sql, next.startOffset, next.endOffset, ''),
          },
        });
      }

      // Duplicate consecutive SQL keywords (e.g. SELECT SELECT, FROM FROM, WHERE WHERE)
      if (
        tok.type === 'word' &&
        next?.type === 'word' &&
        tok.upper === next.upper &&
        REPEATABLE_BLOCK_KEYWORDS.has(tok.upper)
      ) {
        diagnostics.push({
          id: `dup-kw-${next.startLine}-${next.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Kata kunci "${tok.upper}" ditulis dua kali berurutan`,
          message: `Kata kunci "${next.raw}" pada baris ${next.startLine}, kolom ${next.startColumn} tertulis ganda setelah "${tok.raw}".`,
          suggestion: `Hapus salah satu "${tok.upper}" yang berlebih.`,
          startLine: next.startLine,
          startColumn: next.startColumn,
          endLine: next.endLine,
          endColumn: next.endColumn,
          quickFix: {
            label: `Hapus "${next.raw}" duplikat`,
            replacementSql: replaceRange(sql, tok.endOffset, next.endOffset, ''),
          },
        });
      }

      // Leading comma right after SELECT, '(', SET, BY
      if (
        tok.type === 'punct' &&
        tok.value === ',' &&
        prev &&
        ((prev.type === 'punct' && prev.value === '(') ||
          ['SELECT', 'DISTINCT', 'SET', 'BY'].includes(prev.upper))
      ) {
        diagnostics.push({
          id: `leading-comma-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Tanda koma tidak valid setelah "${prev.raw}"`,
          message: `Ada tanda koma "," tepat setelah "${prev.raw}" pada baris ${tok.startLine}, kolom ${tok.startColumn} tanpa nama kolom sebelumnya.`,
          suggestion: 'Hapus tanda koma tersebut.',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Hapus koma yang salah tempat',
            replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, ''),
          },
        });
      }

      // Trailing comma before clause keyword or ')'
      if (
        tok.type === 'punct' &&
        tok.value === ',' &&
        next &&
        ((next.type === 'punct' && next.value === ')') ||
          ['FROM', 'WHERE', 'SET', 'GROUP', 'ORDER', 'LIMIT', 'HAVING', 'VALUES'].includes(
            next.upper,
          ))
      ) {
        diagnostics.push({
          id: `trailing-comma-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Koma berlebih sebelum "${next.raw}"`,
          message: `SQL tidak mengizinkan tanda koma "," tepat sebelum "${next.raw}" (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: `Hapus tanda koma "," sebelum "${next.raw}".`,
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Hapus koma berlebih',
            replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, ''),
          },
        });
      }

      // Double equals (==) in SQL (invalid in MySQL & PostgreSQL, non-standard in SQLite)
      if (
        tok.type === 'operator' &&
        tok.value === '=' &&
        next?.type === 'operator' &&
        next.value === '=' &&
        tok.endOffset === next.startOffset
      ) {
        diagnostics.push({
          id: `double-equals-${tok.startLine}-${tok.startColumn}`,
          severity: ctx.engine === 'sqlite' ? 'warning' : 'error',
          category: 'DIALECT',
          title: 'Operator "==" bukan standar SQL',
          message: `SQL menggunakan satu tanda sama dengan "=" untuk perbandingan, bukan "==" (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: 'Ubah "==" menjadi "=" agar valid di semua database (SQLite, MySQL, PostgreSQL).',
          exampleSql: 'SELECT * FROM siswa WHERE id = 1;',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: next.endLine,
          endColumn: next.endColumn,
          quickFix: {
            label: 'Ubah "==" → "="',
            replacementSql: replaceRange(sql, tok.startOffset, next.endOffset, '='),
          },
        });
      }

      // C-style logical AND (&&) instead of SQL AND
      if (
        tok.type === 'operator' &&
        tok.value === '&' &&
        next?.type === 'operator' &&
        next.value === '&' &&
        tok.endOffset === next.startOffset
      ) {
        diagnostics.push({
          id: `c-and-${tok.startLine}-${tok.startColumn}`,
          severity: ctx.engine === 'mysql' ? 'warning' : 'error',
          category: 'SYNTAX',
          title: 'Operator "&&" tidak valid di SQL',
          message: `Di SQL (khususnya ${ctx.engine.toUpperCase()}), gunakan kata kunci "AND" alih-alih "&&" untuk menggabungkan dua kondisi (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: 'Ganti "&&" menjadi "AND".',
          exampleSql: "SELECT * FROM siswa WHERE kelas = 11 AND aktif = 1;",
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: next.endLine,
          endColumn: next.endColumn,
          quickFix: {
            label: 'Ubah "&&" → "AND"',
            replacementSql: replaceRange(sql, tok.startOffset, next.endOffset, 'AND'),
          },
        });
      }

      // Using '=' with '%' wildcard string instead of LIKE
      if (
        tok.type === 'operator' &&
        tok.value === '=' &&
        next?.type === 'string' &&
        next.value.includes('%')
      ) {
        const isUpdateSetAssignment =
          first.upper === 'UPDATE' &&
          stmt.slice(0, i).some((t) => t.upper === 'SET') &&
          !stmt.slice(0, i).some((t) => t.upper === 'WHERE');
        if (!isUpdateSetAssignment) {
          diagnostics.push({
            id: `eq-wildcard-${tok.startLine}-${tok.startColumn}`,
            severity: 'warning',
            category: 'SYNTAX',
            title: 'Memakai "=" dengan wildcard "%" (seharusnya LIKE)',
            message: `Tanda "=" mencocokkan teks persis termasuk karakter "%" secara harfiah (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
            suggestion: 'Gunakan operator "LIKE" jika Anda ingin mencari teks yang mengandung pola "%".',
            exampleSql: "SELECT * FROM siswa WHERE nama LIKE '%budi%';",
            startLine: tok.startLine,
            startColumn: tok.startColumn,
            endLine: next.endLine,
            endColumn: next.endColumn,
            quickFix: {
              label: 'Ubah "=" → "LIKE"',
              replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, 'LIKE'),
            },
          });
        }
      }

      // BETWEEN a, b instead of BETWEEN a AND b
      if (
        tok.upper === 'BETWEEN' &&
        stmt[i + 1] &&
        stmt[i + 2]?.type === 'punct' &&
        stmt[i + 2]!.value === ','
      ) {
        const commaTok = stmt[i + 2]!;
        diagnostics.push({
          id: `between-comma-${commaTok.startLine}-${commaTok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: 'BETWEEN memakai koma "," (seharusnya AND)',
          message: `Sintaks BETWEEN wajib menggunakan "AND" di antara batas bawah dan batas atas, bukan tanda koma "," (baris ${commaTok.startLine}, kolom ${commaTok.startColumn}).`,
          suggestion: 'Ganti tanda koma "," menjadi "AND".',
          exampleSql: 'SELECT * FROM nilai WHERE skor BETWEEN 70 AND 90;',
          startLine: commaTok.startLine,
          startColumn: commaTok.startColumn,
          endLine: commaTok.endLine,
          endColumn: commaTok.endColumn,
          quickFix: {
            label: 'Ubah "," → "AND"',
            replacementSql: replaceRange(
              sql,
              commaTok.startOffset,
              commaTok.endOffset,
              ' AND',
            ),
          },
        });
      }

      // IN without parentheses: WHERE kelas IN '10', '11' or WHERE id IN 1, 2
      if (
        tok.upper === 'IN' &&
        next &&
        !(next.type === 'punct' && next.value === '(') &&
        (next.type === 'string' ||
          next.type === 'number' ||
          stmt[i + 2]?.value === ',')
      ) {
        let endIdx = i + 1;
        while (
          endIdx + 2 < stmt.length &&
          stmt[endIdx + 1]?.type === 'punct' &&
          stmt[endIdx + 1]!.value === ','
        ) {
          endIdx += 2;
        }
        const lastVal = stmt[endIdx]!;
        const innerSlice = sql.slice(next.startOffset, lastVal.endOffset);
        diagnostics.push({
          id: `in-no-parens-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: 'Daftar nilai setelah IN wajib dibungkus tanda kurung (...)',
          message: `Operator IN pada baris ${tok.startLine}, kolom ${tok.startColumn} harus diikuti tanda kurung buka dan tutup "(...)".`,
          suggestion: `Bungkus daftar nilai dengan tanda kurung: IN (${innerSlice}).`,
          exampleSql: "SELECT * FROM siswa WHERE kelas IN ('10', '11', '12');",
          startLine: next.startLine,
          startColumn: next.startColumn,
          endLine: lastVal.endLine,
          endColumn: lastVal.endColumn,
          quickFix: {
            label: `Bungkus dengan (${innerSlice})`,
            replacementSql: replaceRange(
              sql,
              next.startOffset,
              lastVal.endOffset,
              `(${innerSlice})`,
            ),
          },
        });
      }

      // ORDER BY col ASCENDING / DESCENDING
      if (
        tok.type === 'word' &&
        (tok.upper === 'ASCENDING' || tok.upper === 'DESCENDING')
      ) {
        const shortDir = tok.upper === 'ASCENDING' ? 'ASC' : 'DESC';
        diagnostics.push({
          id: `order-dir-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Gunakan "${shortDir}" bukan "${tok.raw}"`,
          message: `SQL memakai singkatan "${shortDir}" (bukan "${tok.raw}") untuk menentukan arah pengurutan di ORDER BY (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: `Ubah "${tok.raw}" menjadi "${shortDir}".`,
          exampleSql: `SELECT * FROM siswa ORDER BY id ${shortDir};`,
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: `Ubah "${tok.raw}" → "${shortDir}"`,
            replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, shortDir),
          },
        });
      }

      // Comparison with NULL using =, !=, <>
      if (
        tok.type === 'operator' &&
        ['=', '!=', '<>'].includes(tok.value) &&
        next?.upper === 'NULL' &&
        prev?.upper !== 'SET'
      ) {
        // Ignore UPDATE ... SET col = NULL (valid assignment!)
        const isUpdateSetAssignment =
          first.upper === 'UPDATE' &&
          stmt.slice(0, i).some((t) => t.upper === 'SET') &&
          !stmt.slice(0, i).some((t) => t.upper === 'WHERE');

        if (!isUpdateSetAssignment) {
          const replacement = tok.value === '=' ? 'IS NULL' : 'IS NOT NULL';
          diagnostics.push({
            id: `null-compare-${tok.startLine}-${tok.startColumn}`,
            severity: 'warning',
            category: 'SYNTAX',
            title: `Perbandingan dengan NULL memakai "${tok.value} NULL"`,
            message: `Di SQL, membandingkan NULL dengan "${tok.value} NULL" (baris ${tok.startLine}, kolom ${tok.startColumn}) selalu bernilai UNKNOWN/salah, bukan benar.`,
            suggestion: `Gunakan "${replacement}" untuk mengecek nilai kosong (NULL).`,
            exampleSql: `SELECT * FROM siswa WHERE email ${replacement};`,
            startLine: tok.startLine,
            startColumn: tok.startColumn,
            endLine: next.endLine,
            endColumn: next.endColumn,
            quickFix: {
              label: `Ubah menjadi "${replacement}"`,
              replacementSql: replaceRange(
                sql,
                tok.startOffset,
                next.endOffset,
                replacement,
              ),
            },
          });
        }
      }

      // Merged two-word SQL keywords (e.g. ORDERBY, GROUPBY, LEFTJOIN, PRIMARYKEY, NOTNULL)
      if (
        tok.type === 'word' &&
        !SQL_KEYWORDS.has(tok.upper) &&
        MERGED_KEYWORD_MAP[tok.upper] &&
        !(tok.upper === 'ISNULL' && next?.type === 'punct' && next.value === '(')
      ) {
        const isKnownTable = ctx.tables.some(
          (t) => t.toLowerCase() === tok.value.toLowerCase(),
        );
        const isKnownCol = Object.values(ctx.columnsByTable).some((cols) =>
          cols.some((c) => c.toLowerCase() === tok.value.toLowerCase()),
        );
        if (!isKnownTable && !isKnownCol) {
          const splitKw = MERGED_KEYWORD_MAP[tok.upper]!;
          diagnostics.push({
            id: `merged-kw-${tok.startLine}-${tok.startColumn}`,
            severity: 'error',
            category: 'TYPO',
            title: `Kurang spasi pada kata kunci "${tok.raw}"`,
            message: `Kata "${tok.raw}" pada baris ${tok.startLine}, kolom ${tok.startColumn} seharusnya dipisah dengan spasi menjadi "${splitKw}".`,
            suggestion: `Ubah "${tok.raw}" menjadi "${splitKw}".`,
            startLine: tok.startLine,
            startColumn: tok.startColumn,
            endLine: tok.endLine,
            endColumn: tok.endColumn,
            quickFix: {
              label: `Pisahkan "${tok.raw}" → "${splitKw}"`,
              replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, splitKw),
            },
          });
        }
      }

      // Mid-query keyword typo: dictionary + context-aware fuzzy match (e.g. "FROM Siswa linit 1", "FROM Siswa liit 1", "FROM Siswa whr id = 1")
      if (i > 0 && tok.type === 'word' && !SQL_KEYWORDS.has(tok.upper) && !MERGED_KEYWORD_MAP[tok.upper]) {
        const isKnownTable = ctx.tables.some(
          (t) => t.toLowerCase() === tok.value.toLowerCase(),
        );
        const isKnownCol = Object.values(ctx.columnsByTable).some((cols) =>
          cols.some((c) => c.toLowerCase() === tok.value.toLowerCase()),
        );
        if (!isKnownTable && !isKnownCol && prev?.value !== '.' && prev?.upper !== 'AS') {
          let expected: string | null = COMMON_TYPO_MAP[tok.upper] ?? null;

          // Contextual fuzzy detection for typos not in static dictionary
          if (!expected && next) {
            const prevIsExprEnd =
              prev != null &&
              (prev.type === 'word' ||
                prev.type === 'ident' ||
                prev.type === 'number' ||
                prev.type === 'string' ||
                prev.value === ')' ||
                prev.value === '*') &&
              !['SELECT', 'FROM', 'JOIN', 'INTO', 'TABLE', 'UPDATE', 'SET', 'WHERE', 'AND', 'OR', 'ON', 'HAVING', 'BY'].includes(
                prev.upper,
              ) &&
              prev.type !== 'operator' &&
              prev.value !== ',';

            if (next.type === 'number' && prevIsExprEnd) {
              expected = findClosestMatch(tok.upper, ['LIMIT', 'OFFSET'], 2);
            } else if (next.upper === 'BY' && prevIsExprEnd) {
              expected = findClosestMatch(tok.upper, ['ORDER', 'GROUP', 'PARTITION'], 2);
            } else if (next.upper === 'JOIN' && prevIsExprEnd) {
              expected = findClosestMatch(
                tok.upper,
                ['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL'],
                2,
              );
            } else if (
              prevIsExprEnd &&
              (next.type === 'word' || next.type === 'ident') &&
              stmt[i + 2] &&
              (COMPARISON_OPS.has(stmt[i + 2]!.upper) ||
                COMPARISON_OPS.has(stmt[i + 2]!.value))
            ) {
              expected = findClosestMatch(tok.upper, ['WHERE', 'HAVING', 'ON'], 2);
            } else if (
              prevIsExprEnd &&
              (next.type === 'word' || next.type === 'ident') &&
              stmt[i + 2]?.upper === 'ON'
            ) {
              expected = findClosestMatch(tok.upper, ['JOIN'], 2);
            }
          }

          if (expected) {
            diagnostics.push({
              id: `mid-typo-${tok.startLine}-${tok.startColumn}`,
              severity: 'error',
              category: 'TYPO',
              title: `Salah ketik kata kunci SQL: "${tok.raw}"`,
              message: `Kata "${tok.raw}" pada baris ${tok.startLine}, kolom ${tok.startColumn} kemungkinan salah ketik dari kata kunci "${expected}".`,
              suggestion: `Ganti "${tok.raw}" menjadi "${expected}".`,
              startLine: tok.startLine,
              startColumn: tok.startColumn,
              endLine: tok.endLine,
              endColumn: tok.endColumn,
              quickFix: {
                label: `Ubah "${tok.raw}" → "${expected}"`,
                replacementSql: replaceRange(
                  sql,
                  tok.startOffset,
                  tok.endOffset,
                  expected,
                ),
              },
            });
          }
        }
      }

      // Dialect checks (SQLite / MySQL / PostgreSQL)
      if (ctx.engine === 'sqlite' && tok.upper === 'AUTO_INCREMENT') {
        diagnostics.push({
          id: `dialect-ai-sqlite-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: 'AUTO_INCREMENT tidak valid di SQLite',
          message: `Anda menggunakan "AUTO_INCREMENT" (sintaks MySQL), padahal koneksi aktif adalah SQLite (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion:
            'Di SQLite, tulis "AUTOINCREMENT" tanpa garis bawah, dan tipe kolomnya wajib "INTEGER PRIMARY KEY AUTOINCREMENT".',
          exampleSql: 'CREATE TABLE siswa (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT NOT NULL\n);',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Ubah ke AUTOINCREMENT (SQLite)',
            replacementSql: replaceRange(
              sql,
              tok.startOffset,
              tok.endOffset,
              'AUTOINCREMENT',
            ),
          },
        });
      }

      if (ctx.engine === 'mysql' && tok.upper === 'AUTOINCREMENT') {
        diagnostics.push({
          id: `dialect-ai-mysql-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: 'AUTOINCREMENT tidak valid di MySQL',
          message: `Anda menggunakan "AUTOINCREMENT" (sintaks SQLite), padahal koneksi aktif adalah MySQL (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: 'Di MySQL, gunakan "AUTO_INCREMENT" dengan garis bawah.',
          exampleSql: 'CREATE TABLE siswa (\n  id INT PRIMARY KEY AUTO_INCREMENT,\n  nama VARCHAR(100) NOT NULL\n);',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Ubah ke AUTO_INCREMENT (MySQL)',
            replacementSql: replaceRange(
              sql,
              tok.startOffset,
              tok.endOffset,
              'AUTO_INCREMENT',
            ),
          },
        });
      }

      if (
        ctx.engine === 'postgres' &&
        (tok.upper === 'AUTOINCREMENT' || tok.upper === 'AUTO_INCREMENT')
      ) {
        diagnostics.push({
          id: `dialect-ai-pg-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: `${tok.raw} tidak didukung di PostgreSQL`,
          message: `PostgreSQL tidak menggunakan "${tok.raw}" untuk penomoran otomatis (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion:
            'Gunakan tipe data "SERIAL PRIMARY KEY" atau "INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY".',
          exampleSql: 'CREATE TABLE siswa (\n  id SERIAL PRIMARY KEY,\n  nama TEXT NOT NULL\n);',
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
        });
      }

      if (ctx.engine !== 'postgres' && tok.upper === 'ILIKE') {
        diagnostics.push({
          id: `dialect-ilike-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: `Operator ILIKE hanya tersedia di PostgreSQL`,
          message: `Koneksi aktif adalah ${ctx.engine.toUpperCase()} yang tidak mendukung operator "ILIKE" (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion:
            'Gunakan "LIKE" (SQLite/MySQL umumnya sudah case-insensitive untuk ASCII) atau "LOWER(kolom) LIKE LOWER(\'%kata%\')".',
          exampleSql: "SELECT * FROM siswa WHERE LOWER(nama) LIKE LOWER('%budi%');",
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: 'Ubah ILIKE → LIKE',
            replacementSql: replaceRange(sql, tok.startOffset, tok.endOffset, 'LIKE'),
          },
        });
      }

      if (ctx.engine === 'postgres' && tok.type === 'ident' && tok.raw.startsWith('`')) {
        diagnostics.push({
          id: `dialect-backtick-pg-${tok.startLine}-${tok.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: 'Tanda backtick (`) tidak valid di PostgreSQL',
          message: `PostgreSQL tidak memakai backtick (\`${tok.value}\`) untuk mengutip nama tabel/kolom (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
          suggestion: `Gunakan tanda kutip ganda "${tok.value}" di PostgreSQL.`,
          startLine: tok.startLine,
          startColumn: tok.startColumn,
          endLine: tok.endLine,
          endColumn: tok.endColumn,
          quickFix: {
            label: `Ubah menjadi "${tok.value}"`,
            replacementSql: replaceRange(
              sql,
              tok.startOffset,
              tok.endOffset,
              `"${tok.value}"`,
            ),
          },
        });
      }

      // JOIN without ON / USING (top-level only)
      if (
        depth === 0 &&
        tok.upper === 'JOIN' &&
        prev?.upper !== 'CROSS' &&
        prev?.upper !== 'NATURAL'
      ) {
        let foundJoinCond = false;
        for (let k = i + 1; k < stmt.length; k += 1) {
          const kt = stmt[k]!;
          if (kt.upper === 'ON' || kt.upper === 'USING') {
            foundJoinCond = true;
            break;
          }
          if (
            ['JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'WHERE', 'GROUP', 'ORDER', 'LIMIT'].includes(
              kt.upper,
            )
          ) {
            break;
          }
        }
        if (!foundJoinCond && i + 1 < stmt.length) {
          diagnostics.push({
            id: `join-no-on-${tok.startLine}-${tok.startColumn}`,
            severity: 'warning',
            category: 'SYNTAX',
            title: 'JOIN belum memiliki kondisi ON / USING',
            message: `Klausa JOIN pada baris ${tok.startLine}, kolom ${tok.startColumn} tidak memiliki kondisi penghubung "ON ...".`,
            suggestion:
              'Tambahkan "ON tabel_a.id = tabel_b.tabel_a_id" agar kedua tabel terhubung dengan benar (atau gunakan CROSS JOIN jika memang ingin semua kombinasi).',
            exampleSql:
              'SELECT * FROM siswa JOIN kelas ON siswa.kelas_id = kelas.id;',
            startLine: tok.startLine,
            startColumn: tok.startColumn,
            endLine: tok.endLine,
            endColumn: tok.endColumn,
          });
        }
      }
    }

    // 2c. Statement-specific structural & clause-order checks
    if (first.upper === 'SELECT') {
      analyzeSelectStatement(sql, stmt, ctx, diagnostics);
    } else if (first.upper === 'INSERT') {
      analyzeInsertStatement(sql, stmt, ctx, diagnostics);
    } else if (first.upper === 'UPDATE') {
      analyzeUpdateStatement(sql, stmt, diagnostics);
    } else if (first.upper === 'DELETE') {
      analyzeDeleteStatement(sql, stmt, diagnostics);
    } else if (first.upper === 'CREATE') {
      analyzeCreateStatement(sql, stmt, ctx, diagnostics);
    } else if (first.upper === 'DROP' || first.upper === 'ALTER') {
      analyzeDropOrAlterStatement(sql, stmt, diagnostics);
    }

    // 2d. Schema-aware table & column checks (when tables are known)
    if (ctx.tables.length > 0) {
      analyzeSchemaReferences(sql, stmt, ctx, cteNames, diagnostics);
    }
  }

  return deduplicateDiagnostics(diagnostics);
}

function analyzeSelectStatement(
  sql: string,
  stmt: SqlToken[],
  ctx: SqlSchemaContext,
  diagnostics: SqlDiagnostic[],
): void {
  // Top-level clause indices
  let depth = 0;
  let fromIdx = -1;
  let whereIdx = -1;
  let groupIdx = -1;
  let havingIdx = -1;
  let orderIdx = -1;
  let limitIdx = -1;
  let offsetIdx = -1;

  for (let i = 0; i < stmt.length; i += 1) {
    const t = stmt[i]!;
    if (t.type === 'punct' && t.value === '(') depth += 1;
    else if (t.type === 'punct' && t.value === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (t.upper === 'FROM' && fromIdx === -1) fromIdx = i;
      else if (t.upper === 'WHERE' && whereIdx === -1) whereIdx = i;
      else if (t.upper === 'GROUP' && groupIdx === -1) groupIdx = i;
      else if (t.upper === 'HAVING' && havingIdx === -1) havingIdx = i;
      else if (t.upper === 'ORDER' && orderIdx === -1) orderIdx = i;
      else if (t.upper === 'LIMIT' && limitIdx === -1) limitIdx = i;
      else if (t.upper === 'OFFSET' && offsetIdx === -1) offsetIdx = i;
    }
  }

  // SQL Server dialect: SELECT TOP N ...
  if (
    stmt[1]?.upper === 'TOP' &&
    stmt[2]?.type === 'number' &&
    stmt.length >= 4
  ) {
    const topTok = stmt[1]!;
    const numTok = stmt[2]!;
    const lastTok = stmt[stmt.length - 1]!;
    const withLimit = replaceRange(
      sql,
      lastTok.endOffset,
      lastTok.endOffset,
      ` LIMIT ${numTok.raw}`,
    );
    const fixedSql = replaceRange(
      withLimit,
      topTok.startOffset,
      numTok.endOffset,
      '',
    ).replace(/SELECT\s{2,}/i, 'SELECT ');
    diagnostics.push({
      id: `dialect-select-top-${topTok.startLine}-${topTok.startColumn}`,
      severity: 'error',
      category: 'DIALECT',
      title: `"SELECT TOP ${numTok.raw}" tidak didukung di ${ctx.engine.toUpperCase()}`,
      message: `Sintaks "TOP ${numTok.raw}" hanya dipakai di SQL Server (baris ${topTok.startLine}, kolom ${topTok.startColumn}).`,
      suggestion: `Di ${ctx.engine.toUpperCase()}, gunakan klausa "LIMIT ${numTok.raw}" di bagian akhir query.`,
      exampleSql: `SELECT * FROM siswa LIMIT ${numTok.raw};`,
      startLine: topTok.startLine,
      startColumn: topTok.startColumn,
      endLine: numTok.endLine,
      endColumn: numTok.endColumn,
      quickFix: {
        label: `Ubah menjadi LIMIT ${numTok.raw}`,
        replacementSql: fixedSql,
      },
    });
  }

  // SELECT * siswa (missing FROM keyword)
  if (
    fromIdx === -1 &&
    stmt[1]?.value === '*' &&
    stmt[2] &&
    (stmt[2]!.type === 'word' || stmt[2]!.type === 'ident') &&
    !SQL_KEYWORDS.has(stmt[2]!.upper)
  ) {
    const tblTok = stmt[2]!;
    diagnostics.push({
      id: `select-missing-from-${tblTok.startLine}-${tblTok.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: `Kata kunci "FROM" hilang sebelum "${tblTok.raw}"`,
      message: `Setelah "SELECT *" wajib diikuti kata kunci "FROM" sebelum nama tabel "${tblTok.raw}" (baris ${tblTok.startLine}, kolom ${tblTok.startColumn}).`,
      suggestion: `Sisipkan "FROM" sebelum "${tblTok.raw}".`,
      exampleSql: `SELECT * FROM ${tblTok.raw};`,
      startLine: tblTok.startLine,
      startColumn: tblTok.startColumn,
      endLine: tblTok.endLine,
      endColumn: tblTok.endColumn,
      quickFix: {
        label: `Sisipkan "FROM" sebelum "${tblTok.raw}"`,
        replacementSql: replaceRange(
          sql,
          tblTok.startOffset,
          tblTok.startOffset,
          'FROM ',
        ),
      },
    });
  }

  // SELECT FROM ... (missing projection)
  if (fromIdx === 1) {
    const fromTok = stmt[fromIdx]!;
    diagnostics.push({
      id: `select-empty-cols-${fromTok.startLine}-${fromTok.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Daftar kolom setelah SELECT masih kosong',
      message: `Setelah kata kunci SELECT harus ada nama kolom atau tanda "*" sebelum FROM (baris ${fromTok.startLine}, kolom ${fromTok.startColumn}).`,
      suggestion: 'Tulis "*" untuk mengambil semua kolom, atau sebutkan nama kolom seperti "SELECT id, nama FROM ...".',
      exampleSql: 'SELECT * FROM siswa;',
      startLine: stmt[0]!.startLine,
      startColumn: stmt[0]!.startColumn,
      endLine: fromTok.endLine,
      endColumn: fromTok.endColumn,
      quickFix: {
        label: 'Sisipkan "*" setelah SELECT',
        replacementSql: replaceRange(
          sql,
          stmt[0]!.endOffset,
          fromTok.startOffset,
          ' * ',
        ),
      },
    });
  }

  // Clause order: WHERE before FROM
  if (whereIdx !== -1 && fromIdx !== -1 && whereIdx < fromIdx) {
    const wt = stmt[whereIdx]!;
    diagnostics.push({
      id: `order-where-from-${wt.startLine}-${wt.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Urutan klausa salah: WHERE muncul sebelum FROM',
      message: `Klausa WHERE (baris ${wt.startLine}, kolom ${wt.startColumn}) ditulis sebelum FROM. Urutan baku SQL adalah: SELECT → FROM → WHERE → GROUP BY → HAVING → ORDER BY → LIMIT.`,
      suggestion: 'Pindahkan klausa FROM nama_tabel sebelum klausa WHERE.',
      exampleSql: 'SELECT * FROM siswa WHERE kelas = 11;',
      startLine: wt.startLine,
      startColumn: wt.startColumn,
      endLine: wt.endLine,
      endColumn: wt.endColumn,
    });
  }

  // ORDER BY before WHERE
  if (orderIdx !== -1 && whereIdx !== -1 && orderIdx < whereIdx) {
    const ot = stmt[orderIdx]!;
    diagnostics.push({
      id: `order-orderby-where-${ot.startLine}-${ot.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Urutan klausa salah: ORDER BY muncul sebelum WHERE',
      message: `Klausa ORDER BY (baris ${ot.startLine}, kolom ${ot.startColumn}) tidak boleh diletakkan sebelum WHERE.`,
      suggestion: 'Letakkan WHERE terlebih dahulu untuk memfilter data, baru ORDER BY di bagian akhir.',
      exampleSql: 'SELECT * FROM siswa WHERE aktif = 1 ORDER BY nama ASC;',
      startLine: ot.startLine,
      startColumn: ot.startColumn,
      endLine: ot.endLine,
      endColumn: ot.endColumn,
    });
  }

  // GROUP BY before WHERE
  if (groupIdx !== -1 && whereIdx !== -1 && groupIdx < whereIdx) {
    const gt = stmt[groupIdx]!;
    diagnostics.push({
      id: `order-groupby-where-${gt.startLine}-${gt.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Urutan klausa salah: GROUP BY muncul sebelum WHERE',
      message: `Klausa GROUP BY (baris ${gt.startLine}, kolom ${gt.startColumn}) tidak boleh diletakkan sebelum WHERE.`,
      suggestion:
        'Letakkan WHERE terlebih dahulu untuk memfilter baris, lalu GROUP BY setelahnya.',
      exampleSql:
        'SELECT kelas, COUNT(*) FROM siswa WHERE aktif = 1 GROUP BY kelas;',
      startLine: gt.startLine,
      startColumn: gt.startColumn,
      endLine: gt.endLine,
      endColumn: gt.endColumn,
    });
  }

  // LIMIT before WHERE / GROUP BY / HAVING / ORDER BY
  if (limitIdx !== -1 && whereIdx !== -1 && limitIdx < whereIdx) {
    const lt = stmt[limitIdx]!;
    diagnostics.push({
      id: `order-limit-where-${lt.startLine}-${lt.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Urutan klausa salah: LIMIT muncul sebelum WHERE',
      message: `Klausa LIMIT (baris ${lt.startLine}, kolom ${lt.startColumn}) harus berada di bagian PALING AKHIR setelah WHERE / ORDER BY.`,
      suggestion: 'Pindahkan LIMIT ke bagian paling akhir query.',
      exampleSql: 'SELECT * FROM siswa WHERE aktif = 1 LIMIT 10;',
      startLine: lt.startLine,
      startColumn: lt.startColumn,
      endLine: lt.endLine,
      endColumn: lt.endColumn,
    });
  }

  if (limitIdx !== -1 && orderIdx !== -1 && limitIdx < orderIdx) {
    const lt = stmt[limitIdx]!;
    diagnostics.push({
      id: `order-limit-orderby-${lt.startLine}-${lt.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Urutan klausa salah: LIMIT muncul sebelum ORDER BY',
      message: `Klausa LIMIT (baris ${lt.startLine}, kolom ${lt.startColumn}) harus diletakkan SETELAH ORDER BY.`,
      suggestion: 'Urutkan data dulu dengan ORDER BY, lalu batasi jumlah hasilnya dengan LIMIT di paling akhir.',
      exampleSql: 'SELECT * FROM siswa ORDER BY id DESC LIMIT 10;',
      startLine: lt.startLine,
      startColumn: lt.startColumn,
      endLine: lt.endLine,
      endColumn: lt.endColumn,
    });
  }

  // LIMIT value validation (missing value, quoted string '5', or non-numeric word)
  if (limitIdx !== -1) {
    const lt = stmt[limitIdx]!;
    const valTok = stmt[limitIdx + 1];
    if (!valTok) {
      diagnostics.push({
        id: `limit-missing-val-${lt.startLine}-${lt.startColumn}`,
        severity: 'error',
        category: 'SYNTAX',
        title: 'Nilai angka setelah LIMIT belum ditulis',
        message: `Klausa LIMIT pada baris ${lt.startLine}, kolom ${lt.startColumn} membutuhkan angka jumlah baris maksimal.`,
        suggestion: 'Tambahkan angka setelah LIMIT, misalnya "LIMIT 10".',
        exampleSql: 'SELECT * FROM siswa LIMIT 10;',
        startLine: lt.startLine,
        startColumn: lt.startColumn,
        endLine: lt.endLine,
        endColumn: lt.endColumn,
        quickFix: {
          label: 'Tambahkan "10" setelah LIMIT',
          replacementSql: replaceRange(sql, lt.endOffset, lt.endOffset, ' 10'),
        },
      });
    } else if (valTok.type === 'string') {
      const numericText = /^\d+$/.test(valTok.value.trim())
        ? valTok.value.trim()
        : null;
      diagnostics.push({
        id: `limit-string-val-${valTok.startLine}-${valTok.startColumn}`,
        severity: 'error',
        category: 'SYNTAX',
        title: `Nilai LIMIT "${valTok.raw}" tidak boleh memakai tanda petik`,
        message: `LIMIT membutuhkan angka bulat tanpa tanda petik, bukan string ${valTok.raw} (baris ${valTok.startLine}, kolom ${valTok.startColumn}).`,
        suggestion: numericText
          ? `Hapus tanda petik agar menjadi "LIMIT ${numericText}".`
          : 'Ganti dengan angka bulat positif, misalnya "LIMIT 10".',
        exampleSql: `SELECT * FROM siswa LIMIT ${numericText ?? '10'};`,
        startLine: valTok.startLine,
        startColumn: valTok.startColumn,
        endLine: valTok.endLine,
        endColumn: valTok.endColumn,
        ...(numericText
          ? {
              quickFix: {
                label: `Ubah ${valTok.raw} → ${numericText}`,
                replacementSql: replaceRange(
                  sql,
                  valTok.startOffset,
                  valTok.endOffset,
                  numericText,
                ),
              },
            }
          : {}),
      });
    } else if (
      valTok.type === 'word' &&
      !(ctx.engine === 'postgres' && valTok.upper === 'ALL')
    ) {
      diagnostics.push({
        id: `limit-non-numeric-${valTok.startLine}-${valTok.startColumn}`,
        severity: 'error',
        category: 'SYNTAX',
        title: `Nilai LIMIT "${valTok.raw}" bukan angka`,
        message: `Setelah LIMIT harus diisi angka bulat positif, bukan "${valTok.raw}" (baris ${valTok.startLine}, kolom ${valTok.startColumn}).`,
        suggestion: 'Ganti nilai setelah LIMIT dengan angka, misalnya "LIMIT 10".',
        exampleSql: 'SELECT * FROM siswa LIMIT 10;',
        startLine: valTok.startLine,
        startColumn: valTok.startColumn,
        endLine: valTok.endLine,
        endColumn: valTok.endColumn,
      });
    }
  }

  // HAVING without GROUP BY
  if (havingIdx !== -1 && groupIdx === -1) {
    const ht = stmt[havingIdx]!;
    diagnostics.push({
      id: `having-no-group-${ht.startLine}-${ht.startColumn}`,
      severity: 'warning',
      category: 'SYNTAX',
      title: 'HAVING digunakan tanpa GROUP BY',
      message: `Klausa HAVING (baris ${ht.startLine}, kolom ${ht.startColumn}) biasanya digunakan untuk menyaring hasil pengelompokan dari GROUP BY.`,
      suggestion:
        'Jika ingin memfilter baris biasa, gunakan WHERE. Jika ingin memfilter hasil fungsi agregasi (COUNT/SUM/AVG), tambahkan GROUP BY sebelum HAVING.',
      exampleSql: 'SELECT kelas, COUNT(*) FROM siswa GROUP BY kelas HAVING COUNT(*) > 5;',
      startLine: ht.startLine,
      startColumn: ht.startColumn,
      endLine: ht.endLine,
      endColumn: ht.endColumn,
    });
  }

  // GROUP without BY / ORDER without BY (ignore reserved table names right after FROM, e.g. FROM order / FROM group)
  if (
    groupIdx !== -1 &&
    groupIdx !== fromIdx + 1 &&
    stmt[groupIdx + 1]?.upper !== 'BY'
  ) {
    const gt = stmt[groupIdx]!;
    diagnostics.push({
      id: `group-no-by-${gt.startLine}-${gt.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "BY" hilang setelah GROUP',
      message: `Setelah GROUP pada baris ${gt.startLine}, kolom ${gt.startColumn} wajib diikuti kata kunci "BY".`,
      suggestion: 'Tulis "GROUP BY nama_kolom".',
      exampleSql: 'SELECT kelas, COUNT(*) FROM siswa GROUP BY kelas;',
      startLine: gt.startLine,
      startColumn: gt.startColumn,
      endLine: gt.endLine,
      endColumn: gt.endColumn,
      quickFix: {
        label: 'Tambahkan "BY" setelah GROUP',
        replacementSql: replaceRange(sql, gt.startOffset, gt.endOffset, 'GROUP BY'),
      },
    });
  }

  if (
    orderIdx !== -1 &&
    orderIdx !== fromIdx + 1 &&
    stmt[orderIdx + 1]?.upper !== 'BY'
  ) {
    const ot = stmt[orderIdx]!;
    diagnostics.push({
      id: `order-no-by-${ot.startLine}-${ot.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "BY" hilang setelah ORDER',
      message: `Setelah ORDER pada baris ${ot.startLine}, kolom ${ot.startColumn} wajib diikuti kata kunci "BY".`,
      suggestion: 'Tulis "ORDER BY nama_kolom ASC" atau "DESC".',
      exampleSql: 'SELECT * FROM siswa ORDER BY nama ASC;',
      startLine: ot.startLine,
      startColumn: ot.startColumn,
      endLine: ot.endLine,
      endColumn: ot.endColumn,
      quickFix: {
        label: 'Tambahkan "BY" setelah ORDER',
        replacementSql: replaceRange(sql, ot.startOffset, ot.endOffset, 'ORDER BY'),
      },
    });
  }

  // OFFSET without LIMIT (SQLite & MySQL require LIMIT before OFFSET)
  if (offsetIdx !== -1 && limitIdx === -1) {
    const oft = stmt[offsetIdx]!;
    diagnostics.push({
      id: `offset-no-limit-${oft.startLine}-${oft.startColumn}`,
      severity: 'warning',
      category: 'SYNTAX',
      title: 'OFFSET tanpa LIMIT',
      message: `Klausa OFFSET pada baris ${oft.startLine}, kolom ${oft.startColumn} ditulis tanpa LIMIT.`,
      suggestion: 'Tambahkan "LIMIT <jumlah>" sebelum OFFSET (misalnya LIMIT 20 OFFSET 10).',
      exampleSql: 'SELECT * FROM siswa LIMIT 20 OFFSET 10;',
      startLine: oft.startLine,
      startColumn: oft.startColumn,
      endLine: oft.endLine,
      endColumn: oft.endColumn,
    });
  }
}

function analyzeInsertStatement(
  sql: string,
  stmt: SqlToken[],
  ctx: SqlSchemaContext,
  diagnostics: SqlDiagnostic[],
): void {
  const first = stmt[0]!;
  // Find INTO (allow INSERT OR IGNORE INTO / INSERT INTO)
  const intoIdx = stmt.findIndex((t) => t.upper === 'INTO');
  if (intoIdx === -1 && stmt.length >= 2) {
    const afterInsert = stmt[1]!;
    diagnostics.push({
      id: `insert-no-into-${first.startLine}-${first.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "INTO" hilang setelah INSERT',
      message: `Query INSERT pada baris ${first.startLine} harus diikuti kata kunci "INTO nama_tabel".`,
      suggestion: 'Gunakan format: INSERT INTO nama_tabel (kolom1, kolom2) VALUES (nilai1, nilai2);',
      exampleSql: "INSERT INTO siswa (nama, kelas) VALUES ('Andi', '11 RPL');",
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: first.endLine,
      endColumn: first.endColumn,
      quickFix: {
        label: 'Sisipkan "INTO" setelah INSERT',
        replacementSql: replaceRange(
          sql,
          afterInsert.startOffset,
          afterInsert.startOffset,
          'INTO ',
        ),
      },
    });
    return;
  }

  // Singular VALUE (...) instead of VALUES (...) on SQLite / PostgreSQL
  const singularValueIdx = stmt.findIndex((t) => t.upper === 'VALUE');
  if (singularValueIdx !== -1 && ctx.engine !== 'mysql') {
    const vt = stmt[singularValueIdx]!;
    diagnostics.push({
      id: `insert-singular-value-${vt.startLine}-${vt.startColumn}`,
      severity: 'error',
      category: 'TYPO',
      title: `Gunakan "VALUES" (jamak), bukan "${vt.raw}"`,
      message: `Pada ${ctx.engine.toUpperCase()}, kata kunci yang valid adalah "VALUES" dengan huruf "S" di akhir (baris ${vt.startLine}, kolom ${vt.startColumn}).`,
      suggestion: `Ubah "${vt.raw}" menjadi "VALUES".`,
      exampleSql: "INSERT INTO siswa (nama) VALUES ('Budi');",
      startLine: vt.startLine,
      startColumn: vt.startColumn,
      endLine: vt.endLine,
      endColumn: vt.endColumn,
      quickFix: {
        label: `Ubah "${vt.raw}" → "VALUES"`,
        replacementSql: replaceRange(sql, vt.startOffset, vt.endOffset, 'VALUES'),
      },
    });
    return;
  }

  const valuesIdx = stmt.findIndex((t) => t.upper === 'VALUES');
  const selectIdx = stmt.findIndex((t) => t.upper === 'SELECT');
  const defaultIdx = stmt.findIndex((t) => t.upper === 'DEFAULT');

  if (valuesIdx === -1 && selectIdx === -1 && defaultIdx === -1 && stmt.length >= 3) {
    const last = stmt[stmt.length - 1]!;
    diagnostics.push({
      id: `insert-no-values-${last.startLine}-${last.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Klausa VALUES belum ditulis pada INSERT',
      message: 'Query INSERT INTO belum memiliki klausa "VALUES (...)" atau "SELECT ..." untuk menentukan data yang dimasukkan.',
      suggestion: 'Tambahkan "VALUES (...)" dengan jumlah nilai sesuai daftar kolom.',
      exampleSql: "INSERT INTO siswa (nama) VALUES ('Budi');",
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: last.endLine,
      endColumn: last.endColumn,
    });
    return;
  }

  // VALUES without parentheses: INSERT INTO siswa VALUES 1, 'Budi'
  if (
    valuesIdx !== -1 &&
    stmt[valuesIdx + 1] &&
    !(stmt[valuesIdx + 1]!.type === 'punct' && stmt[valuesIdx + 1]!.value === '(')
  ) {
    const firstVal = stmt[valuesIdx + 1]!;
    const lastVal = stmt[stmt.length - 1]!;
    const inner = sql.slice(firstVal.startOffset, lastVal.endOffset);
    diagnostics.push({
      id: `insert-values-no-parens-${firstVal.startLine}-${firstVal.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Nilai setelah VALUES wajib dibungkus tanda kurung (...)',
      message: `Data setelah VALUES pada baris ${firstVal.startLine}, kolom ${firstVal.startColumn} harus diapit tanda kurung buka dan tutup "(...)".`,
      suggestion: `Bungkus daftar nilai menjadi VALUES (${inner}).`,
      exampleSql: "INSERT INTO siswa (id, nama) VALUES (1, 'Budi');",
      startLine: firstVal.startLine,
      startColumn: firstVal.startColumn,
      endLine: lastVal.endLine,
      endColumn: lastVal.endColumn,
      quickFix: {
        label: `Bungkus dengan (${inner})`,
        replacementSql: replaceRange(
          sql,
          firstVal.startOffset,
          lastVal.endOffset,
          `(${inner})`,
        ),
      },
    });
    return;
  }

  // Check column count vs VALUES tuple count!
  if (intoIdx !== -1 && valuesIdx !== -1) {
    // Column list is '(' right after table name (intoIdx + 2) or schema.table (intoIdx + 4)
    let colParenIdx = -1;
    for (let i = intoIdx + 2; i < valuesIdx; i += 1) {
      if (stmt[i]!.type === 'punct' && stmt[i]!.value === '(') {
        colParenIdx = i;
        break;
      }
    }
    if (colParenIdx !== -1) {
      const colTuple = countTupleItems(stmt, colParenIdx);
      if (colTuple.count > 0) {
        let cursor = valuesIdx + 1;
        let rowNum = 1;
        while (cursor < stmt.length) {
          if (stmt[cursor]!.type === 'punct' && stmt[cursor]!.value === '(') {
            const valTuple = countTupleItems(stmt, cursor);
            if (valTuple.count >= 0 && valTuple.count !== colTuple.count) {
              const startTok = stmt[cursor]!;
              const endTok =
                valTuple.closeIdx !== -1 ? stmt[valTuple.closeIdx]! : startTok;
              diagnostics.push({
                id: `insert-count-mismatch-${rowNum}-${startTok.startLine}`,
                severity: 'error',
                category: 'SYNTAX',
                title: `Jumlah kolom (${colTuple.count}) ≠ jumlah nilai (${valTuple.count})`,
                message: `Baris data ke-${rowNum} pada VALUES memiliki ${valTuple.count} nilai, tetapi daftar kolom INSERT menyebutkan ${colTuple.count} kolom.`,
                suggestion:
                  valTuple.count < colTuple.count
                    ? `Tambahkan ${colTuple.count - valTuple.count} nilai lagi di dalam VALUES (...), atau hapus kolom yang tidak diisi.`
                    : `Kurangi ${valTuple.count - colTuple.count} nilai berlebih di dalam VALUES (...), atau tambahkan nama kolomnya di daftar kolom INSERT.`,
                exampleSql:
                  "INSERT INTO siswa (id, nama) VALUES (1, 'Budi');",
                startLine: startTok.startLine,
                startColumn: startTok.startColumn,
                endLine: endTok.endLine,
                endColumn: endTok.endColumn,
              });
            }
            if (valTuple.closeIdx === -1) break;
            cursor = valTuple.closeIdx + 1;
            rowNum += 1;
            if (stmt[cursor]?.type === 'punct' && stmt[cursor]!.value === ',') {
              cursor += 1;
            } else {
              break;
            }
          } else {
            break;
          }
        }
      }
    }
  }
}

function analyzeUpdateStatement(
  sql: string,
  stmt: SqlToken[],
  diagnostics: SqlDiagnostic[],
): void {
  const first = stmt[0]!;
  // UPDATE FROM siswa SET ... (invalid FROM after UPDATE)
  if (stmt[1]?.upper === 'FROM') {
    const fromTok = stmt[1]!;
    diagnostics.push({
      id: `update-extra-from-${fromTok.startLine}-${fromTok.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "FROM" tidak dipakai setelah UPDATE',
      message: `Query UPDATE langsung diikuti nama tabel, tanpa kata kunci "FROM" (baris ${fromTok.startLine}, kolom ${fromTok.startColumn}).`,
      suggestion: 'Hapus kata kunci "FROM" setelah UPDATE.',
      exampleSql: "UPDATE siswa SET nama = 'Budi' WHERE id = 1;",
      startLine: fromTok.startLine,
      startColumn: fromTok.startColumn,
      endLine: fromTok.endLine,
      endColumn: fromTok.endColumn,
      quickFix: {
        label: 'Hapus "FROM" setelah UPDATE',
        replacementSql: replaceRange(sql, first.endOffset, fromTok.endOffset, ''),
      },
    });
    return;
  }

  const setIdx = stmt.findIndex((t) => t.upper === 'SET');
  const whereIdx = stmt.findIndex((t) => t.upper === 'WHERE');

  if (setIdx === -1 && stmt.length >= 2) {
    const last = stmt[stmt.length - 1]!;
    const afterTable = stmt[2];
    diagnostics.push({
      id: `update-no-set-${first.startLine}-${first.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Klausa "SET" hilang pada query UPDATE',
      message: 'Query UPDATE wajib memiliki klausa "SET kolom = nilai" untuk menentukan kolom apa yang diubah.',
      suggestion: 'Tambahkan "SET nama_kolom = nilai_baru WHERE kondisi".',
      exampleSql: "UPDATE siswa SET nama = 'Budi Santoso' WHERE id = 1;",
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: last.endLine,
      endColumn: last.endColumn,
      ...(afterTable
        ? {
            quickFix: {
              label: `Sisipkan "SET" sebelum "${afterTable.raw}"`,
              replacementSql: replaceRange(
                sql,
                afterTable.startOffset,
                afterTable.startOffset,
                'SET ',
              ),
            },
          }
        : {}),
    });
    return;
  }

  // UPDATE tbl SET a = 1 AND b = 2 ... (classic bug: using AND instead of comma in SET)
  if (setIdx !== -1) {
    const endOfSet = whereIdx !== -1 ? whereIdx : stmt.length;
    for (let i = setIdx + 1; i < endOfSet - 2; i += 1) {
      const t = stmt[i]!;
      if (
        t.upper === 'AND' &&
        (stmt[i + 1]?.type === 'word' || stmt[i + 1]?.type === 'ident') &&
        stmt[i + 2]?.value === '='
      ) {
        diagnostics.push({
          id: `update-set-and-${t.startLine}-${t.startColumn}`,
          severity: 'warning',
          category: 'SYNTAX',
          title: 'Pemisah kolom di UPDATE SET memakai "AND" (seharusnya koma ",")',
          message: `Di dalam klausa SET (baris ${t.startLine}, kolom ${t.startColumn}), beberapa kolom yang diubah harus dipisahkan dengan tanda koma ",", bukan "AND".`,
          suggestion: 'Ganti "AND" menjadi tanda koma "," agar kedua kolom benar-benar diperbarui.',
          exampleSql: "UPDATE siswa SET nama = 'Budi', kelas = '11 RPL' WHERE id = 1;",
          startLine: t.startLine,
          startColumn: t.startColumn,
          endLine: t.endLine,
          endColumn: t.endColumn,
          quickFix: {
            label: 'Ubah "AND" → ","',
            replacementSql: replaceRange(
              sql,
              stmt[i - 1] ? stmt[i - 1]!.endOffset : t.startOffset,
              t.endOffset,
              ',',
            ),
          },
        });
      }
    }
  }

  if (setIdx !== -1 && whereIdx === -1 && stmt.length > setIdx + 2) {
    const tableTok = stmt[1];
    diagnostics.push({
      id: `update-no-where-${first.startLine}-${first.startColumn}`,
      severity: 'warning',
      category: 'SAFETY',
      title: 'Peringatan: UPDATE tanpa klausa WHERE',
      message: `Query UPDATE ini akan mengubah SEMUA baris di tabel "${tableTok?.value ?? 'target'}" karena tidak ada klausa WHERE.`,
      suggestion:
        'Tambahkan "WHERE id = ..." agar hanya baris tertentu yang diubah.',
      exampleSql: `UPDATE ${tableTok?.value ?? 'siswa'} SET kolom = 'nilai' WHERE id = 1;`,
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: first.endLine,
      endColumn: first.endColumn,
    });
  }
}

function analyzeDeleteStatement(
  sql: string,
  stmt: SqlToken[],
  diagnostics: SqlDiagnostic[],
): void {
  const first = stmt[0]!;
  // DELETE * FROM siswa (invalid '*' after DELETE)
  if (stmt[1]?.value === '*') {
    const starTok = stmt[1]!;
    diagnostics.push({
      id: `delete-star-${starTok.startLine}-${starTok.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Tanda "*" tidak diperlukan setelah DELETE',
      message: `Query DELETE langsung diikuti "FROM nama_tabel" tanpa tanda bintang "*" (baris ${starTok.startLine}, kolom ${starTok.startColumn}).`,
      suggestion: 'Hapus tanda "*" sehingga menjadi "DELETE FROM ...".',
      exampleSql: 'DELETE FROM siswa WHERE id = 1;',
      startLine: starTok.startLine,
      startColumn: starTok.startColumn,
      endLine: starTok.endLine,
      endColumn: starTok.endColumn,
      quickFix: {
        label: 'Hapus "*" setelah DELETE',
        replacementSql: replaceRange(sql, first.endOffset, starTok.endOffset, ''),
      },
    });
    return;
  }

  const fromIdx = stmt.findIndex((t) => t.upper === 'FROM');
  const whereIdx = stmt.findIndex((t) => t.upper === 'WHERE');

  if (fromIdx === -1 && stmt.length >= 2) {
    const tblTok = stmt[1]!;
    diagnostics.push({
      id: `delete-no-from-${first.startLine}-${first.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "FROM" hilang setelah DELETE',
      message: 'Query DELETE wajib menyertakan kata kunci "FROM nama_tabel".',
      suggestion: 'Tulis "DELETE FROM nama_tabel WHERE kondisi;".',
      exampleSql: 'DELETE FROM siswa WHERE id = 1;',
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: first.endLine,
      endColumn: first.endColumn,
      quickFix: {
        label: 'Sisipkan "FROM" setelah DELETE',
        replacementSql: replaceRange(
          sql,
          tblTok.startOffset,
          tblTok.startOffset,
          'FROM ',
        ),
      },
    });
    return;
  }

  if (fromIdx !== -1 && whereIdx === -1 && stmt.length > fromIdx + 1) {
    const tableTok = stmt[fromIdx + 1];
    diagnostics.push({
      id: `delete-no-where-${first.startLine}-${first.startColumn}`,
      severity: 'warning',
      category: 'SAFETY',
      title: 'Peringatan: DELETE tanpa klausa WHERE',
      message: `Query DELETE ini akan MENGHAPUS SEMUA DATA di tabel "${tableTok?.value ?? 'target'}" karena tidak ada klausa WHERE.`,
      suggestion:
        'Tambahkan "WHERE id = ..." agar hanya baris tertentu yang dihapus.',
      exampleSql: `DELETE FROM ${tableTok?.value ?? 'siswa'} WHERE id = 1;`,
      startLine: first.startLine,
      startColumn: first.startColumn,
      endLine: first.endLine,
      endColumn: first.endColumn,
    });
  }
}

function analyzeCreateStatement(
  sql: string,
  stmt: SqlToken[],
  ctx: SqlSchemaContext,
  diagnostics: SqlDiagnostic[],
): void {
  const second = stmt[1];
  const validTargets = new Set([
    'TABLE',
    'TEMP',
    'TEMPORARY',
    'INDEX',
    'UNIQUE',
    'VIEW',
    'TRIGGER',
    'DATABASE',
    'SCHEMA',
    'OR',
  ]);
  if (second && !validTargets.has(second.upper) && stmt.length >= 3) {
    diagnostics.push({
      id: `create-no-table-${second.startLine}-${second.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kata kunci "TABLE" hilang setelah CREATE',
      message: `Setelah CREATE pada baris ${stmt[0]!.startLine} perlu menuliskan objek yang dibuat, misalnya "CREATE TABLE ${second.raw} (...)".`,
      suggestion: `Sisipkan "TABLE" sebelum "${second.raw}".`,
      exampleSql: `CREATE TABLE ${second.raw} (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT NOT NULL\n);`,
      startLine: second.startLine,
      startColumn: second.startColumn,
      endLine: second.endLine,
      endColumn: second.endColumn,
      quickFix: {
        label: 'Sisipkan "TABLE" setelah CREATE',
        replacementSql: replaceRange(
          sql,
          second.startOffset,
          second.startOffset,
          'TABLE ',
        ),
      },
    });
    return;
  }

  const isTable =
    second?.upper === 'TABLE' ||
    ((second?.upper === 'TEMP' || second?.upper === 'TEMPORARY') &&
      stmt[2]?.upper === 'TABLE');
  if (!isTable || stmt.length < 3) return;
  const hasParen = stmt.some((t) => t.type === 'punct' && t.value === '(');
  const hasAsSelect = stmt.some((t) => t.upper === 'AS');
  if (!hasParen && !hasAsSelect) {
    const last = stmt[stmt.length - 1]!;
    diagnostics.push({
      id: `create-no-cols-${last.startLine}-${last.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: 'Definisi kolom (...) belum ditulis pada CREATE TABLE',
      message: 'Perintah CREATE TABLE memerlukan daftar kolom di dalam tanda kurung "(...)".',
      suggestion: 'Tambahkan definisi kolom dan tipe datanya di dalam tanda kurung.',
      exampleSql:
        'CREATE TABLE siswa (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT NOT NULL\n);',
      startLine: stmt[0]!.startLine,
      startColumn: stmt[0]!.startColumn,
      endLine: last.endLine,
      endColumn: last.endColumn,
    });
    return;
  }

  // Inside CREATE TABLE (...): check SQLite INT PRIMARY KEY AUTOINCREMENT & data type typos
  const openIdx = stmt.findIndex((t) => t.type === 'punct' && t.value === '(');
  if (openIdx !== -1) {
    for (let i = openIdx + 1; i < stmt.length; i += 1) {
      const t = stmt[i]!;
      // SQLite requires exact INTEGER (not INT) for PRIMARY KEY AUTOINCREMENT
      if (
        ctx.engine === 'sqlite' &&
        t.upper === 'INT' &&
        stmt[i + 1]?.upper === 'PRIMARY' &&
        stmt[i + 2]?.upper === 'KEY' &&
        stmt[i + 3]?.upper === 'AUTOINCREMENT'
      ) {
        diagnostics.push({
          id: `sqlite-int-ai-${t.startLine}-${t.startColumn}`,
          severity: 'error',
          category: 'DIALECT',
          title: 'SQLite wajib memakai "INTEGER" (bukan "INT") untuk AUTOINCREMENT',
          message: `Di SQLite, "AUTOINCREMENT" hanya diperbolehkan pada "INTEGER PRIMARY KEY AUTOINCREMENT", bukan "INT" (baris ${t.startLine}, kolom ${t.startColumn}).`,
          suggestion: 'Ubah "INT" menjadi "INTEGER".',
          exampleSql: 'CREATE TABLE siswa (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT\n);',
          startLine: t.startLine,
          startColumn: t.startColumn,
          endLine: t.endLine,
          endColumn: t.endColumn,
          quickFix: {
            label: 'Ubah "INT" → "INTEGER"',
            replacementSql: replaceRange(sql, t.startOffset, t.endOffset, 'INTEGER'),
          },
        });
      }

      // Data type typo right after a column name
      const prev = stmt[i - 1];
      if (
        t.type === 'word' &&
        DATA_TYPE_TYPO_MAP[t.upper] &&
        prev &&
        (prev.type === 'word' || prev.type === 'ident') &&
        !SQL_KEYWORDS.has(prev.upper)
      ) {
        const expectedType = DATA_TYPE_TYPO_MAP[t.upper]!;
        diagnostics.push({
          id: `type-typo-${t.startLine}-${t.startColumn}`,
          severity: 'error',
          category: 'TYPO',
          title: `Salah ketik tipe data: "${t.raw}"`,
          message: `Tipe data "${t.raw}" pada baris ${t.startLine}, kolom ${t.startColumn} bukan tipe SQL standar. Maksud Anda "${expectedType}"?`,
          suggestion: `Ubah "${t.raw}" menjadi "${expectedType}".`,
          startLine: t.startLine,
          startColumn: t.startColumn,
          endLine: t.endLine,
          endColumn: t.endColumn,
          quickFix: {
            label: `Ubah "${t.raw}" → "${expectedType}"`,
            replacementSql: replaceRange(
              sql,
              t.startOffset,
              t.endOffset,
              expectedType,
            ),
          },
        });
      }
    }
  }
}

function analyzeDropOrAlterStatement(
  sql: string,
  stmt: SqlToken[],
  diagnostics: SqlDiagnostic[],
): void {
  const first = stmt[0]!;
  const second = stmt[1];
  const validTargets = new Set([
    'TABLE',
    'INDEX',
    'VIEW',
    'TRIGGER',
    'DATABASE',
    'SCHEMA',
  ]);
  if (second && !validTargets.has(second.upper)) {
    diagnostics.push({
      id: `${first.upper.toLowerCase()}-no-table-${second.startLine}-${second.startColumn}`,
      severity: 'error',
      category: 'SYNTAX',
      title: `Kata kunci "TABLE" hilang setelah ${first.upper}`,
      message: `Setelah ${first.upper} pada baris ${first.startLine} wajib menyebutkan jenis objek seperti "TABLE" sebelum "${second.raw}".`,
      suggestion: `Sisipkan "TABLE" sehingga menjadi "${first.upper} TABLE ${second.raw} ...".`,
      exampleSql:
        first.upper === 'DROP'
          ? `DROP TABLE IF EXISTS ${second.raw};`
          : `ALTER TABLE ${second.raw} ADD COLUMN catatan TEXT;`,
      startLine: second.startLine,
      startColumn: second.startColumn,
      endLine: second.endLine,
      endColumn: second.endColumn,
      quickFix: {
        label: `Sisipkan "TABLE" setelah ${first.upper}`,
        replacementSql: replaceRange(
          sql,
          second.startOffset,
          second.startOffset,
          'TABLE ',
        ),
      },
    });
  }
}

function analyzeSchemaReferences(
  sql: string,
  stmt: SqlToken[],
  ctx: SqlSchemaContext,
  cteNames: Set<string>,
  diagnostics: SqlDiagnostic[],
): void {
  const referencedTables: Array<{ realName: string; alias: string | null }> = [];
  const aliasToTable = new Map<string, string>();
  const skipTargetCheck =
    stmt[0]!.upper === 'CREATE' ||
    (stmt[0]!.upper === 'DROP' &&
      stmt.some((t) => t.upper === 'EXISTS'));

  for (let i = 0; i < stmt.length - 1; i += 1) {
    const tok = stmt[i]!;
    const isTableKeyword =
      tok.upper === 'FROM' ||
      tok.upper === 'JOIN' ||
      tok.upper === 'INTO' ||
      (tok.upper === 'UPDATE' && i === 0) ||
      (tok.upper === 'TABLE' &&
        (stmt[i - 1]?.upper === 'DROP' || stmt[i - 1]?.upper === 'ALTER'));

    if (!isTableKeyword) continue;

    let targetIdx = i + 1;
    // Skip IF EXISTS after DROP TABLE
    if (
      stmt[targetIdx]?.upper === 'IF' &&
      stmt[targetIdx + 1]?.upper === 'EXISTS'
    ) {
      targetIdx += 2;
    }

    const targetTok = stmt[targetIdx];
    if (!targetTok) continue;
    // Subquery: FROM (SELECT ...)
    if (targetTok.type === 'punct' && targetTok.value === '(') continue;

    // Handle schema.table (e.g. public.siswa or main.siswa)
    let tableTok = targetTok;
    if (
      stmt[targetIdx + 1]?.type === 'punct' &&
      stmt[targetIdx + 1]!.value === '.' &&
      stmt[targetIdx + 2]
    ) {
      tableTok = stmt[targetIdx + 2]!;
      targetIdx += 2;
    }

    if (tableTok.type !== 'word' && tableTok.type !== 'ident') continue;
    if (tableTok.type === 'word' && SQL_KEYWORDS.has(tableTok.upper)) continue;

    const tblName = tableTok.value;
    if (cteNames.has(tblName.toLowerCase())) continue;

    // Check optional alias: FROM siswa s  OR  FROM siswa AS s
    let alias: string | null = null;
    const afterTable = stmt[targetIdx + 1];
    const afterAfter = stmt[targetIdx + 2];
    if (afterTable?.upper === 'AS' && afterAfter) {
      alias = afterAfter.value;
    } else if (
      afterTable &&
      afterTable.type === 'word' &&
      !SQL_KEYWORDS.has(afterTable.upper) &&
      !COMMON_TYPO_MAP[afterTable.upper] &&
      !MERGED_KEYWORD_MAP[afterTable.upper] &&
      afterAfter?.type !== 'number'
    ) {
      alias = afterTable.value;
    }

    const match = findMatchingTable(tblName, ctx.tables);
    if (match.exact) {
      referencedTables.push({ realName: match.exact, alias });
      aliasToTable.set(match.exact.toLowerCase(), match.exact);
      if (alias) aliasToTable.set(alias.toLowerCase(), match.exact);
    } else if (!skipTargetCheck) {
      const sampleTables = ctx.tables.slice(0, 6).join(', ');
      diagnostics.push({
        id: `unknown-table-${tableTok.startLine}-${tableTok.startColumn}`,
        severity: 'error',
        category: 'SCHEMA',
        title: `Tabel "${tblName}" tidak ditemukan`,
        message: match.closest
          ? `Tabel "${tblName}" tidak ada di database aktif (baris ${tableTok.startLine}, kolom ${tableTok.startColumn}). Maksud Anda tabel "${match.closest}"?`
          : `Tabel "${tblName}" tidak ada di database aktif (baris ${tableTok.startLine}, kolom ${tableTok.startColumn}).`,
        suggestion: match.closest
          ? `Ubah nama tabel menjadi "${match.closest}". Tabel yang tersedia: ${sampleTables}.`
          : `Periksa ejaan nama tabel. Tabel yang tersedia di database ini: ${sampleTables}.`,
        startLine: tableTok.startLine,
        startColumn: tableTok.startColumn,
        endLine: tableTok.endLine,
        endColumn: tableTok.endColumn,
        ...(match.closest
          ? {
              quickFix: {
                label: `Ubah tabel "${tblName}" → "${match.closest}"`,
                replacementSql: replaceRange(
                  sql,
                  tableTok.startOffset,
                  tableTok.endOffset,
                  match.closest,
                ),
              },
            }
          : {}),
      });
    }
  }

  // Column validation for qualified `alias.column` AND INSERT INTO tbl (col1, col2)
  if (referencedTables.length === 0) return;

  // 1) Qualified column checks: alias.col
  for (let i = 0; i < stmt.length - 2; i += 1) {
    const left = stmt[i]!;
    const dot = stmt[i + 1]!;
    const right = stmt[i + 2]!;
    if (dot.type !== 'punct' || dot.value !== '.') continue;
    if (right.value === '*') continue;
    if (right.type !== 'word' && right.type !== 'ident') continue;

    const realTable = aliasToTable.get(left.value.toLowerCase());
    if (!realTable) continue;
    const cols = ctx.columnsByTable[realTable.toLowerCase()];
    if (!cols || cols.length === 0) continue;

    const exactCol = cols.find(
      (c) => c.toLowerCase() === right.value.toLowerCase(),
    );
    if (!exactCol) {
      const closest = findClosestMatch(right.value, cols);
      diagnostics.push({
        id: `unknown-qcol-${right.startLine}-${right.startColumn}`,
        severity: 'error',
        category: 'SCHEMA',
        title: `Kolom "${right.value}" tidak ada di tabel "${realTable}"`,
        message: closest
          ? `Kolom "${right.value}" tidak ditemukan pada tabel "${realTable}" (baris ${right.startLine}, kolom ${right.startColumn}). Maksud Anda "${closest}"?`
          : `Kolom "${right.value}" tidak ditemukan pada tabel "${realTable}" (baris ${right.startLine}, kolom ${right.startColumn}).`,
        suggestion: `Kolom yang tersedia di tabel "${realTable}": ${cols.join(', ')}.`,
        startLine: right.startLine,
        startColumn: right.startColumn,
        endLine: right.endLine,
        endColumn: right.endColumn,
        ...(closest
          ? {
              quickFix: {
                label: `Ubah kolom "${right.value}" → "${closest}"`,
                replacementSql: replaceRange(
                  sql,
                  right.startOffset,
                  right.endOffset,
                  closest,
                ),
              },
            }
          : {}),
      });
    }
  }

  // 2) Single-table unqualified column checks in INSERT (cols), UPDATE SET, WHERE, ORDER BY, GROUP BY, SELECT
  if (referencedTables.length === 1) {
    const singleTable = referencedTables[0]!.realName;
    const cols = ctx.columnsByTable[singleTable.toLowerCase()];
    if (!cols || cols.length === 0) return;

    const colSet = new Set(cols.map((c) => c.toLowerCase()));
    const definedAliases = new Set<string>();
    for (let i = 0; i < stmt.length - 1; i += 1) {
      if (stmt[i]!.upper === 'AS' && stmt[i + 1]) {
        definedAliases.add(stmt[i + 1]!.value.toLowerCase());
      }
    }

    const checkColToken = (tok: SqlToken) => {
      if (tok.type !== 'word' && tok.type !== 'ident') return;
      if (tok.type === 'word' && (SQL_KEYWORDS.has(tok.upper) || BUILTIN_FUNCTIONS.has(tok.upper) || COMMON_TYPO_MAP[tok.upper])) {
        return;
      }
      const lower = tok.value.toLowerCase();
      if (
        colSet.has(lower) ||
        definedAliases.has(lower) ||
        aliasToTable.has(lower) ||
        lower === 'rowid' ||
        lower === '_rowid_'
      ) {
        return;
      }
      const closest = findClosestMatch(tok.value, cols);
      diagnostics.push({
        id: `unknown-col-${tok.startLine}-${tok.startColumn}`,
        severity: 'error',
        category: 'SCHEMA',
        title: `Kolom "${tok.value}" tidak ditemukan di tabel "${singleTable}"`,
        message: closest
          ? `Kolom "${tok.value}" tidak ada di tabel "${singleTable}" (baris ${tok.startLine}, kolom ${tok.startColumn}). Maksud Anda "${closest}"?`
          : `Kolom "${tok.value}" tidak ada di tabel "${singleTable}" (baris ${tok.startLine}, kolom ${tok.startColumn}).`,
        suggestion: `Kolom yang tersedia di "${singleTable}": ${cols.join(', ')}. Jika "${tok.value}" adalah nilai teks, bungkus dengan tanda petik tunggal '${tok.value}'.`,
        startLine: tok.startLine,
        startColumn: tok.startColumn,
        endLine: tok.endLine,
        endColumn: tok.endColumn,
        ...(closest
          ? {
              quickFix: {
                label: `Ubah kolom "${tok.value}" → "${closest}"`,
                replacementSql: replaceRange(
                  sql,
                  tok.startOffset,
                  tok.endOffset,
                  closest,
                ),
              },
            }
          : {}),
      });
    };

    // Check INSERT INTO tbl (col1, col2)
    if (stmt[0]!.upper === 'INSERT') {
      const intoIdx = stmt.findIndex((t) => t.upper === 'INTO');
      const valuesIdx = stmt.findIndex((t) => t.upper === 'VALUES');
      const limit = valuesIdx !== -1 ? valuesIdx : stmt.length;
      const openIdx = stmt.findIndex(
        (t, idx) => idx > intoIdx && idx < limit && t.type === 'punct' && t.value === '(',
      );
      if (openIdx !== -1) {
        for (let i = openIdx + 1; i < limit; i += 1) {
          const t = stmt[i]!;
          if (t.type === 'punct' && t.value === ')') break;
          if (t.type === 'punct' && t.value === ',') continue;
          checkColToken(t);
        }
      }
    }

    // Check SELECT column list (top-level simple column references, not function calls or aliases)
    if (stmt[0]!.upper === 'SELECT') {
      let depth = 0;
      const fromIdx = stmt.findIndex((t) => {
        if (t.type === 'punct' && t.value === '(') depth += 1;
        else if (t.type === 'punct' && t.value === ')') depth = Math.max(0, depth - 1);
        return depth === 0 && t.upper === 'FROM';
      });
      if (fromIdx > 1) {
        for (let i = 1; i < fromIdx; i += 1) {
          const t = stmt[i]!;
          const prev = stmt[i - 1];
          const next = stmt[i + 1];
          if (prev?.upper === 'AS') continue;
          if (prev?.type === 'punct' && prev.value === '.') continue;
          if (next?.type === 'punct' && (next.value === '(' || next.value === '.')) continue;
          // Skip implicit alias (e.g. SELECT nama full_name FROM ...)
          if (
            prev &&
            (prev.type === 'word' || prev.type === 'ident' || prev.value === ')') &&
            !SQL_KEYWORDS.has(prev.upper)
          ) {
            continue;
          }
          checkColToken(t);
        }
      }
    }

    // Check WHERE / ORDER BY / GROUP BY / UPDATE SET left-hand column names
    for (let i = 0; i < stmt.length; i += 1) {
      const t = stmt[i]!;
      const prev = i > 0 ? stmt[i - 1]! : null;
      const next = i + 1 < stmt.length ? stmt[i + 1]! : null;
      if (prev?.type === 'punct' && prev.value === '.') continue;
      if (next?.type === 'punct' && (next.value === '(' || next.value === '.')) continue;

      if (
        prev &&
        ['WHERE', 'AND', 'OR', 'SET', 'BY'].includes(prev.upper) &&
        !(prev.upper === 'SET' && next?.type !== 'operator')
      ) {
        checkColToken(t);
      }
    }
  }
}

function locateTokenInSql(
  sql: string,
  needle: string,
): { startLine: number; startColumn: number; endLine: number; endColumn: number; startOffset: number; endOffset: number } {
  if (needle) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'i');
    const match = regex.exec(sql);
    const idx = match ? match.index : sql.toLowerCase().indexOf(needle.toLowerCase());
    if (idx !== -1) {
      const start = offsetToLineCol(sql, idx);
      const end = offsetToLineCol(sql, idx + needle.length);
      return {
        startLine: start.line,
        startColumn: start.column,
        endLine: end.line,
        endColumn: Math.max(end.column, start.column + 1),
        startOffset: idx,
        endOffset: idx + needle.length,
      };
    }
  }
  const endPos = offsetToLineCol(sql, Math.max(0, sql.trimEnd().length - 1));
  return {
    startLine: 1,
    startColumn: 1,
    endLine: endPos.line,
    endColumn: Math.max(endPos.column + 1, 2),
    startOffset: 0,
    endOffset: sql.length,
  };
}

/**
 * Translates raw SQLite, MySQL, and PostgreSQL runtime errors into
 * ultra-specific Indonesian diagnostics with exact suggestions & quick fixes.
 */
export function diagnoseRuntimeSqlError(
  rawError: string,
  sql: string,
  ctx: SqlSchemaContext,
): SqlDiagnostic {
  const err = rawError.trim();
  const staticIssues = analyzeSqlQuery(sql, ctx).filter(
    (d) => d.severity === 'error',
  );

  // 1. No such table / Table doesn't exist / Relation does not exist
  const noTableMatch =
    /no such table:\s*([^\s;,"'`]+)/i.exec(err) ??
    /Table\s+'([^']+)'\s+doesn't exist/i.exec(err) ??
    /relation\s+"([^"]+)"\s+does not exist/i.exec(err);
  if (noTableMatch) {
    const rawTable = noTableMatch[1]!.split('.').pop() ?? noTableMatch[1]!;
    const loc = locateTokenInSql(sql, rawTable);
    const closest = findClosestMatch(rawTable, ctx.tables);
    const tableList =
      ctx.tables.length > 0
        ? ctx.tables.slice(0, 8).join(', ')
        : '(belum ada tabel di database ini)';
    return {
      id: `rt-no-table-${rawTable}`,
      severity: 'error',
      category: 'SCHEMA',
      title: `Tabel "${rawTable}" tidak ditemukan`,
      message: closest
        ? `Database tidak menemukan tabel bernama "${rawTable}". Sepertinya ada salah ketik — tabel terdekat yang tersedia adalah "${closest}".`
        : `Database tidak menemukan tabel bernama "${rawTable}" pada database yang sedang aktif.`,
      suggestion: closest
        ? `Ubah "${rawTable}" menjadi "${closest}". Daftar tabel yang tersedia: ${tableList}.`
        : `Pastikan nama tabel sudah benar (perhatikan huruf besar/kecil) atau buat tabelnya terlebih dahulu. Tabel yang tersedia: ${tableList}.`,
      exampleSql: closest
        ? `SELECT * FROM ${closest};`
        : `CREATE TABLE ${rawTable} (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT NOT NULL\n);`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      ...(closest && loc.endOffset > loc.startOffset
        ? {
            quickFix: {
              label: `Ubah tabel "${rawTable}" → "${closest}"`,
              replacementSql: replaceRange(sql, loc.startOffset, loc.endOffset, closest),
            },
          }
        : {}),
    };
  }

  // 2. No such column / Unknown column / Column does not exist
  const noColMatch =
    /no such column:\s*([^\s;,"'`]+)/i.exec(err) ??
    /Unknown column\s+'([^']+)'/i.exec(err) ??
    /column\s+"([^"]+)"\s+does not exist/i.exec(err) ??
    /table\s+[^\s]+\s+has no column named\s+([^\s;,"'`]+)/i.exec(err);
  if (noColMatch) {
    const fullCol = noColMatch[1]!;
    const colName = fullCol.split('.').pop() ?? fullCol;
    const loc = locateTokenInSql(sql, colName);
    const allCols = Array.from(
      new Set(Object.values(ctx.columnsByTable).flat()),
    );
    const closest = findClosestMatch(colName, allCols);
    const isDoubleQuoted = sql.includes(`"${colName}"`);

    // Detect unquoted string value on RHS of =, !=, <>, LIKE or inside VALUES (...)
    const { tokens: errTokens } = tokenizeSql(sql);
    const matchingTokIdx = errTokens.findIndex(
      (t) =>
        t.type === 'word' &&
        t.value.toLowerCase() === colName.toLowerCase() &&
        t.startOffset >= loc.startOffset,
    );
    const prevErrTok = matchingTokIdx > 0 ? errTokens[matchingTokIdx - 1] : null;
    const isUnquotedValueContext =
      !isDoubleQuoted &&
      !closest &&
      matchingTokIdx !== -1 &&
      prevErrTok != null &&
      ((prevErrTok.type === 'operator' &&
        ['=', '!=', '<>'].includes(prevErrTok.value)) ||
        prevErrTok.upper === 'LIKE' ||
        prevErrTok.upper === 'ILIKE' ||
        (errTokens.slice(0, matchingTokIdx).some((t) => t.upper === 'VALUES') &&
          (prevErrTok.value === '(' || prevErrTok.value === ',')));

    return {
      id: `rt-no-col-${colName}`,
      severity: 'error',
      category: 'SCHEMA',
      title: isUnquotedValueContext
        ? `Nilai teks "${colName}" belum dibungkus tanda petik tunggal`
        : `Kolom "${colName}" tidak ditemukan`,
      message: isDoubleQuoted
        ? `Database menganggap "${colName}" sebagai nama kolom karena dibungkus tanda petik ganda ("..."), tetapi kolom tersebut tidak ada.`
        : isUnquotedValueContext
          ? `Database mengira "${colName}" adalah nama kolom karena ditulis tanpa tanda petik tunggal ('...').`
          : closest
            ? `Kolom "${colName}" tidak ditemukan di tabel target. Kemungkinan salah ketik dari "${closest}".`
            : `Kolom "${colName}" tidak ditemukan pada tabel yang direferensikan oleh query Anda.`,
      suggestion: isDoubleQuoted
        ? `Jika "${colName}" adalah nilai teks/string, ubah menjadi tanda petik tunggal '${colName}'. Jika memang nama kolom, periksa daftar kolom yang ada.`
        : isUnquotedValueContext
          ? `Untuk nilai teks/string di SQL, wajib dibungkus tanda petik tunggal: '${colName}'.`
          : closest
            ? `Ganti "${colName}" menjadi "${closest}".${allCols.length > 0 ? ` Kolom yang tersedia: ${allCols.slice(0, 10).join(', ')}.` : ''}`
            : `Periksa ejaan nama kolom di tab Structure.${allCols.length > 0 ? ` Kolom yang tersedia: ${allCols.slice(0, 10).join(', ')}.` : ''} Jika "${colName}" maksudnya teks biasa, bungkus dengan tanda petik tunggal ('${colName}').`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      ...(isDoubleQuoted
        ? {
            quickFix: {
              label: `Ubah "${colName}" → '${colName}' (string)`,
              replacementSql: sql.replace(`"${colName}"`, `'${colName}'`),
            },
          }
        : isUnquotedValueContext && loc.endOffset > loc.startOffset
          ? {
              quickFix: {
                label: `Bungkus '${colName}' sebagai teks`,
                replacementSql: replaceRange(
                  sql,
                  loc.startOffset,
                  loc.endOffset,
                  `'${colName}'`,
                ),
              },
            }
          : closest && loc.endOffset > loc.startOffset
            ? {
                quickFix: {
                  label: `Ubah kolom "${colName}" → "${closest}"`,
                  replacementSql: replaceRange(
                    sql,
                    loc.startOffset,
                    loc.endOffset,
                    closest,
                  ),
                },
              }
            : {}),
    };
  }

  // 2b. SQLite AUTOINCREMENT only allowed on INTEGER PRIMARY KEY
  if (/AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY/i.test(err)) {
    const intMatch = /\bINT\b(?=\s+PRIMARY\s+KEY\s+AUTOINCREMENT)/i.exec(sql);
    const loc = intMatch
      ? {
          ...offsetToLineCol(sql, intMatch.index),
          end: offsetToLineCol(sql, intMatch.index + intMatch[0].length),
        }
      : null;
    return {
      id: 'rt-sqlite-int-ai',
      severity: 'error',
      category: 'DIALECT',
      title: 'AUTOINCREMENT di SQLite wajib memakai tipe INTEGER PRIMARY KEY',
      message:
        'SQLite hanya mengizinkan kata kunci AUTOINCREMENT pada kolom bertipe persis "INTEGER PRIMARY KEY AUTOINCREMENT" (tidak boleh "INT").',
      suggestion:
        'Ubah tipe kolom menjadi "INTEGER PRIMARY KEY AUTOINCREMENT".',
      exampleSql:
        'CREATE TABLE siswa (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT NOT NULL\n);',
      rawError: err,
      startLine: loc?.line ?? 1,
      startColumn: loc?.column ?? 1,
      endLine: loc?.end.line ?? 1,
      endColumn: loc?.end.column ?? 2,
      ...(intMatch
        ? {
            quickFix: {
              label: 'Ubah "INT" → "INTEGER"',
              replacementSql: replaceRange(
                sql,
                intMatch.index,
                intMatch.index + intMatch[0].length,
                'INTEGER',
              ),
            },
          }
        : {}),
    };
  }

  // 3. Table already exists
  const existsMatch =
    /table\s+["'`]?([^\s"'`]+)["'`]?\s+already exists/i.exec(err) ??
    /relation\s+"([^"]+)"\s+already exists/i.exec(err);
  if (existsMatch) {
    const tbl = existsMatch[1]!;
    const loc = locateTokenInSql(sql, tbl);
    const canAddIfNotExists =
      /CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/i.test(sql);
    return {
      id: `rt-table-exists-${tbl}`,
      severity: 'error',
      category: 'SCHEMA',
      title: `Tabel "${tbl}" sudah ada`,
      message: `Gagal membuat tabel "${tbl}" karena tabel dengan nama yang sama sudah ada di database ini.`,
      suggestion:
        'Tambahkan "IF NOT EXISTS" agar tidak error saat tabel sudah ada, atau gunakan nama tabel lain / hapus dulu tabel lama dengan DROP TABLE.',
      exampleSql: `CREATE TABLE IF NOT EXISTS ${tbl} (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nama TEXT\n);`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      ...(canAddIfNotExists
        ? {
            quickFix: {
              label: 'Tambahkan IF NOT EXISTS',
              replacementSql: sql.replace(
                /CREATE\s+TABLE\s+/i,
                'CREATE TABLE IF NOT EXISTS ',
              ),
            },
          }
        : {}),
    };
  }

  // 4. UNIQUE / PRIMARY KEY constraint failed
  const uniqueMatch =
    /UNIQUE constraint failed:\s*([^\n]+)/i.exec(err) ??
    /Duplicate entry\s+'([^']+)'\s+for key\s+'([^']+)'/i.exec(err) ??
    /duplicate key value violates unique constraint\s+"([^"]+)"/i.exec(err);
  if (uniqueMatch) {
    const target = uniqueMatch[1]!;
    const conflictHint =
      ctx.engine === 'mysql'
        ? 'INSERT IGNORE INTO ... atau ON DUPLICATE KEY UPDATE'
        : ctx.engine === 'postgres'
          ? 'INSERT INTO ... ON CONFLICT DO NOTHING / DO UPDATE'
          : 'INSERT OR IGNORE INTO ... atau INSERT OR REPLACE INTO ...';
    return {
      id: 'rt-unique-constraint',
      severity: 'error',
      category: 'CONSTRAINT',
      title: `Data duplikat pada kolom UNIQUE / PRIMARY KEY (${target})`,
      message: `Nilai yang Anda masukkan sudah dipakai oleh baris lain pada "${target}" yang memiliki aturan tidak boleh sama (UNIQUE / PRIMARY KEY).`,
      suggestion: `Gunakan nilai yang berbeda/unik, kosongkan kolom ID jika Auto Increment, atau gunakan "${conflictHint}" jika ingin melewati/memperbarui data duplikat.`,
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 5. NOT NULL constraint failed
  const notNullMatch =
    /NOT NULL constraint failed:\s*([^\n]+)/i.exec(err) ??
    /Column\s+'([^']+)'\s+cannot be null/i.exec(err) ??
    /null value in column\s+"([^"]+)"\s+.*not-null/i.exec(err);
  if (notNullMatch) {
    const col = notNullMatch[1]!;
    return {
      id: `rt-not-null-${col}`,
      severity: 'error',
      category: 'CONSTRAINT',
      title: `Kolom wajib "${col}" tidak boleh kosong (NULL)`,
      message: `Kolom "${col}" memiliki aturan NOT NULL, tetapi query Anda tidak memberikan nilai atau mengirim NULL untuk kolom tersebut.`,
      suggestion: `Sertakan kolom "${col}" beserta nilainya pada perintah INSERT/UPDATE Anda.`,
      exampleSql: `INSERT INTO nama_tabel (${col.split('.').pop()}) VALUES ('isi_nilai');`,
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 6. FOREIGN KEY constraint failed
  if (/FOREIGN KEY constraint failed|foreign key constraint|Cannot add or update a child row|Cannot delete or update a parent row/i.test(err)) {
    return {
      id: 'rt-fk-constraint',
      severity: 'error',
      category: 'CONSTRAINT',
      title: 'Pelanggaran relasi Foreign Key',
      message:
        'Operasi gagal karena melanggar hubungan antar tabel (Foreign Key): ID referensi yang dimasukkan belum ada di tabel induk, atau baris induk yang ingin dihapus masih dipakai oleh tabel anak.',
      suggestion:
        'Untuk INSERT/UPDATE: pastikan ID induk sudah ada di tabel referensi. Untuk DELETE: hapus dulu baris terkait di tabel anak atau aktifkan ON DELETE CASCADE.',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 7. CHECK constraint failed
  if (/CHECK constraint failed|violates check constraint/i.test(err)) {
    return {
      id: 'rt-check-constraint',
      severity: 'error',
      category: 'CONSTRAINT',
      title: 'Nilai melanggar aturan validasi CHECK',
      message: 'Nilai yang dimasukkan tidak memenuhi syarat aturan CHECK yang didefinisikan pada tabel.',
      suggestion: 'Periksa definisi tabel di tab Structure untuk melihat syarat nilai yang diperbolehkan (misalnya nilai >= 0).',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 8. Column count doesn't match value count
  const colCountMatch =
    /table\s+([^\s]+)\s+has\s+(\d+)\s+columns?\s+but\s+(\d+)\s+values?\s+were supplied/i.exec(err) ??
    /(\d+)\s+values?\s+for\s+(\d+)\s+columns?/i.exec(err);
  if (colCountMatch || /Column count doesn't match value count|INSERT has more target columns|INSERT has more expressions/i.test(err)) {
    return {
      id: 'rt-col-value-mismatch',
      severity: 'error',
      category: 'SYNTAX',
      title: 'Jumlah kolom dan jumlah nilai di VALUES tidak sama',
      message: colCountMatch
        ? `Tabel/daftar kolom mengharapkan jumlah kolom berbeda dengan jumlah nilai yang diberikan di VALUES (${err}).`
        : 'Jumlah kolom yang ditentukan pada INSERT INTO tidak cocok dengan jumlah nilai di dalam VALUES (...).',
      suggestion:
        'Sebaiknya selalu tulis nama kolom secara eksplisit, misal: INSERT INTO siswa (nama, kelas) VALUES (\'Budi\', \'11 RPL\'), lalu pastikan jumlah item di kedua tanda kurung sama persis.',
      exampleSql: "INSERT INTO siswa (nama, kelas) VALUES ('Budi', '11 RPL');",
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 9. Ambiguous column name
  const ambigMatch =
    /ambiguous column name:\s*([^\s;,"'`]+)/i.exec(err) ??
    /Column\s+'([^']+)'\s+in\s+.*\s+is ambiguous/i.exec(err) ??
    /column reference\s+"([^"]+)"\s+is ambiguous/i.exec(err);
  if (ambigMatch) {
    const col = ambigMatch[1]!;
    const loc = locateTokenInSql(sql, col);
    return {
      id: `rt-ambiguous-${col}`,
      severity: 'error',
      category: 'SCHEMA',
      title: `Nama kolom "${col}" ambigu (muncul di lebih dari 1 tabel)`,
      message: `Lebih dari satu tabel dalam query JOIN Anda memiliki kolom bernama "${col}", sehingga database bingung kolom dari tabel mana yang dimaksud.`,
      suggestion: `Tambahkan nama tabel atau alias di depan kolom, misalnya "siswa.${col}" atau "kelas.${col}".`,
      exampleSql: `SELECT siswa.${col}, kelas.nama FROM siswa JOIN kelas ON siswa.kelas_id = kelas.id;`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
    };
  }

  // 10. Datatype mismatch / invalid input syntax
  if (/datatype mismatch|Incorrect (integer|decimal|double|date|datetime) value|invalid input syntax for type/i.test(err)) {
    return {
      id: 'rt-type-mismatch',
      severity: 'error',
      category: 'CONSTRAINT',
      title: 'Tipe data tidak cocok',
      message:
        'Nilai yang dimasukkan tidak sesuai dengan tipe data kolom (misalnya memasukkan teks huruf ke kolom angka INTEGER/INT atau format tanggal yang salah).',
      suggestion:
        'Pastikan kolom angka diisi angka tanpa huruf, kolom teks dibungkus petik tunggal (\'...\'), dan format tanggal memakai YYYY-MM-DD.',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 11. No such function
  const fnMatch =
    /no such function:\s*([^\s(]+)/i.exec(err) ??
    /FUNCTION\s+([^\s]+)\s+does not exist/i.exec(err) ??
    /function\s+([^\s(]+)\(.*\)\s+does not exist/i.exec(err);
  if (fnMatch) {
    const fn = fnMatch[1]!;
    const loc = locateTokenInSql(sql, fn);
    const closest = findClosestMatch(fn.toUpperCase(), Array.from(BUILTIN_FUNCTIONS));
    return {
      id: `rt-no-fn-${fn}`,
      severity: 'error',
      category: 'DIALECT',
      title: `Fungsi "${fn}()" tidak dikenali di ${ctx.engine.toUpperCase()}`,
      message: closest
        ? `Fungsi "${fn}()" tidak ada di ${ctx.engine.toUpperCase()}. Maksud Anda "${closest}()"?`
        : `Fungsi "${fn}()" tidak tersedia pada engine ${ctx.engine.toUpperCase()}.`,
      suggestion:
        fn.toUpperCase() === 'NOW' && ctx.engine === 'sqlite'
          ? 'Di SQLite tidak ada fungsi NOW(). Gunakan "CURRENT_TIMESTAMP" atau "datetime(\'now\')".'
          : fn.toUpperCase() === 'CONCAT' && ctx.engine === 'sqlite'
            ? 'Di SQLite, gabungkan string memakai operator "||", misalnya: nama_depan || \' \' || nama_belakang.'
            : closest
              ? `Coba ubah menjadi "${closest}()".`
              : `Periksa dokumentasi fungsi bawaan ${ctx.engine.toUpperCase()} atau ejaan nama fungsi.`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      ...(fn.toUpperCase() === 'NOW' && ctx.engine === 'sqlite'
        ? {
            quickFix: {
              label: 'Ubah NOW() → CURRENT_TIMESTAMP',
              replacementSql: sql.replace(/\bNOW\s*\(\s*\)/gi, 'CURRENT_TIMESTAMP'),
            },
          }
        : {}),
    };
  }

  // 12. GROUP BY / aggregate misuse
  if (/misuse of aggregate|must appear in the GROUP BY clause|only_full_group_by/i.test(err)) {
    return {
      id: 'rt-group-by',
      severity: 'error',
      category: 'SYNTAX',
      title: 'Kesalahan penggunaan fungsi agregasi / GROUP BY',
      message:
        'Kolom biasa tidak boleh dicampur dengan fungsi agregasi (COUNT, SUM, AVG, MIN, MAX) tanpa dimasukkan ke dalam GROUP BY, dan fungsi agregasi tidak boleh dipakai di dalam klausa WHERE.',
      suggestion:
        'Masukkan semua kolom non-agregasi ke dalam "GROUP BY ...", dan gunakan "HAVING" (bukan WHERE) untuk memfilter hasil COUNT/SUM/AVG.',
      exampleSql: 'SELECT kelas, COUNT(*) AS jumlah FROM siswa GROUP BY kelas HAVING COUNT(*) > 5;',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 13. Incomplete input
  if (/incomplete input|unexpected end of input/i.test(err)) {
    const firstStatic = staticIssues[0];
    if (firstStatic) return { ...firstStatic, rawError: err };
    return {
      id: 'rt-incomplete',
      severity: 'error',
      category: 'SYNTAX',
      title: 'Query SQL belum lengkap / terpotong',
      message: 'Query berakhir sebelum perintah SQL selesai ditulis.',
      suggestion:
        'Periksa apakah ada tanda kurung "(", tanda petik \'...\', atau klausa (seperti WHERE / VALUES / SET) yang belum selesai diisi.',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 14. Syntax error near "X" — enrich with static analyzer + context-aware preceding-token inspection!
  const nearMatch =
    /near\s+"([^"]+)":\s*syntax error/i.exec(err) ??
    /syntax error at or near\s+"([^"]+)"/i.exec(err) ??
    /SQL syntax.*near\s+'([^']*)'/i.exec(err);
  if (nearMatch || /syntax error/i.test(err)) {
    // If our static analyzer already identified an exact root cause WITH a quickFix, surface it immediately!
    const actionableStatic = staticIssues.find((d) => Boolean(d.quickFix));
    if (actionableStatic) {
      return {
        ...actionableStatic,
        rawError: err,
      };
    }

    const nearToken = nearMatch?.[1]?.trim() ?? '';
    const offsetMatch = /\bat offset\s+(\d+)/i.exec(err);
    const errOffset = offsetMatch ? Number(offsetMatch[1]) : null;
    const { tokens } = tokenizeSql(sql);

    // Find the exact token index using engine offset first (verifying nearToken if given), then fallback to nearToken match
    let tokIdx = -1;
    const matchesNear = (t: SqlToken) =>
      !nearToken ||
      t.raw.toLowerCase() === nearToken.toLowerCase() ||
      t.value.toLowerCase() === nearToken.toLowerCase();

    if (errOffset !== null && !Number.isNaN(errOffset)) {
      const byOff = tokens.findIndex(
        (t) => errOffset >= t.startOffset && errOffset <= t.endOffset,
      );
      if (byOff !== -1 && matchesNear(tokens[byOff]!)) {
        tokIdx = byOff;
      } else {
        const nextByOff = tokens.findIndex(
          (t) => t.startOffset >= errOffset && matchesNear(t),
        );
        if (nextByOff !== -1) tokIdx = nextByOff;
      }
    }
    if (tokIdx === -1 && nearToken) {
      tokIdx = tokens.findIndex((t) => matchesNear(t));
    }

    const curTok = tokIdx >= 0 ? tokens[tokIdx]! : null;
    const prevTok = tokIdx > 0 ? tokens[tokIdx - 1]! : null;
    const prev2Tok = tokIdx > 1 ? tokens[tokIdx - 2]! : null;
    const nextTok = tokIdx >= 0 && tokIdx + 1 < tokens.length ? tokens[tokIdx + 1]! : null;

    // 14a. Check if the token RIGHT BEFORE the error is a misspelled keyword or merged keyword!
    // Classic case: "SELECT * FROM Siswa linit 1" -> SQLite says near "1", because "linit" was parsed as a table alias!
    if (prevTok && prevTok.type === 'word' && !SQL_KEYWORDS.has(prevTok.upper)) {
      const mergedPrev = MERGED_KEYWORD_MAP[prevTok.upper];
      if (mergedPrev) {
        return {
          id: `rt-prev-merged-${prevTok.startLine}-${prevTok.startColumn}`,
          severity: 'error',
          category: 'TYPO',
          title: `Kurang spasi pada kata kunci "${prevTok.raw}"`,
          message: `Kata "${prevTok.raw}" sebelum "${nearToken || curTok?.raw || ''}" (baris ${prevTok.startLine}, kolom ${prevTok.startColumn}) seharusnya dipisah menjadi "${mergedPrev}".`,
          suggestion: `Ubah "${prevTok.raw}" menjadi "${mergedPrev}".`,
          rawError: err,
          startLine: prevTok.startLine,
          startColumn: prevTok.startColumn,
          endLine: prevTok.endLine,
          endColumn: prevTok.endColumn,
          quickFix: {
            label: `Pisahkan "${prevTok.raw}" → "${mergedPrev}"`,
            replacementSql: replaceRange(
              sql,
              prevTok.startOffset,
              prevTok.endOffset,
              mergedPrev,
            ),
          },
        };
      }

      const prevCandidates =
        curTok?.type === 'number'
          ? ['LIMIT', 'OFFSET']
          : curTok?.upper === 'BY'
            ? ['ORDER', 'GROUP', 'PARTITION']
            : curTok?.upper === 'JOIN'
              ? ['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL']
              : curTok && ['TABLE', 'INDEX', 'VIEW', 'DATABASE'].includes(curTok.upper)
                ? ['CREATE', 'DROP', 'ALTER', 'TRUNCATE']
                : curTok?.type === 'punct' && curTok.value === '('
                  ? ['VALUES', 'IN', 'EXISTS', 'USING']
                  : [
                      ...STATEMENT_STARTERS,
                      ...CLAUSE_KEYWORDS,
                      'AND',
                      'OR',
                      'ON',
                      'AS',
                      'BY',
                      'ASC',
                      'DESC',
                      'NOT',
                      'IS',
                      'IN',
                    ];

      const prevExpected =
        COMMON_TYPO_MAP[prevTok.upper] ??
        findClosestMatch(prevTok.upper, prevCandidates, 2);

      if (prevExpected && prevExpected !== prevTok.upper) {
        return {
          id: `rt-prev-typo-${prevTok.startLine}-${prevTok.startColumn}`,
          severity: 'error',
          category: 'TYPO',
          title: `Salah ketik kata kunci SQL: "${prevTok.raw}"`,
          message: `Kata "${prevTok.raw}" tepat sebelum "${curTok?.raw ?? nearToken}" (baris ${prevTok.startLine}, kolom ${prevTok.startColumn}) kemungkinan salah ketik dari "${prevExpected}".`,
          suggestion: `Ubah "${prevTok.raw}" menjadi "${prevExpected}".`,
          rawError: err,
          startLine: prevTok.startLine,
          startColumn: prevTok.startColumn,
          endLine: prevTok.endLine,
          endColumn: prevTok.endColumn,
          quickFix: {
            label: `Ubah "${prevTok.raw}" → "${prevExpected}"`,
            replacementSql: replaceRange(
              sql,
              prevTok.startOffset,
              prevTok.endOffset,
              prevExpected,
            ),
          },
        };
      }
    }

    // 14b. Reserved SQL keyword used unquoted as table/column name (e.g. SELECT * FROM order)
    if (
      curTok &&
      curTok.type === 'word' &&
      SQL_KEYWORDS.has(curTok.upper) &&
      prevTok &&
      ['FROM', 'JOIN', 'INTO', 'TABLE', 'UPDATE'].includes(prevTok.upper)
    ) {
      return {
        id: `rt-reserved-ident-${curTok.startLine}-${curTok.startColumn}`,
        severity: 'error',
        category: 'SYNTAX',
        title: `Nama "${curTok.raw}" adalah kata kunci SQL yang dipesan`,
        message: `"${curTok.raw}" (baris ${curTok.startLine}, kolom ${curTok.startColumn}) merupakan kata kunci bawaan SQL sehingga tidak boleh dipakai langsung sebagai nama tabel/kolom tanpa tanda kutip.`,
        suggestion: `Bungkus nama tersebut dengan tanda kutip ganda "${curTok.raw}" atau gunakan nama lain.`,
        rawError: err,
        startLine: curTok.startLine,
        startColumn: curTok.startColumn,
        endLine: curTok.endLine,
        endColumn: curTok.endColumn,
        quickFix: {
          label: `Bungkus dengan kutip "${curTok.raw}"`,
          replacementSql: replaceRange(
            sql,
            curTok.startOffset,
            curTok.endOffset,
            `"${curTok.raw}"`,
          ),
        },
      };
    }

    // 14c. Missing operator '=' or 'AND' inside WHERE / HAVING / ON
    if (curTok && prevTok) {
      const inConditionClause = tokens
        .slice(0, tokIdx)
        .some((t) => ['WHERE', 'HAVING', 'ON'].includes(t.upper));

      if (
        inConditionClause &&
        (prevTok.type === 'word' || prevTok.type === 'ident') &&
        !SQL_KEYWORDS.has(prevTok.upper) &&
        (curTok.type === 'number' || curTok.type === 'string') &&
        prev2Tok &&
        ['WHERE', 'AND', 'OR', 'HAVING', 'ON'].includes(prev2Tok.upper)
      ) {
        return {
          id: `rt-missing-eq-${curTok.startLine}-${curTok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Operator "=" hilang antara "${prevTok.raw}" dan ${curTok.raw}`,
          message: `Kondisi perbandingan pada baris ${curTok.startLine}, kolom ${curTok.startColumn} membutuhkan operator seperti "=" sebelum ${curTok.raw}.`,
          suggestion: `Sisipkan "=" sehingga menjadi "${prevTok.raw} = ${curTok.raw}".`,
          rawError: err,
          startLine: curTok.startLine,
          startColumn: curTok.startColumn,
          endLine: curTok.endLine,
          endColumn: curTok.endColumn,
          quickFix: {
            label: `Sisipkan "=" sebelum ${curTok.raw}`,
            replacementSql: replaceRange(
              sql,
              curTok.startOffset,
              curTok.startOffset,
              '= ',
            ),
          },
        };
      }

      if (
        inConditionClause &&
        (prevTok.type === 'number' ||
          prevTok.type === 'string' ||
          prevTok.upper === 'NULL') &&
        (curTok.type === 'word' || curTok.type === 'ident') &&
        !SQL_KEYWORDS.has(curTok.upper) &&
        nextTok &&
        (COMPARISON_OPS.has(nextTok.upper) || COMPARISON_OPS.has(nextTok.value))
      ) {
        return {
          id: `rt-missing-and-${curTok.startLine}-${curTok.startColumn}`,
          severity: 'error',
          category: 'SYNTAX',
          title: `Kata penghubung "AND" / "OR" hilang sebelum "${curTok.raw}"`,
          message: `Dua kondisi di dalam WHERE/HAVING (baris ${curTok.startLine}, kolom ${curTok.startColumn}) harus dihubungkan dengan "AND" atau "OR".`,
          suggestion: `Sisipkan "AND" (atau "OR") sebelum "${curTok.raw}".`,
          rawError: err,
          startLine: curTok.startLine,
          startColumn: curTok.startColumn,
          endLine: curTok.endLine,
          endColumn: curTok.endColumn,
          quickFix: {
            label: `Sisipkan "AND" sebelum "${curTok.raw}"`,
            replacementSql: replaceRange(
              sql,
              curTok.startOffset,
              curTok.startOffset,
              'AND ',
            ),
          },
        };
      }

      // 14d. Missing comma ',' between items in list (VALUES (1 'Budi'), INSERT (id nama), UPDATE SET a = 1 b = 2, CREATE TABLE (id INT nama TEXT))
      const prevIsValueOrIdent =
        prevTok.type === 'word' ||
        prevTok.type === 'ident' ||
        prevTok.type === 'string' ||
        prevTok.type === 'number' ||
        prevTok.value === ')';
      const curIsValueOrIdent =
        (curTok.type === 'word' && !SQL_KEYWORDS.has(curTok.upper)) ||
        curTok.type === 'ident' ||
        curTok.type === 'string' ||
        curTok.type === 'number';

      if (prevIsValueOrIdent && curIsValueOrIdent) {
        // Count unclosed parens before tokIdx to detect list inside (...)
        let openDepth = 0;
        for (let k = 0; k < tokIdx; k += 1) {
          if (tokens[k]!.value === '(') openDepth += 1;
          else if (tokens[k]!.value === ')') openDepth = Math.max(0, openDepth - 1);
        }
        const inSetClause =
          tokens[0]?.upper === 'UPDATE' &&
          tokens.slice(0, tokIdx).some((t) => t.upper === 'SET') &&
          !tokens.slice(0, tokIdx).some((t) => t.upper === 'WHERE') &&
          nextTok?.value === '=';

        if (openDepth > 0 || inSetClause) {
          return {
            id: `rt-missing-comma-${curTok.startLine}-${curTok.startColumn}`,
            severity: 'error',
            category: 'SYNTAX',
            title: `Lupa tanda koma (,) sebelum "${curTok.raw}"`,
            message: `Tampak kurang tanda koma pemisah "," antara "${prevTok.raw}" dan "${curTok.raw}" (baris ${curTok.startLine}, kolom ${curTok.startColumn}).`,
            suggestion: `Tambahkan tanda koma "," tepat setelah "${prevTok.raw}".`,
            rawError: err,
            startLine: curTok.startLine,
            startColumn: curTok.startColumn,
            endLine: curTok.endLine,
            endColumn: curTok.endColumn,
            quickFix: {
              label: `Sisipkan koma (,) sebelum "${curTok.raw}"`,
              replacementSql: replaceRange(sql, prevTok.endOffset, prevTok.endOffset, ','),
            },
          };
        }
      }
    }

    // If none of the targeted runtime root-cause patterns matched, fall back to static analyzer insight (if any)
    if (staticIssues.length > 0) {
      return {
        ...staticIssues[0]!,
        rawError: err,
      };
    }

    const loc = curTok
      ? {
          startLine: curTok.startLine,
          startColumn: curTok.startColumn,
          endLine: curTok.endLine,
          endColumn: curTok.endColumn,
          startOffset: curTok.startOffset,
          endOffset: curTok.endOffset,
        }
      : locateTokenInSql(sql, nearToken);
    const closestKw =
      nearToken.length >= 2
        ? COMMON_TYPO_MAP[nearToken.toUpperCase()] ??
          MERGED_KEYWORD_MAP[nearToken.toUpperCase()] ??
          findClosestMatch(
            nearToken.toUpperCase(),
            [...STATEMENT_STARTERS, ...CLAUSE_KEYWORDS],
            2,
          )
        : null;

    return {
      id: `rt-syntax-${nearToken || 'generic'}`,
      severity: 'error',
      category: 'SYNTAX',
      title: nearToken
        ? `Kesalahan sintaks di dekat "${nearToken}"`
        : 'Kesalahan sintaks SQL',
      message: nearToken
        ? `Database tidak bisa memproses bagian di sekitar "${nearToken}" (baris ${loc.startLine}, kolom ${loc.startColumn}).${closestKw && closestKw !== nearToken.toUpperCase() ? ` Kemungkinan maksud Anda "${closestKw}".` : ''}`
        : 'Struktur atau penulisan perintah SQL tidak dikenali oleh database.',
      suggestion:
        closestKw && closestKw !== nearToken.toUpperCase()
          ? `Coba ubah "${nearToken}" menjadi "${closestKw}", lalu periksa tanda koma, spasi, dan tanda kurung di sekitarnya.`
          : `Periksa tepat sebelum "${nearToken || 'bagian error'}": biasanya disebabkan lupa tanda koma (,), kurang spasi, tanda kurung/petik belum ditutup, atau nama tabel/kolom memakai kata kunci SQL (bungkus dengan tanda kutip "${nearToken || 'nama'}").`,
      rawError: err,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
      ...(closestKw &&
      closestKw !== nearToken.toUpperCase() &&
      loc.endOffset > loc.startOffset
        ? {
            quickFix: {
              label: `Ubah "${nearToken}" → "${closestKw}"`,
              replacementSql: replaceRange(
                sql,
                loc.startOffset,
                loc.endOffset,
                closestKw,
              ),
            },
          }
        : {}),
    };
  }

  // 15. Database locked / busy
  if (/database is locked|database table is locked|Lock wait timeout|deadlock/i.test(err)) {
    return {
      id: 'rt-locked',
      severity: 'error',
      category: 'RUNTIME',
      title: 'Database sedang terkunci (locked)',
      message: 'Database sedang digunakan oleh transaksi atau proses lain yang belum selesai.',
      suggestion:
        'Tunggu beberapa detik lalu jalankan ulang query. Jika sebelumnya Anda menjalankan BEGIN TRANSACTION, pastikan sudah ditutup dengan COMMIT atau ROLLBACK.',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 16. Division by zero
  if (/division by zero/i.test(err)) {
    return {
      id: 'rt-div-zero',
      severity: 'error',
      category: 'RUNTIME',
      title: 'Pembagian dengan nol (Division by Zero)',
      message: 'Query mencoba membagi angka dengan 0.',
      suggestion: 'Gunakan NULLIF(penyebut, 0) untuk mencegah pembagian dengan nol, misalnya: nilai / NULLIF(jumlah, 0).',
      rawError: err,
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    };
  }

  // 17. Fallback: still attach static insight if any, otherwise friendly Indonesian wrapper
  if (staticIssues.length > 0) {
    return { ...staticIssues[0]!, rawError: err };
  }

  return {
    id: 'rt-generic',
    severity: 'error',
    category: 'RUNTIME',
    title: 'Gagal menjalankan query SQL',
    message: 'Database menolak query ini. Lihat detail pesan asli dari engine database di bawah untuk petunjuk teknis.',
    suggestion:
      'Periksa nama tabel, nama kolom, tipe data nilai, dan struktur sintaks sesuai engine database yang sedang aktif.',
    rawError: err,
    startLine: 1,
    startColumn: 1,
    endLine: 1,
    endColumn: 2,
  };
}

function deduplicateDiagnostics(list: SqlDiagnostic[]): SqlDiagnostic[] {
  const seen = new Set<string>();
  const out: SqlDiagnostic[] = [];
  for (const item of list) {
    const key = `${item.category}:${item.startLine}:${item.startColumn}:${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
