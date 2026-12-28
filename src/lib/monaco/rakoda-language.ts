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
        [/`/, { token: 'string.quote', bracket: '@close', next: '@pop' }],
      ],

      whitespace: [
        [/[ \t\r\n]+/, 'white'],
        [/\/\/.*$/, 'comment'],
      ],
    },
  });

  monaco.languages.registerCompletionItemProvider(RAKODA_LANGUAGE_ID, {
    provideCompletionItems: (model, position) => {
      const word = model.getWordUntilPosition(position);
      const range: Monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions: Monaco.languages.CompletionItem[] = [
        ...RAKODA_KEYWORDS.map((kw) => ({
          label: kw,
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: kw,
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
          range,
        })),
      ];

      return { suggestions };
    },
  });
}
