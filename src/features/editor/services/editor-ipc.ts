import { invokeCommand } from '@/core/ipc';
import type { ReadFileResponse, WriteFileResponse } from '../types/editor.types';

export function readFileContent(path: string): Promise<ReadFileResponse> {
  return invokeCommand<ReadFileResponse, { request: { path: string } }>('fs_read_file', {
    request: { path },
  });
}

export function writeFileContent(path: string, content: string): Promise<WriteFileResponse> {
  return invokeCommand<WriteFileResponse, { request: { path: string; content: string } }>(
    'fs_write_file',
    {
      request: { path, content },
    },
  );
}

export function findWorkspaceEntryFile(rootPath: string): Promise<string | null> {
  return invokeCommand<string | null, { request: { rootPath: string } }>(
    'fs_find_entry_file',
    {
      request: { rootPath },
    },
  );
}
