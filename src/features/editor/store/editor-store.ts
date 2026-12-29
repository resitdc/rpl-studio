import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { TauriIpcError } from '@/core/ipc';
import { useFeatureRegistry } from '@/core/registry';
import { detectLanguageFromPath } from '@/lib/monaco';
import {
  findWorkspaceEntryFile,
  readFileContent,
  writeFileContent,
} from '../services/editor-ipc';
import {
  applyMonacoPerformanceMode,
  disposeAllDocuments,
  disposeDocument,
  getDocumentVersionId,
  getLiveDocumentContent,
  getTabCursor,
  hibernateDocument,
  markDocumentSaved,
  renameDocument,
  saveActiveViewState,
  saveTabCursor,
  setDocumentBuffer,
} from '../services/monaco-bridge';
import type { EditorState, EditorTab, ReadFileResponse } from '../types/editor.types';

const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 48;

const MAX_RESIDENT_CLEAN_TABS_NORMAL = 6;
const MAX_RESIDENT_CLEAN_TABS_LOW_END = 2;
const UNSUPPORTED_BINARY_EXTS = new Set([
  'zip',
  'tar',
  'gz',
  'exe',
  'dll',
  'so',
  'dylib',
]);

function extractExtension(filePath: string): string {
  const name = filePath.split(/[\\/]/).pop() ?? filePath;
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '';
  return name.slice(dot + 1).toLowerCase();
}

function extractFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}

function findCustomViewerForPath(filePath: string) {
  const ext = extractExtension(filePath);
  if (!ext) return null;
  const viewers = useFeatureRegistry.getState().fileViewers;
  return viewers.find((v) => v.extensions.includes(ext)) ?? null;
}
const LARGE_FILE_BYTES_FALLBACK = 512 * 1024;
const LARGE_FILE_LINES_FALLBACK = 10_000;
const LARGE_LINE_LENGTH_FALLBACK = 4_000;

let accessSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let lastSettingsFontSize: number | null = null;
const autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearAutoSaveTimer(path: string): void {
  const existing = autoSaveTimers.get(path);
  if (existing) {
    clearTimeout(existing);
    autoSaveTimers.delete(path);
  }
}

function clearAllAutoSaveTimers(): void {
  for (const timer of autoSaveTimers.values()) {
    clearTimeout(timer);
  }
  autoSaveTimers.clear();
}

function nextAccessSeq(): number {
  accessSeq += 1;
  return accessSeq;
}

function formatError(err: unknown): string {
  if (err instanceof TauriIpcError) {
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

function detectLargeFileMetadata(response: ReadFileResponse): {
  lineCount: number;
  isLargeFile: boolean;
} {
  if (
    typeof response.lineCount === 'number' &&
    typeof response.isLargeFile === 'boolean'
  ) {
    return {
      lineCount: response.lineCount,
      isLargeFile: response.isLargeFile,
    };
  }

  let lineCount = 1;
  let currentLineLen = 0;
  let maxLineLen = 0;
  const text = response.content;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch === 10) {
      if (currentLineLen > maxLineLen) maxLineLen = currentLineLen;
      lineCount += 1;
      currentLineLen = 0;
    } else if (ch !== 13) {
      currentLineLen += 1;
    }
  }
  if (currentLineLen > maxLineLen) maxLineLen = currentLineLen;

  const isLargeFile =
    response.sizeBytes >= LARGE_FILE_BYTES_FALLBACK ||
    lineCount > LARGE_FILE_LINES_FALLBACK ||
    maxLineLen > LARGE_LINE_LENGTH_FALLBACK;

  return { lineCount, isLargeFile };
}

/**
 * Enforces an LRU memory budget on loaded clean tabs WITHOUT closing user tabs.
 * Dirty (modified) tabs and the active tab are never hibernated.
 */
function hibernateExcessCleanTabs(
  tabs: EditorTab[],
  activePath: string | null,
  isLowEndMode: boolean,
): EditorTab[] {
  const maxResidentClean = isLowEndMode
    ? MAX_RESIDENT_CLEAN_TABS_LOW_END
    : MAX_RESIDENT_CLEAN_TABS_NORMAL;

  const loadedClean = tabs.filter(
    (t) => t.isLoaded && !t.isModified && !t.viewerId,
  );
  if (loadedClean.length <= maxResidentClean) return tabs;

  const candidates = loadedClean
    .filter((t) => t.path !== activePath)
    .sort((a, b) => a.lastAccessedSeq - b.lastAccessedSeq);

  const excessCount = loadedClean.length - maxResidentClean;
  const toHibernate = new Set(
    candidates.slice(0, excessCount).map((t) => t.path),
  );
  if (toHibernate.size === 0) return tabs;

  for (const path of toHibernate) {
    hibernateDocument(path);
  }

  return tabs.map((t) =>
    toHibernate.has(t.path) ? { ...t, isLoaded: false } : t,
  );
}

function closeTabImmediately(
  tabs: EditorTab[],
  activePath: string | null,
  targetPath: string,
): { tabs: EditorTab[]; activePath: string | null } {
  const index = tabs.findIndex((t) => t.path === targetPath);
  if (index === -1) return { tabs, activePath };

  clearAutoSaveTimer(targetPath);
  disposeDocument(targetPath);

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
  activeCursorLine: 1,
  activeCursorColumn: 1,
  isLoadingActiveTab: false,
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
    const prevActive = get().activePath;
    if (prevActive && prevActive !== path) {
      saveActiveViewState(prevActive);
    }

    const existing = get().tabs.find((t) => t.path === path);
    if (existing) {
      await get().setActiveTab(path);
      if (lineNumber !== undefined) {
        set((state) => ({
          activeCursorLine: lineNumber,
          activeCursorColumn: 1,
          tabs: state.tabs.map((t) =>
            t.path === path ? { ...t, pendingLineJump: lineNumber } : t,
          ),
        }));
      }
      return;
    }

    // Check registered custom file viewers (Image, PDF, Spreadsheet) first
    const customViewer = findCustomViewerForPath(path);
    if (customViewer) {
      const viewerTab: EditorTab = {
        path,
        fileName: extractFileName(path),
        isModified: false,
        isLoaded: true,
        sizeBytes: 0,
        lineCount: 0,
        isLargeFile: false,
        language: customViewer.id,
        languageLabel: customViewer.label,
        viewerId: customViewer.id,
        lastAccessedSeq: nextAccessSeq(),
        pendingLineJump: null,
        revision: 1,
      };
      set((state) => {
        if (state.tabs.some((t) => t.path === path)) {
          return { activePath: path, isLoadingActiveTab: false, errorMessage: null };
        }
        return {
          tabs: [...state.tabs, viewerTab],
          activePath: path,
          activeCursorLine: 1,
          activeCursorColumn: 1,
          isLoadingActiveTab: false,
          errorMessage: null,
        };
      });
      return;
    }

    // Ignore unsupported binary files gracefully (matching Flutter parity)
    if (UNSUPPORTED_BINARY_EXTS.has(extractExtension(path))) {
      return;
    }

    try {
      const response = await readFileContent(path);
      const lang = detectLanguageFromPath(response.path);
      const { lineCount, isLargeFile } = detectLargeFileMetadata(response);

      setDocumentBuffer(response.path, response.content);
      const initialLine = lineNumber ?? 1;
      saveTabCursor(response.path, initialLine, 1);

      const newTab: EditorTab = {
        path: response.path,
        fileName: response.fileName,
        isModified: false,
        isLoaded: true,
        sizeBytes: response.sizeBytes,
        lineCount,
        isLargeFile,
        language: lang.monacoLanguage,
        languageLabel: lang.displayLabel,
        lastAccessedSeq: nextAccessSeq(),
        pendingLineJump: lineNumber ?? null,
        revision: 1,
      };

      set((state) => {
        if (state.tabs.some((t) => t.path === newTab.path)) {
          return {
            activePath: newTab.path,
            activeCursorLine: initialLine,
            activeCursorColumn: 1,
            isLoadingActiveTab: false,
            errorMessage: null,
          };
        }
        const combined = [...state.tabs, newTab];
        const nextTabs = hibernateExcessCleanTabs(
          combined,
          newTab.path,
          state.isLowEndMode,
        );
        return {
          tabs: nextTabs,
          activePath: newTab.path,
          activeCursorLine: initialLine,
          activeCursorColumn: 1,
          isLoadingActiveTab: false,
          errorMessage: null,
        };
      });
    } catch (err) {
      set({ errorMessage: formatError(err), isLoadingActiveTab: false });
    }
  },

  openEntryFileForWorkspace: async (rootPath) => {
    disposeAllDocuments();
    set({
      tabs: [],
      activePath: null,
      activeCursorLine: 1,
      activeCursorColumn: 1,
      isLoadingActiveTab: false,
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

  setActiveTab: async (path) => {
    const state = get();
    if (state.activePath && state.activePath !== path) {
      saveActiveViewState(state.activePath);
    }

    const target = state.tabs.find((t) => t.path === path);
    if (!target) return;

    const seq = nextAccessSeq();
    const cursor = getTabCursor(path);

    if (target.isLoaded) {
      set((s) => ({
        activePath: path,
        activeCursorLine: cursor.line,
        activeCursorColumn: cursor.column,
        isLoadingActiveTab: false,
        errorMessage: null,
        tabs: hibernateExcessCleanTabs(
          s.tabs.map((t) =>
            t.path === path ? { ...t, lastAccessedSeq: seq } : t,
          ),
          path,
          s.isLowEndMode,
        ),
      }));
      return;
    }

    // Rehydrate hibernated tab seamlessly from disk
    set((s) => ({
      activePath: path,
      activeCursorLine: cursor.line,
      activeCursorColumn: cursor.column,
      isLoadingActiveTab: true,
      errorMessage: null,
      tabs: s.tabs.map((t) =>
        t.path === path ? { ...t, lastAccessedSeq: seq } : t,
      ),
    }));

    try {
      const response = await readFileContent(path);
      const { lineCount, isLargeFile } = detectLargeFileMetadata(response);
      setDocumentBuffer(path, response.content);

      set((s) => {
        const updated = s.tabs.map((t) =>
          t.path === path
            ? {
                ...t,
                isLoaded: true,
                sizeBytes: response.sizeBytes,
                lineCount,
                isLargeFile,
                lastAccessedSeq: nextAccessSeq(),
                revision: t.revision + 1,
              }
            : t,
        );
        return {
          tabs: hibernateExcessCleanTabs(updated, s.activePath, s.isLowEndMode),
          isLoadingActiveTab: s.activePath === path ? false : s.isLoadingActiveTab,
        };
      });
    } catch (err) {
      set({
        isLoadingActiveTab: false,
        errorMessage: formatError(err),
      });
    }
  },

  markTabModified: (path, isModified) => {
    const current = get().tabs.find((t) => t.path === path);
    if (!current || current.isModified === isModified) return;
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === path ? { ...tab, isModified } : tab,
      ),
    }));
  },

  scheduleAutoSave: (path) => {
    if (!get().isAutoSave) return;
    clearAutoSaveTimer(path);
    const timer = setTimeout(() => {
      autoSaveTimers.delete(path);
      const latest = get().tabs.find((t) => t.path === path);
      if (latest?.isModified) {
        void get().saveTab(path);
      }
    }, 500);
    autoSaveTimers.set(path, timer);
  },

  updateActiveCursor: (path, line, column) => {
    saveTabCursor(path, line, column);
    const state = get();
    if (state.activePath !== path) return;
    if (state.activeCursorLine === line && state.activeCursorColumn === column) {
      return;
    }
    set({ activeCursorLine: line, activeCursorColumn: column });
  },

  clearPendingLineJump: (path) =>
    set((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.path === path ? { ...tab, pendingLineJump: null } : tab,
      ),
    })),

  saveTab: async (path) => {
    const tab = get().tabs.find((t) => t.path === path);
    if (!tab || !tab.isLoaded || tab.viewerId) return false;

    clearAutoSaveTimer(path);
    const versionBeforeWrite = getDocumentVersionId(path);
    const liveContent = getLiveDocumentContent(path);
    try {
      const res = await writeFileContent(tab.path, liveContent);
      const stillDirty = markDocumentSaved(tab.path, versionBeforeWrite);
      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.path === path
            ? { ...t, isModified: stillDirty, sizeBytes: res.sizeBytes }
            : t,
        ),
        toastMessage: 'File berhasil disimpan',
        errorMessage: null,
      }));
      if (stillDirty && get().isAutoSave) {
        get().scheduleAutoSave(path);
      }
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

  saveAllDirtyTabs: async () => {
    const dirtyTabs = get().tabs.filter((t) => t.isModified && t.isLoaded && !t.viewerId);
    let allSaved = true;
    for (const tab of dirtyTabs) {
      const ok = await get().saveTab(tab.path);
      if (!ok) allSaved = false;
    }
    return allSaved;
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
    const next = closeTabImmediately(get().tabs, get().activePath, path);
    set(next);
    if (next.activePath) {
      void get().setActiveTab(next.activePath);
    }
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
    const next = closeTabImmediately(get().tabs, get().activePath, target);
    set({ ...next, pendingClosePath: null });
    if (next.activePath) {
      void get().setActiveTab(next.activePath);
    }
  },

  confirmSaveAndClose: async () => {
    const target = get().pendingClosePath;
    if (!target) return;
    const saved = await get().saveTab(target);
    if (saved) {
      const next = closeTabImmediately(get().tabs, get().activePath, target);
      set({ ...next, pendingClosePath: null });
      if (next.activePath) {
        void get().setActiveTab(next.activePath);
      }
    }
  },

  cancelClose: () => set({ pendingClosePath: null }),

  handleFileRenamed: (oldPath, newPath, newName) => {
    const cleanOld = oldPath.replace(/[\\/]+$/, '');
    const cleanNew = newPath.replace(/[\\/]+$/, '');
    const affected = get().tabs.filter(
      (t) =>
        t.path === cleanOld ||
        t.path.startsWith(`${cleanOld}/`) ||
        t.path.startsWith(`${cleanOld}\\`),
    );
    if (affected.length === 0) return;

    const reschedulePaths: string[] = [];
    for (const tab of affected) {
      const targetPath =
        tab.path === cleanOld
          ? cleanNew
          : `${cleanNew}${tab.path.slice(cleanOld.length)}`;
      clearAutoSaveTimer(tab.path);
      renameDocument(tab.path, targetPath, tab.isModified);
      if (tab.isModified && get().isAutoSave) {
        reschedulePaths.push(targetPath);
      }
    }

    set((state) => {
      const remapPath = (p: string): string => {
        if (p === cleanOld) return cleanNew;
        if (p.startsWith(`${cleanOld}/`) || p.startsWith(`${cleanOld}\\`)) {
          return `${cleanNew}${p.slice(cleanOld.length)}`;
        }
        return p;
      };
      return {
        tabs: state.tabs.map((tab) => {
          const nextPath = remapPath(tab.path);
          if (nextPath === tab.path) return tab;
          const lang = detectLanguageFromPath(nextPath);
          const nextFileName =
            tab.path === cleanOld ? newName : extractFileName(nextPath);
          return {
            ...tab,
            path: nextPath,
            fileName: nextFileName,
            language: lang.monacoLanguage,
            languageLabel: lang.displayLabel,
          };
        }),
        activePath: state.activePath ? remapPath(state.activePath) : null,
      };
    });

    for (const p of reschedulePaths) {
      get().scheduleAutoSave(p);
    }
  },

  handleFileDeleted: (path) => {
    set((state) => {
      const affected = state.tabs.filter(
        (t) =>
          t.path === path ||
          t.path.startsWith(`${path}/`) ||
          t.path.startsWith(`${path}\\`),
      );
      if (affected.length === 0) return state;

      for (const tab of affected) {
        clearAutoSaveTimer(tab.path);
        disposeDocument(tab.path);
      }

      const remaining = state.tabs.filter((t) => !affected.includes(t));
      const activeStillExists = remaining.some((t) => t.path === state.activePath);
      const nextActivePath = activeStillExists
        ? state.activePath
        : (remaining[remaining.length - 1]?.path ?? null);

      return {
        tabs: remaining,
        activePath: nextActivePath,
      };
    });
  },

  reloadCleanTabs: async (paths) => {
    const pathSet = new Set(paths);
    // Only reload loaded clean tabs; hibernated tabs naturally reload on next click!
    const targets = get().tabs.filter(
      (t) => pathSet.has(t.path) && !t.isModified && t.isLoaded,
    );
    if (targets.length === 0) return;

    const reloaded = await Promise.all(
      targets.map(async (tab) => {
        try {
          const res = await readFileContent(tab.path);
          return [tab.path, res] as const;
        } catch {
          return null;
        }
      }),
    );

    const byPath = new Map<string, ReadFileResponse>();
    for (const item of reloaded) {
      if (item) {
        byPath.set(item[0], item[1]);
        setDocumentBuffer(item[0], item[1].content);
      }
    }
    if (byPath.size === 0) return;

    set((state) => ({
      tabs: state.tabs.map((tab) => {
        const res = byPath.get(tab.path);
        if (!res || tab.isModified) return tab;
        const { lineCount, isLargeFile } = detectLargeFileMetadata(res);
        return {
          ...tab,
          sizeBytes: res.sizeBytes,
          lineCount,
          isLargeFile,
          revision: tab.revision + 1,
        };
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

  applySettings: (settings) => {
    applyMonacoPerformanceMode(settings.isLowEndMode);
    set((state) => {
      const nextFontSize =
        lastSettingsFontSize !== settings.fontSize
          ? settings.fontSize
          : state.fontSize;
      lastSettingsFontSize = settings.fontSize;
      return {
        fontSize: nextFontSize,
        theme: settings.theme,
        wordWrap: settings.wordWrap,
        autoCloseHtmlTags: settings.autoCloseHtmlTags,
        isAutoSave: settings.isAutoSave,
        isLowEndMode: settings.isLowEndMode,
        tabs: hibernateExcessCleanTabs(
          state.tabs,
          state.activePath,
          settings.isLowEndMode,
        ),
      };
    });
  },

  clearError: () => set({ errorMessage: null }),

  resetAll: () => {
    clearAllAutoSaveTimers();
    disposeAllDocuments();
    set({
      tabs: [],
      activePath: null,
      activeCursorLine: 1,
      activeCursorColumn: 1,
      isLoadingActiveTab: false,
      pendingClosePath: null,
      toastMessage: null,
      errorMessage: null,
    });
  },
}));

let lastPublishedDirtyCount = 0;
useEditorStore.subscribe((state) => {
  const dirtyCount = state.tabs.reduce((acc, t) => acc + (t.isModified ? 1 : 0), 0);
  if (dirtyCount !== lastPublishedDirtyCount) {
    lastPublishedDirtyCount = dirtyCount;
    eventBus.emit('editor:dirtyStateChanged', { dirtyCount });
  }
});
