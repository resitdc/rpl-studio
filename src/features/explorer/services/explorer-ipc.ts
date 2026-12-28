import { open } from '@tauri-apps/plugin-dialog';
import { invokeCommand, isTauriRuntime, TauriIpcError } from '@/core/ipc';
import type { FsEntry } from '../types/explorer.types';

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
