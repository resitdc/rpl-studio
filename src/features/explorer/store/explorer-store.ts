import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { isTauriRuntime, TauriIpcError } from '@/core/ipc';
import {
  copyEntryIpc,
  createDirectory,
  createFile,
  deleteEntry,
  importFiles,
  isAndroidPlatform,
  moveEntryIpc,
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
let isSelfEmittingWorkspaceOpened = false;
let rootLoadSequence = 0;
let pendingFolderPickerResolver: ((path: string | null) => void) | null = null;

function isLowEndModeEnabled(): boolean {
  try {
    return localStorage.getItem(LOW_END_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

function normalizePath(fullPath: string): string {
  const trimmed = fullPath.replace(/[\\/]+$/, '');
  if (!trimmed && fullPath.startsWith('/')) return '/';
  return trimmed;
}

export function extractBaseName(fullPath: string): string {
  const normalized = normalizePath(fullPath);
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized;
}

export function getParentPath(fullPath: string): string | null {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const lastSep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
  if (lastSep < 0) return null;
  if (lastSep === 0) return '/';
  const parent = normalized.slice(0, lastSep);
  // Preserve Windows drive root separator (e.g. C:\file.txt -> C:\ instead of C:)
  if (/^[a-zA-Z]:$/.test(parent)) {
    return `${parent}\\`;
  }
  return parent;
}

export function isSameOrDescendantPath(ancestor: string, candidate: string): boolean {
  const a = normalizePath(ancestor);
  const c = normalizePath(candidate);
  if (!a || !c) return false;
  return c === a || c.startsWith(`${a}/`) || c.startsWith(`${a}\\`);
}

export function canDropEntryIntoDir(
  source: FsEntry,
  targetDir: string | null | undefined,
): boolean {
  if (!targetDir) return false;
  const cleanTarget = normalizePath(targetDir);
  if (!cleanTarget) return false;
  const currentParent = getParentPath(source.path);
  if (currentParent && normalizePath(currentParent) === cleanTarget) {
    return false;
  }
  if (source.isDir && isSameOrDescendantPath(source.path, cleanTarget)) {
    return false;
  }
  return true;
}

function toRelativePath(fullPath: string, rootPath: string | null): string {
  if (!rootPath) return fullPath;
  const normRoot = rootPath.replace(/[\\/]+$/, '');
  if (fullPath === normRoot) return '.';
  if (
    fullPath.startsWith(`${normRoot}/`) ||
    fullPath.startsWith(`${normRoot}\\`)
  ) {
    return fullPath.slice(normRoot.length + 1);
  }
  return fullPath;
}

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 600;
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
    clipboard: null,
    renamingPath: null,
    contextMenu: null,
    isLoading: false,
    isDragOver: false,
    draggingEntry: null,
    dropTargetDir: null,
    errorMessage: null,
    toastMessage: null,
    dialog: null,
    folderPicker: null,

    openFolderPicker: (options) => {
      if (pendingFolderPickerResolver) {
        pendingFolderPickerResolver(null);
        pendingFolderPickerResolver = null;
      }
      return new Promise<string | null>((resolve) => {
        pendingFolderPickerResolver = resolve;
        set({
          folderPicker: {
            open: true,
            title: options?.title ?? 'Buka Project',
            mode: options?.mode ?? 'open-workspace',
          },
          errorMessage: null,
        });
      });
    },

    resolveFolderPicker: (path) => {
      const mode = get().folderPicker?.mode ?? 'open-workspace';
      const resolver = pendingFolderPickerResolver;
      pendingFolderPickerResolver = null;
      set({ folderPicker: null });
      resolver?.(path);
      if (path && mode === 'open-workspace') {
        void get().setRootPath(path);
      }
    },

    openFolderDialog: async () => {
      // On Android, tauri-plugin-dialog's open({ directory: true }) returns
      // FolderPickerNotImplemented, so use our in-app FolderPickerModal (with
      // native Android File Manager SAF bridge).
      if (isAndroidPlatform()) {
        await get().openFolderPicker({
          title: 'Buka Project',
          mode: 'open-workspace',
        });
        return;
      }

      try {
        const folder = await pickWorkspaceFolder();
        if (folder) {
          await get().setRootPath(folder);
        }
      } catch (err) {
        const msg = formatError(err);
        if (/not implemented|unsupported|mobile/i.test(msg)) {
          await get().openFolderPicker({
            title: 'Buka Project',
            mode: 'open-workspace',
          });
          return;
        }
        set({ errorMessage: msg });
        throw err;
      }
    },

    setRootPath: async (path) => {
      const seq = ++rootLoadSequence;
      set({
        rootPath: path,
        rootName: extractBaseName(path),
        entriesByDir: {},
        expandedPaths: {},
        selectedPath: null,
        clipboard: null,
        renamingPath: null,
        contextMenu: null,
        isLoading: true,
        errorMessage: null,
      });

      try {
        const entries = await readDirectory(path);
        if (seq !== rootLoadSequence) return;
        set({
          entriesByDir: { [path]: entries },
          isLoading: false,
        });
        try {
          localStorage.setItem(LAST_WORKSPACE_KEY, path);
        } catch {
          // Ignore storage errors in restricted environments.
        }

        isSelfEmittingWorkspaceOpened = true;
        try {
          eventBus.emit('workspace:opened', { path });
        } finally {
          isSelfEmittingWorkspaceOpened = false;
        }

        if (isTauriRuntime() && !isLowEndModeEnabled()) {
          void startWatchingDir(path).catch(() => {
            // Watcher is best-effort (e.g. unsupported FS or mobile).
          });
        }
      } catch (err) {
        if (seq !== rootLoadSequence) return;
        set({
          isLoading: false,
          errorMessage: formatError(err),
        });
      }
    },

    syncWorkspaceOpened: async (path) => {
      if (isSelfEmittingWorkspaceOpened) return;

      const state = get();
      if (state.rootPath === path && state.entriesByDir[path] !== undefined) {
        await get().refreshAll(true);
        if (isTauriRuntime() && !isLowEndModeEnabled()) {
          void startWatchingDir(path).catch(() => {
            // Ignore watcher errors on unsupported platforms.
          });
        }
        return;
      }

      const seq = ++rootLoadSequence;
      set({
        rootPath: path,
        rootName: extractBaseName(path),
        entriesByDir: {},
        expandedPaths: {},
        selectedPath: null,
        clipboard: null,
        renamingPath: null,
        contextMenu: null,
        isLoading: true,
        errorMessage: null,
      });

      try {
        const entries = await readDirectory(path);
        if (seq !== rootLoadSequence) return;
        set({
          entriesByDir: { [path]: entries },
          isLoading: false,
        });
        try {
          localStorage.setItem(LAST_WORKSPACE_KEY, path);
        } catch {
          // Ignore storage errors in restricted environments.
        }
        if (isTauriRuntime() && !isLowEndModeEnabled()) {
          void startWatchingDir(path).catch(() => {
            // Watcher is best-effort (e.g. unsupported FS or mobile).
          });
        }
      } catch (err) {
        if (seq !== rootLoadSequence) return;
        set({
          isLoading: false,
          errorMessage: formatError(err),
        });
      }
    },

    resetWorkspace: () => {
      rootLoadSequence += 1;
      set({
        rootPath: null,
        rootName: null,
        entriesByDir: {},
        expandedPaths: {},
        selectedPath: null,
        clipboard: null,
        renamingPath: null,
        contextMenu: null,
        isLoading: false,
        isDragOver: false,
        draggingEntry: null,
        dropTargetDir: null,
        errorMessage: null,
        dialog: null,
      });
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

    refreshAll: async (silent = false) => {
      const { rootPath, expandedPaths } = get();
      if (!rootPath) return;

      const dirsToRefresh = [
        rootPath,
        ...Object.keys(expandedPaths).filter((p) => expandedPaths[p]),
      ];

      if (!silent) {
        set({ isLoading: true, errorMessage: null });
      }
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

        // Guard against stale refresh after switching/closing workspaces.
        if (get().rootPath !== rootPath) return;

        const nextEntries: Record<string, FsEntry[]> = {};
        for (const item of results) {
          if (item) {
            nextEntries[item[0]] = item[1];
          }
        }

        set({ entriesByDir: nextEntries, isLoading: false });
      } catch (err) {
        if (get().rootPath !== rootPath) return;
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

    openContextMenu: (entry, x, y) => {
      set({
        selectedPath: entry.path,
        contextMenu: { entry, x, y },
      });
    },

    closeContextMenu: () => set({ contextMenu: null }),

    cutEntry: (entry) => {
      set({
        clipboard: { mode: 'cut', entry },
        contextMenu: null,
      });
      showToast(`Cut: ${entry.name}`);
    },

    copyEntry: (entry) => {
      set({
        clipboard: { mode: 'copy', entry },
        contextMenu: null,
      });
      showToast(`Copy: ${entry.name}`);
    },

    pasteIntoEntry: async (targetEntry) => {
      const { clipboard, rootPath } = get();
      set({ contextMenu: null });
      if (!clipboard || !rootPath) return;

      const targetDir = targetEntry
        ? targetEntry.isDir
          ? targetEntry.path
          : (getParentPath(targetEntry.path) ?? rootPath)
        : (get().getTargetParentPath() ?? rootPath);

      try {
        if (clipboard.mode === 'copy') {
          const copied = await copyEntryIpc(clipboard.entry.path, targetDir);
          set((state) => ({
            expandedPaths: { ...state.expandedPaths, [targetDir]: true },
            selectedPath: copied.path,
            errorMessage: null,
          }));
          await get().refreshAll();
          showToast(`Disalin: ${copied.name}`);
        } else {
          const oldPath = clipboard.entry.path;
          const moved = await moveEntryIpc(oldPath, targetDir);
          set((state) => ({
            expandedPaths: { ...state.expandedPaths, [targetDir]: true },
            selectedPath: moved.path,
            clipboard: null,
            errorMessage: null,
          }));
          if (moved.path !== oldPath) {
            eventBus.emit('file:renamed', {
              oldPath,
              newPath: moved.path,
              newName: moved.name,
            });
          }
          await get().refreshAll();
          showToast(`Dipindahkan: ${moved.name}`);
        }
      } catch (err) {
        set({ errorMessage: formatError(err) });
      }
    },

    copyPath: async (entry, relative) => {
      const text = relative
        ? toRelativePath(entry.path, get().rootPath)
        : entry.path;
      set({ contextMenu: null });
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
        showToast(relative ? 'Relative path disalin' : 'Path disalin');
      } catch {
        set({ errorMessage: 'Gagal menyalin path ke clipboard.' });
      }
    },

    startRename: (entry) => {
      set({ contextMenu: null, selectedPath: entry.path, errorMessage: null });
      if (isMobileViewport()) {
        set({ dialog: { kind: 'rename', entry }, renamingPath: null });
      } else {
        set({ renamingPath: entry.path, dialog: null });
      }
    },

    cancelInlineRename: () => set({ renamingPath: null }),

    addToAntigravityChat: (entry) => {
      set({ contextMenu: null });
      eventBus.emit('antigravity:attachFile', {
        path: entry.path,
        name: entry.name,
      });
      eventBus.emit('rightPanel:setOpen', {
        open: true,
        id: 'antigravity.panel',
      });
      showToast(`Ditambahkan ke Antigravity: ${entry.name}`);
    },

    startInternalDrag: (entry) =>
      set({
        draggingEntry: entry,
        dropTargetDir: null,
        contextMenu: null,
      }),

    setDropTargetDir: (dirPath) => {
      if (get().dropTargetDir !== dirPath) {
        set({ dropTargetDir: dirPath });
      }
    },

    endInternalDrag: () =>
      set({
        draggingEntry: null,
        dropTargetDir: null,
      }),

    moveEntryByDrag: async (sourcePath, targetDir) => {
      const cleanSrc = normalizePath(sourcePath);
      const cleanTarget = normalizePath(targetDir);
      const currentParent = getParentPath(cleanSrc);
      if (
        !cleanSrc ||
        !cleanTarget ||
        (currentParent && normalizePath(currentParent) === cleanTarget) ||
        isSameOrDescendantPath(cleanSrc, cleanTarget)
      ) {
        set({ draggingEntry: null, dropTargetDir: null });
        return false;
      }

      try {
        const moved = await moveEntryIpc(sourcePath, targetDir);
        const cleanMoved = normalizePath(moved.path);
        set((state) => {
          const nextExpanded: Record<string, boolean> = {};
          for (const [dir, isExp] of Object.entries(state.expandedPaths)) {
            if (!isExp) continue;
            if (isSameOrDescendantPath(cleanSrc, dir)) {
              const remapped =
                normalizePath(dir) === cleanSrc
                  ? cleanMoved
                  : `${cleanMoved}${dir.slice(cleanSrc.length)}`;
              nextExpanded[remapped] = true;
            } else {
              nextExpanded[dir] = true;
            }
          }
          nextExpanded[targetDir] = true;
          return {
            expandedPaths: nextExpanded,
            selectedPath: moved.path,
            draggingEntry: null,
            dropTargetDir: null,
            errorMessage: null,
          };
        });

        if (moved.path !== sourcePath) {
          eventBus.emit('file:renamed', {
            oldPath: sourcePath,
            newPath: moved.path,
            newName: moved.name,
          });
        }
        await get().refreshAll(true);
        const destLabel =
          cleanTarget === normalizePath(get().rootPath ?? '')
            ? (get().rootName ?? extractBaseName(cleanTarget))
            : extractBaseName(cleanTarget);
        showToast(`Dipindahkan ke ${destLabel}: ${moved.name}`);
        return true;
      } catch (err) {
        set({
          draggingEntry: null,
          dropTargetDir: null,
          errorMessage: formatError(err),
        });
        return false;
      }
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

    startWatching: async () => {
      const { rootPath } = get();
      if (!rootPath || !isTauriRuntime() || isLowEndModeEnabled()) return;
      try {
        await startWatchingDir(rootPath);
      } catch {
        // Ignore start errors on unsupported platforms.
      }
    },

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
      const trimmed = newName.trim();
      const currentName = extractBaseName(oldPath);
      if (!trimmed || trimmed === currentName) {
        set({ renamingPath: null, dialog: null, errorMessage: null });
        return true;
      }
      try {
        const renamed = await renameEntry(oldPath, trimmed);
        set({
          selectedPath: renamed.path,
          renamingPath: null,
          dialog: null,
          errorMessage: null,
        });
        eventBus.emit('file:renamed', {
          oldPath,
          newPath: renamed.path,
          newName: renamed.name,
        });
        await get().refreshAll();
        return true;
      } catch (err) {
        set({ renamingPath: null, errorMessage: formatError(err) });
        return false;
      }
    },

    submitDelete: async (path) => {
      try {
        await deleteEntry(path);
        const cleanDeleted = path.replace(/[\\/]+$/, '');
        const isDeletedOrInside = (candidate: string | null | undefined): boolean =>
          Boolean(
            candidate &&
              (candidate === cleanDeleted ||
                candidate.startsWith(`${cleanDeleted}/`) ||
                candidate.startsWith(`${cleanDeleted}\\`)),
          );
        set((state) => ({
          selectedPath: isDeletedOrInside(state.selectedPath)
            ? null
            : state.selectedPath,
          clipboard: isDeletedOrInside(state.clipboard?.entry.path)
            ? null
            : state.clipboard,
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
