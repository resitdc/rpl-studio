import type * as Monaco from 'monaco-editor';

export type StudioEditorTheme =
  | 'VS2015'
  | 'Monokai'
  | 'Monokai Sublime'
  | 'Dracula'
  | 'GitHub'
  | 'Atom One Dark';

const THEME_ID_MAP: Record<StudioEditorTheme, string> = {
  VS2015: 'rpl-vs2015',
  Monokai: 'rpl-monokai',
  'Monokai Sublime': 'rpl-monokai-sublime',
  Dracula: 'rpl-dracula',
  GitHub: 'rpl-github-dark',
  'Atom One Dark': 'rpl-atom-one-dark',
};

const SHARED_EDITOR_COLORS = {
  'editor.background': '#1e1e1e',
  'editor.lineHighlightBackground': '#ffffff14',
  'editorLineNumber.foreground': '#6e7681',
  'editorLineNumber.activeForeground': '#c6c6c6',
  'editor.selectionBackground': '#264f78',
  'editor.findMatchHighlightBackground': '#623a18',
};

let themesRegistered = false;

export function getMonacoThemeId(theme: StudioEditorTheme): string {
  return THEME_ID_MAP[theme] ?? THEME_ID_MAP.VS2015;
}

export function registerStudioThemes(monaco: typeof Monaco): void {
  if (themesRegistered) return;
  themesRegistered = true;

  monaco.editor.defineTheme(THEME_ID_MAP.VS2015, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: '569CD6', fontStyle: 'bold' },
      { token: 'constant', foreground: '569CD6' },
      { token: 'support.function', foreground: 'DCDCAA' },
      { token: 'string', foreground: 'CE9178' },
      { token: 'number', foreground: 'B5CEA8' },
      { token: 'comment', foreground: '6A9955', fontStyle: 'italic' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });

  monaco.editor.defineTheme(THEME_ID_MAP.Monokai, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'F92672', fontStyle: 'bold' },
      { token: 'constant', foreground: 'AE81FF' },
      { token: 'support.function', foreground: 'A6E22E' },
      { token: 'string', foreground: 'E6DB74' },
      { token: 'number', foreground: 'AE81FF' },
      { token: 'comment', foreground: '75715E', fontStyle: 'italic' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });

  monaco.editor.defineTheme(THEME_ID_MAP['Monokai Sublime'], {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'F92672' },
      { token: 'constant', foreground: 'AE81FF' },
      { token: 'support.function', foreground: '66D9EF' },
      { token: 'string', foreground: 'E6DB74' },
      { token: 'number', foreground: 'AE81FF' },
      { token: 'comment', foreground: '75715E' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });

  monaco.editor.defineTheme(THEME_ID_MAP.Dracula, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'FF79C6', fontStyle: 'bold' },
      { token: 'constant', foreground: 'BD93F9' },
      { token: 'support.function', foreground: '50FA7B' },
      { token: 'string', foreground: 'F1FA8C' },
      { token: 'number', foreground: 'BD93F9' },
      { token: 'comment', foreground: '6272A4', fontStyle: 'italic' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });

  monaco.editor.defineTheme(THEME_ID_MAP.GitHub, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'FF7B72', fontStyle: 'bold' },
      { token: 'constant', foreground: '79C0FF' },
      { token: 'support.function', foreground: 'D2A8FF' },
      { token: 'string', foreground: 'A5D6FF' },
      { token: 'number', foreground: '79C0FF' },
      { token: 'comment', foreground: '8B949E', fontStyle: 'italic' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });

  monaco.editor.defineTheme(THEME_ID_MAP['Atom One Dark'], {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword', foreground: 'C678DD', fontStyle: 'bold' },
      { token: 'constant', foreground: 'D19A66' },
      { token: 'support.function', foreground: '61AFEF' },
      { token: 'string', foreground: '98C379' },
      { token: 'number', foreground: 'D19A66' },
      { token: 'comment', foreground: '5C6370', fontStyle: 'italic' },
    ],
    colors: SHARED_EDITOR_COLORS,
  });
}
