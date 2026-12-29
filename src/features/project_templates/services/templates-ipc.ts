import { open } from '@tauri-apps/plugin-dialog';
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
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Pilih Folder Penyimpanan Project',
  });
  return typeof selected === 'string' ? selected : null;
}
