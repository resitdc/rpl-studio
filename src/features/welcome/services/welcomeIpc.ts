import { invokeCommand } from '@core/ipc';
import type { AppInfo } from '@core/ipc';
import type { ExecuteRakodaResponse } from '../types/welcome.types';

export function fetchAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>('app_get_info');
}

export function executeRakodaCode(code: string): Promise<ExecuteRakodaResponse> {
  return invokeCommand<ExecuteRakodaResponse, { request: { code: string } }>(
    'rakoda_execute',
    { request: { code } },
  );
}
