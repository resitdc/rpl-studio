import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { TauriIpcError } from '@/core/ipc';
import { replaceInWorkspace, searchInWorkspace } from '../services/search-ipc';
import type { SearchState } from '../types/search.types';

let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let activeSearchToken = 0;

function formatError(err: unknown): string {
  if (err instanceof TauriIpcError) {
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export const useSearchStore = create<SearchState>((set, get) => ({
  rootPath: null,
  query: '',
  replacement: '',
  showReplace: false,
  results: [],
  totalMatches: 0,
  truncated: false,
  collapsedFiles: {},
  isSearching: false,
  isReplacing: false,
  toastMessage: null,
  errorMessage: null,

  setRootPath: (path) =>
    set({
      rootPath: path,
      results: [],
      totalMatches: 0,
      truncated: false,
      collapsedFiles: {},
      errorMessage: null,
    }),

  setQuery: (query) => {
    set({ query, errorMessage: null });
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);

    if (!query.trim()) {
      activeSearchToken += 1;
      set({ results: [], totalMatches: 0, truncated: false, isSearching: false });
      return;
    }

    searchDebounceTimer = setTimeout(() => {
      void get().runSearch();
    }, 180);
  },

  setReplacement: (replacement) => set({ replacement }),

  toggleShowReplace: () => set((s) => ({ showReplace: !s.showReplace })),

  toggleFileCollapsed: (filePath) =>
    set((state) => ({
      collapsedFiles: {
        ...state.collapsedFiles,
        [filePath]: !state.collapsedFiles[filePath],
      },
    })),

  runSearch: async () => {
    const { rootPath, query } = get();
    const trimmed = query.trim();
    if (!rootPath || !trimmed) {
      set({ results: [], totalMatches: 0, truncated: false, isSearching: false });
      return;
    }

    const token = ++activeSearchToken;
    set({ isSearching: true, errorMessage: null });
    try {
      const response = await searchInWorkspace(rootPath, trimmed);
      if (token !== activeSearchToken) return;
      set({
        results: response.results,
        totalMatches: response.totalMatches,
        truncated: response.truncated,
        isSearching: false,
      });
    } catch (err) {
      if (token !== activeSearchToken) return;
      set({
        isSearching: false,
        errorMessage: formatError(err),
      });
    }
  },

  runReplaceAll: async () => {
    const { rootPath, query, replacement } = get();
    const trimmed = query.trim();
    if (!rootPath || !trimmed) return;

    set({ isReplacing: true, errorMessage: null });
    try {
      const res = await replaceInWorkspace(rootPath, trimmed, replacement);
      set({
        isReplacing: false,
        toastMessage: `${res.replacedCount} kecocokan diganti di ${res.fileCount} file`,
      });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 2500);

      if (res.modifiedPaths.length > 0) {
        eventBus.emit('files:replaced', { paths: res.modifiedPaths });
      }
      await get().runSearch();
    } catch (err) {
      set({
        isReplacing: false,
        errorMessage: formatError(err),
      });
    }
  },

  openMatch: (filePath, lineNumber) => {
    eventBus.emit('file:openRequested', { path: filePath, line: lineNumber });
  },

  clearError: () => set({ errorMessage: null }),

  resetAll: () => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    activeSearchToken += 1;
    set({
      rootPath: null,
      query: '',
      replacement: '',
      showReplace: false,
      results: [],
      totalMatches: 0,
      truncated: false,
      collapsedFiles: {},
      isSearching: false,
      isReplacing: false,
      toastMessage: null,
      errorMessage: null,
    });
  },
}));
