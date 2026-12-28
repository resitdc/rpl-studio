import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { TauriIpcError } from '@/core/ipc';
import { detectLanguageFromPath } from '@/lib/monaco';
import {
  findWorkspaceEntryFile,
  readFileContent,
  writeFileContent,
} from '../services/editor-ipc';
import type { EditorState, EditorTab } from '../types/editor.types';

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 48;

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

function formatError(err: unknown): string {
  if (err instanceof TauriIpcError) {
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

function closeTabImmediately(
  tabs: EditorTab[],
  activePath: string | null,
  targetPath: string,
): { tabs: EditorTab[]; activePath: string | null } {
  const index = tabs.findIndex((t) => t.path === targetPath);
  if (index === -1) return { tabs, activePath };

  const nextTabs = tabs.filter((t) => t.path !== targetPath);
  if (activePath !== targetPath) {
    return { tabs: nextTabs, activePath };
  }
  if (nextTabs.length === 0) {
    return { tabs: [], activePath: null };
  }
  const nextIndex = Math.min(index, nextTabs.length - 1);
  return { tabs: nextTabs, activePath: nextTabs[nextIndex]?.path ?? null };
}

export const useEditorStore = create<EditorState>((set, get) => ({
  tabs: [],
  activePath: null,
  fontSize: 13,
  theme: 'VS2015',
  wordWrap: false,
  autoCloseHtmlTags: true,
  isAutoSave: false,
  isLowEndMode: false,
  pendingClosePath: null,
  toastMessage: null,
  errorMessage: null,

  openFile: async (path, lineNumber) => {
    const existing = get().tabs.find((t) => t.path === path);
    if (existing) {
      set((state) => ({
        activePath: path,
        errorMessage: null,
        tabs:
          lineNumber !== undefined
            ? state.tabs.map((t) =>
                t.path === path ? { ...t, pendingLineJump: lineNumber } : t,
              )
            : state.tabs,
      }));
      return;
    }

    try {
      const response = await readFileContent(path);
      const lang = detectLanguageFromPath(response.path);
      const newTab: EditorTab = {
        path: response.path,
        fileName: response.fileName,
        content: response.content,
        savedContent: response.content,
        isModified: false,
        language: lang.monacoLanguage,
        languageLabel: lang.displayLabel,
        cursorLine: lineNumber ?? 1,
        cursorColumn: 1,
        pendingLineJump: lineNumber ?? null,
      };

      set((state) => {
        if (state.tabs.some((t) => t.path === newTab.path)) {
          return { activePath: newTab.path, errorMessage: null };
        }
        let nextTabs = [...state.tabs];
        // Low-End Mode: cap open editor tabs at 2 by closing oldest unmodified tab (Flutter parity)
        if (state.isLowEndMode && nextTabs.length >= 2) {
          const oldestCleanIdx = nextTabs.findIndex((t) => !t.isModified);
          if (oldestCleanIdx !== -1) {
            nextTabs = nextTabs.filter((_, idx) => idx !== oldestCleanIdx);
          }
        }
        return {
          tabs: [...nextTabs, newTab],
          activePath: newTab.path,
          errorMessage: null,
        };
      });
    } catch (err) {
      set({ errorMessage: formatError(err) });
    }
  },

  openEntryFileForWorkspace: async (rootPath) => {
    set({
      tabs: [],
      activePath: null,
      pendingClosePath: null,
      errorMessage: null,
    });
    try {
      const entryPath = await findWorkspaceEntryFile(rootPath);
      if (entryPath) {
        await get().openFile(entryPath);
      }
    } catch {
      // Ignore if workspace has no readable text entry file.
    }
  },

  setActiveTab: (path) => set({ activePath: path, errorMessage: null }),

  updateContent: (path, content) => {
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === path
          ? {
              ...tab,
              content,
              isModified: content !== tab.savedContent,
            }
          : tab,
      ),
    }));

    if (get().isAutoSave) {
      if (autoSaveTimer) clearTimeout(autoSaveTimer);
      autoSaveTimer = setTimeout(() => {
        const latest = get().tabs.find((t) => t.path === path);
        if (latest?.isModified) {
          void get().saveTab(path);
        }
      }, 500);
    }
  },

  updateCursor: (path, line, column) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === path
          ? { ...tab, cursorLine: line, cursorColumn: column }
          : tab,
      ),
    })),

  clearPendingLineJump: (path) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === path ? { ...tab, pendingLineJump: null } : tab,
      ),
    })),

  saveTab: async (path) => {
    const tab = get().tabs.find((t) => t.path === path);
    if (!tab) return false;

    try {
      await writeFileContent(tab.path, tab.content);
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.path === path
            ? { ...t, savedContent: tab.content, isModified: false }
            : t,
        ),
        toastMessage: 'File berhasil disimpan',
        errorMessage: null,
      }));
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 1500);
      eventBus.emit('file:saved', { path });
      return true;
    } catch (err) {
      set({ errorMessage: `Gagal menyimpan: ${formatError(err)}` });
      return false;
    }
  },

  saveActiveTab: async () => {
    const activePath = get().activePath;
    if (!activePath) return false;
    return get().saveTab(activePath);
  },

  requestCloseTab: (path) => {
    const tab = get().tabs.find((t) => t.path === path);
    if (!tab) return;
    if (tab.isModified) {
      set({ pendingClosePath: path });
      return;
    }
    set((state) => closeTabImmediately(state.tabs, state.activePath, path));
  },

  requestCloseActiveTab: () => {
    const activePath = get().activePath;
    if (activePath) {
      get().requestCloseTab(activePath);
    }
  },

  confirmCloseWithoutSave: () => {
    const target = get().pendingClosePath;
    if (!target) return;
    set((state) => ({
      ...closeTabImmediately(state.tabs, state.activePath, target),
      pendingClosePath: null,
    }));
  },

  confirmSaveAndClose: async () => {
    const target = get().pendingClosePath;
    if (!target) return;
    const saved = await get().saveTab(target);
    if (saved) {
      set((state) => ({
        ...closeTabImmediately(state.tabs, state.activePath, target),
        pendingClosePath: null,
      }));
    }
  },

  cancelClose: () => set({ pendingClosePath: null }),

  handleFileRenamed: (oldPath, newPath, newName) => {
    const lang = detectLanguageFromPath(newPath);
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === oldPath
          ? {
              ...tab,
              path: newPath,
              fileName: newName,
              language: lang.monacoLanguage,
              languageLabel: lang.displayLabel,
            }
          : tab,
      ),
      activePath: state.activePath === oldPath ? newPath : state.activePath,
    }));
  },

  handleFileDeleted: (path) => {
    set((state) => {
      const affected = state.tabs.filter(
        (t) => t.path === path || t.path.startsWith(`${path}/`) || t.path.startsWith(`${path}\\`),
      );
      if (affected.length === 0) return state;

      const remaining = state.tabs.filter((t) => !affected.includes(t));
      const activeStillExists = remaining.some((t) => t.path === state.activePath);
      return {
        tabs: remaining,
        activePath: activeStillExists
          ? state.activePath
          : (remaining[remaining.length - 1]?.path ?? null),
      };
    });
  },

  reloadCleanTabs: async (paths) => {
    const pathSet = new Set(paths);
    const targets = get().tabs.filter((t) => pathSet.has(t.path) && !t.isModified);
    if (targets.length === 0) return;

    const reloaded = await Promise.all(
      targets.map(async (tab) => {
        try {
          const res = await readFileContent(tab.path);
          return [tab.path, res.content] as const;
        } catch {
          return null;
        }
      }),
    );

    const contentByPath = new Map<string, string>();
    for (const item of reloaded) {
      if (item) contentByPath.set(item[0], item[1]);
    }
    if (contentByPath.size === 0) return;

    set((state) => ({
      tabs: state.tabs.map((tab) => {
        const nextContent = contentByPath.get(tab.path);
        if (nextContent === undefined || tab.isModified) return tab;
        return { ...tab, content: nextContent, savedContent: nextContent };
      }),
    }));
  },

  zoomIn: () =>
    set((state) => ({
      fontSize: Math.min(MAX_FONT_SIZE, state.fontSize + 1),
    })),

  zoomOut: () =>
    set((state) => ({
      fontSize: Math.max(MIN_FONT_SIZE, state.fontSize - 1),
    })),

  applySettings: (settings) =>
    set({
      fontSize: settings.fontSize,
      theme: settings.theme,
      wordWrap: settings.wordWrap,
      autoCloseHtmlTags: settings.autoCloseHtmlTags,
      isAutoSave: settings.isAutoSave,
      isLowEndMode: settings.isLowEndMode,
    }),

  clearError: () => set({ errorMessage: null }),

  resetAll: () =>
    set({
      tabs: [],
      activePath: null,
      pendingClosePath: null,
      toastMessage: null,
      errorMessage: null,
    }),
}));
