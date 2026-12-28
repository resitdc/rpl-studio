import { invokeCommand, type AppInfo } from '@/core/ipc';

export function fetchAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>('app_get_info');
}
