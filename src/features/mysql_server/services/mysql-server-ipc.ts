import { listen } from '@tauri-apps/api/event';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import type {
  MysqlQueryLogEntry,
  MysqlServerStatus,
  MysqlUpdateConfigRequest,
} from '../types/mysql-server.types';

export function mysqlGetStatusIpc(): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus>('mysql_get_status');
}

export function mysqlSetEnabledIpc(enabled: boolean): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus, { enabled: boolean }>(
    'mysql_set_enabled',
    { enabled },
  );
}

export function mysqlStartIpc(): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus>('mysql_start');
}

export function mysqlStopIpc(): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus>('mysql_stop');
}

export function mysqlRestartIpc(): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus>('mysql_restart');
}

export function mysqlUpdateConfigIpc(
  request: MysqlUpdateConfigRequest,
): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus, { request: MysqlUpdateConfigRequest }>(
    'mysql_update_config',
    { request },
  );
}

export function mysqlClearLogsIpc(): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus>('mysql_clear_logs');
}

export async function listenMysqlStatusChangedIpc(
  onStatus: (status: MysqlServerStatus) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<MysqlServerStatus>('mysql:statusChanged', (ev) => {
    onStatus(ev.payload);
  });
}

export async function listenMysqlQueryLogIpc(
  onLog: (entry: MysqlQueryLogEntry) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<MysqlQueryLogEntry>('mysql:queryLog', (ev) => {
    onLog(ev.payload);
  });
}
