export interface LanguageInfo {
  monacoLanguage: string;
  displayLabel: string;
}

const EXTENSION_MAP: Record<string, LanguageInfo> = {
  rpl: { monacoLanguage: 'rakoda', displayLabel: 'RPL' },
  rakoda: { monacoLanguage: 'rakoda', displayLabel: 'RPL' },
  html: { monacoLanguage: 'html', displayLabel: 'HTML' },
  htm: { monacoLanguage: 'html', displayLabel: 'HTML' },
  xml: { monacoLanguage: 'xml', displayLabel: 'XML' },
  css: { monacoLanguage: 'css', displayLabel: 'CSS' },
  scss: { monacoLanguage: 'scss', displayLabel: 'SCSS' },
  js: { monacoLanguage: 'javascript', displayLabel: 'JavaScript' },
  jsx: { monacoLanguage: 'javascript', displayLabel: 'JavaScript' },
  mjs: { monacoLanguage: 'javascript', displayLabel: 'JavaScript' },
  cjs: { monacoLanguage: 'javascript', displayLabel: 'JavaScript' },
  ts: { monacoLanguage: 'typescript', displayLabel: 'TypeScript' },
  tsx: { monacoLanguage: 'typescript', displayLabel: 'TypeScript' },
  json: { monacoLanguage: 'json', displayLabel: 'JSON' },
  php: { monacoLanguage: 'php', displayLabel: 'PHP' },
  py: { monacoLanguage: 'python', displayLabel: 'Python' },
  rs: { monacoLanguage: 'rust', displayLabel: 'Rust' },
  java: { monacoLanguage: 'java', displayLabel: 'Java' },
  sql: { monacoLanguage: 'sql', displayLabel: 'SQL' },
  md: { monacoLanguage: 'markdown', displayLabel: 'Markdown' },
  yaml: { monacoLanguage: 'yaml', displayLabel: 'YAML' },
  yml: { monacoLanguage: 'yaml', displayLabel: 'YAML' },
  sh: { monacoLanguage: 'shell', displayLabel: 'Shell' },
  go: { monacoLanguage: 'go', displayLabel: 'Go' },
  rb: { monacoLanguage: 'ruby', displayLabel: 'Ruby' },
  c: { monacoLanguage: 'c', displayLabel: 'C' },
  cpp: { monacoLanguage: 'cpp', displayLabel: 'C++' },
  cs: { monacoLanguage: 'csharp', displayLabel: 'C#' },
  kt: { monacoLanguage: 'kotlin', displayLabel: 'Kotlin' },
  dart: { monacoLanguage: 'dart', displayLabel: 'Dart' },
  txt: { monacoLanguage: 'plaintext', displayLabel: 'Plain Text' },
};

export function detectLanguageFromPath(filePath: string): LanguageInfo {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.rpl.html')) {
    return { monacoLanguage: 'html', displayLabel: 'RPL HTML' };
  }
  const base = lower.split(/[\\/]/).pop() ?? lower;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) {
    return { monacoLanguage: 'plaintext', displayLabel: 'Plain Text' };
  }
  const ext = base.slice(dotIdx + 1);
  return EXTENSION_MAP[ext] ?? { monacoLanguage: 'plaintext', displayLabel: ext.toUpperCase() };
}
