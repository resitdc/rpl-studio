import type * as Monaco from 'monaco-editor';

export const RAKODA_LANGUAGE_ID = 'rakoda';

export const RAKODA_KEYWORDS = [
  'jika',
  'tidak',
  'maka',
  'selama',
  'ulangi',
  'dalam',
  'selesai',
  'coba',
  'tangkap',
  'lempar',
  'impor',
  'gabung',
  'pakai',
  'buat',
  'fungsi',
  'kembalikan',
  'adalah',
  'bukan',
  'ini',
  'dan',
  'atau',
];

export const RAKODA_LITERALS = ['benar', 'salah', 'kosong'];

export const RAKODA_BUILTINS = [
  'cetak',
  'tampilkan',
  'baca',
  'tulis',
  'panjang',
  'string',
  'angka',
  'waktu',
  'kripto',
  'json',
  'list',
  'db',
  'web',
  'matematika',
];

export const RAKODA_HOVER_DOCS: Record<string, { signature: string; doc: string }> = {
  buat: {
    signature: 'buat <nama> = <nilai>',
    doc: 'Mendeklarasikan variabel baru dalam bahasa Rakoda.',
  },
  fungsi: {
    signature: 'fungsi <nama>(param1, param2) ... selesai',
    doc: 'Mendefinisikan fungsi yang dapat dipanggil ulang dan mengembalikan nilai dengan `kembalikan`.',
  },
  kembalikan: {
    signature: 'kembalikan <ekspresi>',
    doc: 'Mengembalikan nilai dari dalam blok `fungsi`.',
  },
  jika: {
    signature: 'jika <kondisi> maka ... tidak ... selesai',
    doc: 'Percabangan kondisional. Akhiri blok dengan `selesai`.',
  },
  selama: {
    signature: 'selama <kondisi> ... selesai',
    doc: 'Perulangan selama kondisi bernilai `benar`.',
  },
  ulangi: {
    signature: 'ulangi <item> dalam <daftar> ... selesai',
    doc: 'Iterasi setiap elemen pada array/daftar atau rentang angka.',
  },
  coba: {
    signature: 'coba ... tangkap err ... selesai',
    doc: 'Menangani error runtime agar program tidak berhenti mendadak.',
  },
  cetak: {
    signature: 'cetak(nilai, ...)',
    doc: 'Mencetak teks atau nilai ke output terminal dengan baris baru.',
  },
  tampilkan: {
    signature: 'tampilkan(nilai)',
    doc: 'Menampilkan hasil ekspresi ke konsol output.',
  },
  baca: {
    signature: 'baca(pesan?)',
    doc: 'Membaca input teks dari pengguna atau file.',
  },
  panjang: {
    signature: 'panjang(teks_atau_daftar)',
    doc: 'Mengembalikan jumlah karakter string atau jumlah elemen daftar.',
  },
  json: {
    signature: 'json.parse(teks) / json.stringify(objek)',
    doc: 'Modul bawaan untuk parsing dan serialisasi data JSON.',
  },
  web: {
    signature: 'web.ambil(url) / web.kirim(url, data)',
    doc: 'Modul bawaan HTTP client & web server Rakoda.',
  },
  db: {
    signature: 'db.buka(path) / db.query(conn, sql)',
    doc: 'Modul bawaan untuk mengakses database SQLite/SQL dari kode Rakoda.',
  },
  matematika: {
    signature: 'matematika.akar(x) / matematika.bulat(x) / matematika.acak()',
    doc: 'Kumpulan fungsi matematika standar (trigonometri, pembulatan, pangkat, acak).',
  },
  waktu: {
    signature: 'waktu.sekarang() / waktu.format(ts)',
    doc: 'Modul bawaan tanggal, jam, dan timestamp.',
  },
  kripto: {
    signature: 'kripto.sha256(teks) / kripto.uuid()',
    doc: 'Modul bawaan hashing kriptografi dan generator UUID.',
  },
  list: {
    signature: 'list.tambah(arr, item) / list.urut(arr)',
    doc: 'Utilitas manipulasi daftar/array.',
  },
};

export const HTML_VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const INDENT_OPEN_RE = /^(jika|selama|ulangi|fungsi|coba)\b/;
const INDENT_MID_RE = /^(tidak|jika\s+tidak|tangkap)\b/;
const INDENT_CLOSE_RE = /^selesai\b/;

/**
 * Clean deterministic code formatter for Rakoda (`.rpl`) files.
 * Normalizes 2-space block indentation for `jika/selama/ulangi/fungsi/coba` ... `selesai`
 * as well as `{ ... }` blocks, trims trailing spaces, and keeps blank lines clean.
 */
export function formatRakodaCode(source: string): string {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let indent = 0;
  let consecutiveBlanks = 0;
  let inBacktickString = false;

  for (const rawLine of rawLines) {
    if (inBacktickString) {
      out.push(rawLine.replace(/[ \t]+$/, ''));
      const ticks = (rawLine.match(/`/g) ?? []).length;
      if (ticks % 2 === 1) inBacktickString = false;
      continue;
    }

    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 1 && out.length > 0) {
        out.push('');
      }
      continue;
    }
    consecutiveBlanks = 0;

    const startsCloseBrace = trimmed.startsWith('}');
    const isCloseKeyword = INDENT_CLOSE_RE.test(trimmed);
    const isMidKeyword = INDENT_MID_RE.test(trimmed);

    if (startsCloseBrace || isCloseKeyword || isMidKeyword) {
      indent = Math.max(0, indent - 1);
    }

    out.push(`${'  '.repeat(indent)}${trimmed}`);

    const ticks = (trimmed.match(/`/g) ?? []).length;
    if (ticks % 2 === 1) {
      inBacktickString = true;
      continue;
    }

    const opensBrace = trimmed.endsWith('{');
    const singleLineBraceBlock = trimmed.includes('{') && trimmed.endsWith('}');
    const opensKeyword =
      INDENT_OPEN_RE.test(trimmed) &&
      !/\bselesai\b/.test(trimmed) &&
      !singleLineBraceBlock;

    if (opensBrace || opensKeyword || isMidKeyword) {
      indent += 1;
    }
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

function extractLocalRakodaSymbols(text: string): {
  vars: string[];
  funcs: string[];
} {
  const vars = new Set<string>();
  const funcs = new Set<string>();
  const varRe = /\bbuat\s+([a-zA-Z_]\w*)/g;
  const fnRe = /\bfungsi\s+([a-zA-Z_]\w*)/g;
  let m = varRe.exec(text);
  while (m) {
    if (m[1]) vars.add(m[1]);
    m = varRe.exec(text);
  }
  m = fnRe.exec(text);
  while (m) {
    if (m[1]) funcs.add(m[1]);
    m = fnRe.exec(text);
  }
  return { vars: Array.from(vars), funcs: Array.from(funcs) };
}

let registered = false;

export function registerRakodaLanguage(monaco: typeof Monaco): void {
  if (registered) return;
  registered = true;

  monaco.languages.register({
    id: RAKODA_LANGUAGE_ID,
    extensions: ['.rpl', '.rakoda'],
    aliases: ['Rakoda', 'RPL', 'rpl'],
  });

  monaco.languages.setLanguageConfiguration(RAKODA_LANGUAGE_ID, {
    comments: {
      lineComment: '//',
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
      { open: '`', close: '`', notIn: ['string'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: '`', close: '`' },
    ],
  });

  monaco.languages.setMonarchTokensProvider(RAKODA_LANGUAGE_ID, {
    keywords: RAKODA_KEYWORDS,
    literals: RAKODA_LITERALS,
    builtins: RAKODA_BUILTINS,
    operators: ['=', '>', '<', '!', '==', '<=', '>=', '!=', '+', '-', '*', '/', '%'],
    symbols: /[=><!~?:&|+\-*/^%]+/,
    escapes: /\\(?:[abfnrtv\\"']|x[0-9A-Fa-f]{1,4}|u[0-9A-Fa-f]{4})/,

    tokenizer: {
      root: [
        [
          /[a-zA-Z_]\w*/,
          {
            cases: {
              '@keywords': 'keyword',
              '@literals': 'constant',
              '@builtins': 'support.function',
              '@default': 'identifier',
            },
          },
        ],
        { include: '@whitespace' },
        [/[{}()[\]]/, '@brackets'],
        [/@symbols/, { cases: { '@operators': 'operator', '@default': '' } }],
        [/\d+(\.\d+)?/, 'number'],
        [/[;,.]/, 'delimiter'],
        [/"([^"\\]|\\.)*$/, 'string.invalid'],
        [/"/, { token: 'string.quote', bracket: '@open', next: '@stringDouble' }],
        [/`/, { token: 'string.quote', bracket: '@open', next: '@stringBacktick' }],
      ],

      stringDouble: [
        [/[^\\"]+/, 'string'],
        [/@escapes/, 'string.escape'],
        [/\\./, 'string.escape.invalid'],
        [/"/, { token: 'string.quote', bracket: '@close', next: '@pop' }],
      ],

      stringBacktick: [
        [/[^\\`]+/, 'string'],
        [/@escapes/, 'string.escape'],
        [/\\./, 'string.escape.invalid'],
        [/`/, { token: 'string.quote', bracket: '@close', next: '@pop' }],
      ],

      whitespace: [
        [/[ \t\r\n]+/, 'white'],
        [/\/\/.*$/, 'comment'],
      ],
    },
  });

  // Rich Completion Provider (Snippets + Keywords + Built-ins + Local Vars/Functions)
  monaco.languages.registerCompletionItemProvider(RAKODA_LANGUAGE_ID, {
    provideCompletionItems: (model, position) => {
      const word = model.getWordUntilPosition(position);
      const range: Monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const { vars, funcs } = extractLocalRakodaSymbols(model.getValue());
      const snippetRule =
        monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

      const snippets: Monaco.languages.CompletionItem[] = [
        {
          label: 'jika ... maka ... selesai',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'jika ${1:kondisi} maka\n  ${2:// kode}\nselesai',
          insertTextRules: snippetRule,
          documentation: 'Blok percabangan jika-maka-selesai',
          range,
        },
        {
          label: 'fungsi ... selesai',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'fungsi ${1:namaFungsi}(${2:param})\n  ${3:kembalikan kosong}\nselesai',
          insertTextRules: snippetRule,
          documentation: 'Definisi fungsi Rakoda',
          range,
        },
        {
          label: 'selama ... selesai',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'selama ${1:kondisi}\n  ${2:// kode}\nselesai',
          insertTextRules: snippetRule,
          documentation: 'Perulangan selama kondisi benar',
          range,
        },
        {
          label: 'ulangi ... dalam ... selesai',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'ulangi ${1:item} dalam ${2:daftar}\n  ${3:cetak(item)}\nselesai',
          insertTextRules: snippetRule,
          documentation: 'Iterasi elemen dalam daftar',
          range,
        },
        {
          label: 'coba ... tangkap ... selesai',
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: 'coba\n  ${1:// kode}\ntangkap ${2:err}\n  cetak(${2:err})\nselesai',
          insertTextRules: snippetRule,
          documentation: 'Penanganan error coba-tangkap',
          range,
        },
      ];

      const suggestions: Monaco.languages.CompletionItem[] = [
        ...snippets,
        ...RAKODA_KEYWORDS.map((kw) => ({
          label: kw,
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: kw,
          documentation: RAKODA_HOVER_DOCS[kw]?.doc,
          range,
        })),
        ...RAKODA_LITERALS.map((lit) => ({
          label: lit,
          kind: monaco.languages.CompletionItemKind.Constant,
          insertText: lit,
          range,
        })),
        ...RAKODA_BUILTINS.map((fn) => ({
          label: fn,
          kind: monaco.languages.CompletionItemKind.Function,
          insertText: fn,
          detail: RAKODA_HOVER_DOCS[fn]?.signature,
          documentation: RAKODA_HOVER_DOCS[fn]?.doc,
          range,
        })),
        ...vars.map((v) => ({
          label: v,
          kind: monaco.languages.CompletionItemKind.Variable,
          insertText: v,
          detail: 'Variabel lokal',
          range,
        })),
        ...funcs.map((f) => ({
          label: f,
          kind: monaco.languages.CompletionItemKind.Function,
          insertText: `${f}($0)`,
          insertTextRules: snippetRule,
          detail: 'Fungsi lokal',
          range,
        })),
      ];

      return { suggestions };
    },
  });

  // Hover Documentation Provider
  monaco.languages.registerHoverProvider(RAKODA_LANGUAGE_ID, {
    provideHover: (model, position) => {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const entry = RAKODA_HOVER_DOCS[word.word];
      if (!entry) return null;
      return {
        range: new monaco.Range(
          position.lineNumber,
          word.startColumn,
          position.lineNumber,
          word.endColumn,
        ),
        contents: [
          { value: `**\`${entry.signature}\`**` },
          { value: entry.doc },
        ],
      };
    },
  });

  // Document Formatting Provider (Shift+Alt+F / Rapikan Kode)
  monaco.languages.registerDocumentFormattingEditProvider(RAKODA_LANGUAGE_ID, {
    provideDocumentFormattingEdits: (model) => {
      const formatted = formatRakodaCode(model.getValue());
      return [
        {
          range: model.getFullModelRange(),
          text: formatted,
        },
      ];
    },
  });
}
