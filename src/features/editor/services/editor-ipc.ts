import { invokeCommand } from '@/core/ipc';
import type { ReadFileResponse, WriteFileResponse } from '../types/editor.types';

export interface RakodaDiagnostic {
  line: number;
  column: number;
  endColumn: number;
  severity: 'error' | 'warning';
  message: string;
  suggestion?: string | null;
}

export interface WorkspaceFileItem {
  path: string;
  relativePath: string;
  fileName: string;
}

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

export function checkRakodaDiagnostics(code: string): Promise<RakodaDiagnostic[]> {
  return invokeCommand<RakodaDiagnostic[], { code: string }>(
    'rakoda_check_diagnostics',
    { code },
  );
}

export function listWorkspaceFiles(rootPath: string): Promise<WorkspaceFileItem[]> {
  return invokeCommand<WorkspaceFileItem[], { rootPath: string }>(
    'fs_list_workspace_files',
    { rootPath },
  );
}
