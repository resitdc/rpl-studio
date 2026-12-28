import { create } from 'zustand';
import { eventBus, type StudioSettingsSnapshot } from '@/core/events';
import type { StudioEditorTheme } from '@/lib/monaco';
import type { SettingsState } from '../types/settings.types';

const KEYS = {
  lowEndMode: 'setting_low_end_mode',
  autoSave: 'setting_auto_save',
  autoCloseHtmlTags: 'setting_auto_close_html_tags',
  wordWrap: 'setting_word_wrap',
  editorFontSize: 'setting_editor_font_size',
  editorTheme: 'setting_editor_theme',
  terminalFontSize: 'setting_terminal_font_size',
  terminalHeight: 'setting_terminal_height',
  identityName: 'identity_name',
  identityAvatar: 'identity_avatar',
} as const;

export const STUDIO_EDITOR_THEMES: StudioEditorTheme[] = [
  'VS2015',
  'Monokai',
  'Monokai Sublime',
  'Dracula',
  'GitHub',
  'Atom One Dark',
];

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {
    return fallback;
  }
}

function readNum(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  } catch {
    return fallback;
  }
}

function readTheme(): StudioEditorTheme {
  try {
    const raw = localStorage.getItem(KEYS.editorTheme);
    if (raw && STUDIO_EDITOR_THEMES.includes(raw as StudioEditorTheme)) {
      return raw as StudioEditorTheme;
    }
  } catch {
    // Ignore storage errors.
  }
  return 'VS2015';
}

function readString(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors.
  }
}

function loadSnapshotFromStorage(): StudioSettingsSnapshot {
  return {
    isLowEndMode: readBool(KEYS.lowEndMode, false),
    isAutoSave: readBool(KEYS.autoSave, false),
    isAutoCloseHtmlTags: readBool(KEYS.autoCloseHtmlTags, true),
    isWordWrap: readBool(KEYS.wordWrap, false),
    editorFontSize: readNum(KEYS.editorFontSize, 13, 10, 30),
    editorTheme: readTheme(),
    terminalFontSize: readNum(KEYS.terminalFontSize, 12, 10, 24),
    terminalHeight: readNum(KEYS.terminalHeight, 170, 150, 500),
  };
}

function extractSnapshot(state: SettingsState): StudioSettingsSnapshot {
  return {
    isLowEndMode: state.isLowEndMode,
    isAutoSave: state.isAutoSave,
    isAutoCloseHtmlTags: state.isAutoCloseHtmlTags,
    isWordWrap: state.isWordWrap,
    editorFontSize: state.editorFontSize,
    editorTheme: state.editorTheme,
    terminalFontSize: state.terminalFontSize,
    terminalHeight: state.terminalHeight,
  };
}

const initialSnapshot = loadSnapshotFromStorage();

export const useSettingsStore = create<SettingsState>((set, get) => {
  const applyAndEmit = (
    patch: Partial<StudioSettingsSnapshot>,
    storageKey: string,
    storageVal: string,
  ) => {
    writeStorage(storageKey, storageVal);
    set(patch);
    eventBus.emit('settings:changed', extractSnapshot(get()));
  };

  return {
    ...initialSnapshot,
    isOverlayOpen: false,
    profileName: readString(KEYS.identityName),
    profileAvatar: readString(KEYS.identityAvatar) || '🐼',

    initSettings: () => {
      const snapshot = loadSnapshotFromStorage();
      const profileName = readString(KEYS.identityName);
      const profileAvatar = readString(KEYS.identityAvatar) || profileName || '🐼';
      set({ ...snapshot, profileName, profileAvatar });
      eventBus.emit('settings:changed', snapshot);
    },

    openOverlay: () => set({ isOverlayOpen: true }),
    closeOverlay: () => set({ isOverlayOpen: false }),

    setLowEndMode: (enabled) =>
      applyAndEmit({ isLowEndMode: enabled }, KEYS.lowEndMode, String(enabled)),

    setAutoSave: (enabled) =>
      applyAndEmit({ isAutoSave: enabled }, KEYS.autoSave, String(enabled)),

    setAutoCloseHtmlTags: (enabled) =>
      applyAndEmit(
        { isAutoCloseHtmlTags: enabled },
        KEYS.autoCloseHtmlTags,
        String(enabled),
      ),

    setWordWrap: (enabled) =>
      applyAndEmit({ isWordWrap: enabled }, KEYS.wordWrap, String(enabled)),

    setEditorFontSize: (size) => {
      const clamped = Math.min(30, Math.max(10, Math.round(size)));
      applyAndEmit({ editorFontSize: clamped }, KEYS.editorFontSize, String(clamped));
    },

    setEditorTheme: (theme) =>
      applyAndEmit({ editorTheme: theme }, KEYS.editorTheme, theme),

    setTerminalFontSize: (size) => {
      const clamped = Math.min(24, Math.max(10, Math.round(size)));
      applyAndEmit(
        { terminalFontSize: clamped },
        KEYS.terminalFontSize,
        String(clamped),
      );
    },

    setTerminalHeight: (height) => {
      const clamped = Math.min(500, Math.max(150, Math.round(height)));
      applyAndEmit(
        { terminalHeight: clamped },
        KEYS.terminalHeight,
        String(clamped),
      );
    },

    syncProfile: (name, avatar) =>
      set({
        profileName: name,
        profileAvatar: avatar || name || '🐼',
      }),
  };
});
