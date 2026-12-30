import { invokeCommand, isTauriRuntime, type AppInfo } from '@/core/ipc';
import type { ExportZipResponse, RecentProject } from '../types/welcome.types';

interface AndroidStorageBridge {
  hasAllFilesAccess?: () => boolean;
  requestAllFilesAccess?: () => void;
}

function getAndroidStorageBridge(): AndroidStorageBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    __RPL_ANDROID_PICKER__?: AndroidStorageBridge;
  };
  return w.__RPL_ANDROID_PICKER__ ?? null;
}

export function needsAndroidPersistentStoragePermission(): boolean {
  const bridge = getAndroidStorageBridge();
  if (!bridge || typeof bridge.hasAllFilesAccess !== 'function') return false;
  try {
    return !bridge.hasAllFilesAccess();
  } catch {
    return false;
  }
}

export function requestAndroidPersistentStoragePermission(): void {
  getAndroidStorageBridge()?.requestAllFilesAccess?.();
}

export function fetchAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>('app_get_info');
}

export function exportProjectZip(projectPath: string): Promise<ExportZipResponse> {
  return invokeCommand<ExportZipResponse, { request: { projectPath: string } }>(
    'project_export_zip',
    { request: { projectPath } },
  );
}

export async function loadPersistedRecentProjectsIpc(): Promise<
  RecentProject[] | null
> {
  if (!isTauriRuntime()) return null;
  return invokeCommand<RecentProject[]>('project_load_recent_projects');
}

export async function savePersistedRecentProjectsIpc(
  items: RecentProject[],
  dismissedPath?: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeCommand<
    void,
    { request: { items: RecentProject[]; dismissedPath?: string } }
  >('project_save_recent_projects', {
    request: { items, ...(dismissedPath ? { dismissedPath } : {}) },
  });
}
