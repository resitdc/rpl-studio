import { invokeCommand } from '@/core/ipc';
import type {
  ExecuteCodeResponse,
  ListInstalledResponse,
  RuntimeManifestResponse,
} from '../types/runtime.types';

export function fetchRuntimeManifest(): Promise<RuntimeManifestResponse> {
  return invokeCommand<RuntimeManifestResponse>('runtime_get_manifest');
}

export function downloadRuntimePackage(request: {
  runtimeKey: string;
  version: string;
  url: string;
  sha256: string;
}): Promise<string> {
  return invokeCommand<string, { request: typeof request }>('runtime_download', {
    request,
  });
}

export function deleteRuntimePackage(request: {
  runtimeKey: string;
  version: string;
}): Promise<void> {
  return invokeCommand<void, { request: typeof request }>('runtime_delete', {
    request,
  });
}

export function listInstalledRuntimesForLanguage(
  language: string,
): Promise<ListInstalledResponse> {
  return invokeCommand<ListInstalledResponse, { request: { language: string } }>(
    'runtime_list_installed',
    { request: { language } },
  );
}

export function executeCodeWithRuntime(request: {
  filePath: string;
  content: string;
  exePath?: string | null;
}): Promise<ExecuteCodeResponse> {
  return invokeCommand<ExecuteCodeResponse, { request: typeof request }>(
    'runtime_execute_code',
    { request },
  );
}

export function setEmbeddedMysqlEnabledIpc(
  enabled: boolean,
): Promise<{ enabled: boolean; running: boolean; port: number }> {
  return invokeCommand<
    { enabled: boolean; running: boolean; port: number },
    { enabled: boolean }
  >('mysql_set_enabled', { enabled });
}
