import { invokeCommand } from '@/core/ipc';
import type {
  DetectedWebProjectType,
  LocalServerStatus,
} from '../types/browser.types';

export function startStaticServer(
  rootPath: string,
  port: number,
): Promise<LocalServerStatus> {
  return invokeCommand<
    LocalServerStatus,
    { request: { rootPath: string; port: number } }
  >('server_start_static', { request: { rootPath, port } });
}

export function startPhpServer(
  rootPath: string,
  port: number,
  phpPath?: string,
): Promise<LocalServerStatus> {
  return invokeCommand<
    LocalServerStatus,
    { request: { rootPath: string; port: number; phpPath?: string } }
  >('server_start_php', { request: { rootPath, port, phpPath } });
}

export function stopLocalServerIpc(): Promise<LocalServerStatus> {
  return invokeCommand<LocalServerStatus>('server_stop');
}

export function detectWebProjectType(
  rootPath: string,
): Promise<{ projectType: DetectedWebProjectType }> {
  return invokeCommand<
    { projectType: DetectedWebProjectType },
    { request: { rootPath: string } }
  >('server_detect_project_type', { request: { rootPath } });
}

export function openNativeBrowserWindow(url: string): Promise<void> {
  return invokeCommand<void, { url: string }>('browser_open_native_window', {
    url,
  });
}
