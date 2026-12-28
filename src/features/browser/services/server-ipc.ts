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

export interface EmbeddedBrowserSyncPayload {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  viewportHeight?: number;
  forceNavigate?: boolean;
}

export function syncEmbeddedBrowser(
  request: EmbeddedBrowserSyncPayload,
): Promise<void> {
  return invokeCommand<void, { request: EmbeddedBrowserSyncPayload }>(
    'browser_embedded_sync',
    { request },
  );
}

export function hideEmbeddedBrowser(): Promise<void> {
  return invokeCommand<void>('browser_embedded_hide');
}

export function runEmbeddedBrowserAction(
  action: 'back' | 'forward' | 'reload' | 'eval',
  script?: string,
): Promise<void> {
  return invokeCommand<void, { action: string; script?: string }>(
    'browser_embedded_action',
    { action, script },
  );
}
