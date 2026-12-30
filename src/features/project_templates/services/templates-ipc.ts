import { open } from '@tauri-apps/plugin-dialog';
import { commandRegistry } from '@/core/commands';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import type {
  CreateProjectRequest,
  CreateProjectResponse,
} from '../types/templates.types';

interface DefaultProjectsDirResponse {
  path: string;
}

interface InstalledRuntimesResponse {
  runtimes: string[];
}

export async function getDefaultProjectsDir(): Promise<string> {
  const res = await invokeCommand<DefaultProjectsDirResponse>(
    'project_get_default_dir',
  );
  return res.path;
}

export async function detectInstalledRuntimes(): Promise<string[]> {
  const res = await invokeCommand<InstalledRuntimesResponse>(
    'project_detect_installed_runtimes',
  );
  return res.runtimes;
}

export function createProjectFromTemplate(
  request: CreateProjectRequest,
): Promise<CreateProjectResponse> {
  return invokeCommand<CreateProjectResponse, { request: CreateProjectRequest }>(
    'project_create_from_template',
    { request },
  );
}

export async function pickParentFolder(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const isAndroid =
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
  if (isAndroid) {
    return commandRegistry.execute<string | null>(
      'explorer.pickFolder',
      'Pilih Folder Penyimpanan Project',
    );
  }
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Pilih Folder Penyimpanan Project',
    });
    return typeof selected === 'string' ? selected : null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/not implemented|unsupported|mobile/i.test(msg)) {
      return commandRegistry.execute<string | null>(
        'explorer.pickFolder',
        'Pilih Folder Penyimpanan Project',
      );
    }
    throw err;
  }
}
