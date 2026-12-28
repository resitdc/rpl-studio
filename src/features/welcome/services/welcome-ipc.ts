import { invokeCommand, type AppInfo } from '@/core/ipc';
import type { ExportZipResponse } from '../types/welcome.types';

export function fetchAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>('app_get_info');
}

export function exportProjectZip(projectPath: string): Promise<ExportZipResponse> {
  return invokeCommand<ExportZipResponse, { request: { projectPath: string } }>(
    'project_export_zip',
    { request: { projectPath } },
  );
}
