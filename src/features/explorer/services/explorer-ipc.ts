import { open } from '@tauri-apps/plugin-dialog';
import { invokeCommand, isTauriRuntime, TauriIpcError } from '@/core/ipc';
import type { FsEntry, ImportFilesResponse } from '../types/explorer.types';

interface AndroidPickerBridge {
  pickExternalFolder: () => void;
}

interface AndroidFolderPickedDetail {
  path?: string;
  imported?: boolean;
  cancelled?: boolean;
  error?: string;
}

function getAndroidPickerBridge(): AndroidPickerBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    __RPL_ANDROID_PICKER__?: AndroidPickerBridge;
  };
  return w.__RPL_ANDROID_PICKER__ ?? null;
}

export function isAndroidPlatform(): boolean {
  if (getAndroidPickerBridge()) return true;
  return (
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent)
  );
}

export function hasAndroidExternalFolderBridge(): boolean {
  return getAndroidPickerBridge() !== null;
}

export async function getDefaultProjectsDirIpc(): Promise<string> {
  const res = await invokeCommand<{ path: string }>('project_get_default_dir');
  return res.path;
}

export function pickAndroidExternalFolder(): Promise<{
  path: string;
  imported: boolean;
} | null> {
  const bridge = getAndroidPickerBridge();
  if (!bridge) {
    return Promise.reject(
      new Error('Pemilih folder Android tidak tersedia di perangkat ini.'),
    );
  }
  return new Promise((resolve, reject) => {
    const onPicked = (event: Event) => {
      window.removeEventListener('rpl-android-folder-picked', onPicked);
      const detail = (event as CustomEvent<AndroidFolderPickedDetail>).detail;
      if (!detail || detail.cancelled) {
        resolve(null);
        return;
      }
      if (detail.error) {
        reject(new Error(detail.error));
        return;
      }
      if (detail.path) {
        resolve({ path: detail.path, imported: Boolean(detail.imported) });
        return;
      }
      resolve(null);
    };
    window.addEventListener('rpl-android-folder-picked', onPicked);
    try {
      bridge.pickExternalFolder();
    } catch (err) {
      window.removeEventListener('rpl-android-folder-picked', onPicked);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new TauriIpcError(
      'NOT_IN_TAURI',
      'Pemilih folder membutuhkan runtime Tauri (jalankan dengan pnpm tauri:dev).',
    );
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Pilih Folder Proyek',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickFilesToImport(): Promise<string[]> {
  if (!isTauriRuntime()) {
    throw new TauriIpcError(
      'NOT_IN_TAURI',
      'Impor file membutuhkan runtime Tauri (jalankan dengan pnpm tauri:dev).',
    );
  }
  const selected = await open({
    directory: false,
    multiple: true,
    title: 'Impor File',
  });
  if (Array.isArray(selected)) {
    return selected.filter((item): item is string => typeof item === 'string');
  }
  return typeof selected === 'string' ? [selected] : [];
}

export function readDirectory(path: string, includeHidden = false): Promise<FsEntry[]> {
  return invokeCommand<FsEntry[], { request: { path: string; includeHidden: boolean } }>(
    'fs_read_dir',
    { request: { path, includeHidden } },
  );
}

export function createFile(parentPath: string, name: string): Promise<FsEntry> {
  return invokeCommand<FsEntry, { request: { parentPath: string; name: string } }>(
    'fs_create_file',
    { request: { parentPath, name } },
  );
}

export function createDirectory(parentPath: string, name: string): Promise<FsEntry> {
  return invokeCommand<FsEntry, { request: { parentPath: string; name: string } }>(
    'fs_create_dir',
    { request: { parentPath, name } },
  );
}

export function renameEntry(oldPath: string, newName: string): Promise<FsEntry> {
  return invokeCommand<FsEntry, { request: { oldPath: string; newName: string } }>(
    'fs_rename_entry',
    { request: { oldPath, newName } },
  );
}

export function deleteEntry(path: string): Promise<void> {
  return invokeCommand<void, { request: { path: string } }>('fs_delete_entry', {
    request: { path },
  });
}

export function copyEntryIpc(
  sourcePath: string,
  targetDir: string,
): Promise<FsEntry> {
  return invokeCommand<
    FsEntry,
    { request: { sourcePath: string; targetDir: string } }
  >('fs_copy_entry', {
    request: { sourcePath, targetDir },
  });
}

export function moveEntryIpc(
  sourcePath: string,
  targetDir: string,
): Promise<FsEntry> {
  return invokeCommand<
    FsEntry,
    { request: { sourcePath: string; targetDir: string } }
  >('fs_move_entry', {
    request: { sourcePath, targetDir },
  });
}

export function importFiles(
  targetDir: string,
  sourcePaths: string[],
): Promise<ImportFilesResponse> {
  return invokeCommand<
    ImportFilesResponse,
    { request: { targetDir: string; sourcePaths: string[] } }
  >('fs_import_files', {
    request: { targetDir, sourcePaths },
  });
}

export function startWatchingDir(path: string): Promise<void> {
  return invokeCommand<void, { request: { path: string } }>('fs_watch_dir', {
    request: { path },
  });
}

export function stopWatchingDir(): Promise<void> {
  return invokeCommand<void>('fs_unwatch_dir');
}
