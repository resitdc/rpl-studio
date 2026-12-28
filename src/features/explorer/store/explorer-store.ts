import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { isTauriRuntime, TauriIpcError } from '@/core/ipc';
import {
  createDirectory,
  createFile,
  deleteEntry,
  importFiles,
  pickFilesToImport,
  pickWorkspaceFolder,
  readDirectory,
  renameEntry,
  startWatchingDir,
  stopWatchingDir,
} from '../services/explorer-ipc';
import type { ExplorerState, FsEntry } from '../types/explorer.types';

const LAST_WORKSPACE_KEY = 'rpl_studio_last_workspace';
const LOW_END_MODE_KEY = 'setting_low_end_mode';

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function isLowEndModeEnabled(): boolean {
  try {
    return localStorage.getItem(LOW_END_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

function extractBaseName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized;
}

function getParentPath(fullPath: string): string | null {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSep <= 0) return null;
  return normalized.slice(0, lastSep);
}

function formatError(err: unknown): string {
  if (err instanceof TauriIpcError) {
    return err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export const useExplorerStore = create<ExplorerState>((set, get) => {
  const showToast = (message: string) => {
    set({ toastMessage: message });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2000);
  };

  return {
    rootPath: null,
    rootName: null,
    entriesByDir: {},
    expandedPaths: {},
    selectedPath: null,
    isLoading: false,
    isDragOver: false,
    errorMessage: null,
    toastMessage: null,
    dialog: null,

    openFolderDialog: async () => {
      try {
        const folder = await pickWorkspaceFolder();
        if (folder) {
          await get().setRootPath(folder);
        }
      } catch (err) {
        set({ errorMessage: formatError(err) });
      }
    },

    setRootPath: async (path) => {
      set({
        rootPath: path,
        rootName: extractBaseName(path),
        entriesByDir: {},
        expandedPaths: {},
        selectedPath: null,
        isLoading: true,
        errorMessage: null,
      });

      try {
        const entries = await readDirectory(path);
        set({
          entriesByDir: { [path]: entries },
          isLoading: false,
        });
        try {
          localStorage.setItem(LAST_WORKSPACE_KEY, path);
        } catch {
          // Ignore storage errors in restricted environments.
        }
        eventBus.emit('workspace:opened', { path });

        if (isTauriRuntime() && !isLowEndModeEnabled()) {
          void startWatchingDir(path).catch(() => {
            // Watcher is best-effort (e.g. unsupported FS or mobile).
          });
        }
      } catch (err) {
        set({
          isLoading: false,
          errorMessage: formatError(err),
        });
      }
    },

    restoreLastWorkspace: async () => {
      if (!isTauriRuntime()) return;
      try {
        const saved = localStorage.getItem(LAST_WORKSPACE_KEY);
        if (saved) {
          await get().setRootPath(saved);
        }
      } catch {
        // Ignore if previous workspace no longer exists.
      }
    },

    refreshDir: async (dirPath) => {
      try {
        const entries = await readDirectory(dirPath);
        set((state) => ({
          entriesByDir: { ...state.entriesByDir, [dirPath]: entries },
          errorMessage: null,
        }));
      } catch (err) {
        set({ errorMessage: formatError(err) });
      }
    },

    refreshAll: async () => {
      const { rootPath, expandedPaths } = get();
      if (!rootPath) return;

      const dirsToRefresh = [
        rootPath,
        ...Object.keys(expandedPaths).filter((p) => expandedPaths[p]),
      ];

      set({ isLoading: true, errorMessage: null });
      try {
        const results = await Promise.all(
          dirsToRefresh.map(async (dir) => {
            try {
              const entries = await readDirectory(dir);
              return [dir, entries] as const;
            } catch {
              return null;
            }
          }),
        );

        const nextEntries: Record<string, FsEntry[]> = {};
        for (const item of results) {
          if (item) {
            nextEntries[item[0]] = item[1];
          }
        }

        set({ entriesByDir: nextEntries, isLoading: false });
      } catch (err) {
        set({ isLoading: false, errorMessage: formatError(err) });
      }
    },

    toggleDir: async (entry) => {
      if (!entry.isDir) return;
      const isCurrentlyExpanded = Boolean(get().expandedPaths[entry.path]);
      if (isCurrentlyExpanded) {
        set((state) => ({
          expandedPaths: { ...state.expandedPaths, [entry.path]: false },
          selectedPath: entry.path,
        }));
        return;
      }

      set((state) => ({
        expandedPaths: { ...state.expandedPaths, [entry.path]: true },
        selectedPath: entry.path,
      }));
      await get().refreshDir(entry.path);
    },

    selectEntry: (entry) => {
      set({ selectedPath: entry.path });
      if (!entry.isDir) {
        const ext = (entry.extension ?? '').toLowerCase();
        if (ext === 'db' || ext === 'sqlite' || ext === 'sqlite3') {
          eventBus.emit('database:openSqliteFile', { path: entry.path });
          return;
        }
        eventBus.emit('file:openRequested', { path: entry.path });
      }
    },

    getTargetParentPath: () => {
      const { rootPath, selectedPath, entriesByDir } = get();
      if (!rootPath) return null;
      if (!selectedPath) return rootPath;

      for (const entries of Object.values(entriesByDir)) {
        const found = entries.find((e) => e.path === selectedPath);
        if (found) {
          return found.isDir ? found.path : (getParentPath(found.path) ?? rootPath);
        }
      }
      return rootPath;
    },

    importFilesViaDialog: async () => {
      const targetDir = get().getTargetParentPath();
      if (!targetDir) return;
      try {
        const paths = await pickFilesToImport();
        if (paths.length === 0) return;
        const result = await importFiles(targetDir, paths);
        if (result.count > 0) {
          await get().refreshDir(targetDir);
          showToast(`Berhasil mengimpor ${result.count} file`);
        }
      } catch (err) {
        set({ errorMessage: formatError(err) });
      }
    },

    importDroppedPaths: async (sourcePaths) => {
      const targetDir = get().getTargetParentPath() ?? get().rootPath;
      if (!targetDir || sourcePaths.length === 0) return;
      try {
        const result = await importFiles(targetDir, sourcePaths);
        if (result.count > 0) {
          await get().refreshAll();
          showToast(`Berhasil mengimpor ${result.count} file`);
        }
      } catch (err) {
        set({ errorMessage: formatError(err) });
      }
    },

    setDragOver: (active) => set({ isDragOver: active }),

    stopWatching: async () => {
      if (!isTauriRuntime()) return;
      try {
        await stopWatchingDir();
      } catch {
        // Ignore stop errors on cleanup.
      }
    },

    openDialog: (dialog) => set({ dialog, errorMessage: null }),
    closeDialog: () => set({ dialog: null }),

    submitCreateFile: async (parentPath, name) => {
      try {
        const created = await createFile(parentPath, name);
        set((state) => ({
          expandedPaths: { ...state.expandedPaths, [parentPath]: true },
          selectedPath: created.path,
          dialog: null,
          errorMessage: null,
        }));
        await get().refreshDir(parentPath);
        eventBus.emit('file:openRequested', { path: created.path });
        return true;
      } catch (err) {
        set({ errorMessage: formatError(err) });
        return false;
      }
    },

    submitCreateDir: async (parentPath, name) => {
      try {
        const created = await createDirectory(parentPath, name);
        set((state) => ({
          expandedPaths: {
            ...state.expandedPaths,
            [parentPath]: true,
            [created.path]: true,
          },
          selectedPath: created.path,
          dialog: null,
          errorMessage: null,
        }));
        await get().refreshDir(parentPath);
        return true;
      } catch (err) {
        set({ errorMessage: formatError(err) });
        return false;
      }
    },

    submitRename: async (oldPath, newName) => {
      try {
        const renamed = await renameEntry(oldPath, newName);
        set({ selectedPath: renamed.path, dialog: null, errorMessage: null });
        eventBus.emit('file:renamed', {
          oldPath,
          newPath: renamed.path,
          newName: renamed.name,
        });
        await get().refreshAll();
        return true;
      } catch (err) {
        set({ errorMessage: formatError(err) });
        return false;
      }
    },

    submitDelete: async (path) => {
      try {
        await deleteEntry(path);
        set((state) => ({
          selectedPath: state.selectedPath === path ? null : state.selectedPath,
          dialog: null,
          errorMessage: null,
        }));
        eventBus.emit('file:deleted', { path });
        await get().refreshAll();
        return true;
      } catch (err) {
        set({ errorMessage: formatError(err) });
        return false;
      }
    },

    clearError: () => set({ errorMessage: null }),
  };
});
