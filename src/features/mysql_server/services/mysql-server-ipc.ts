import { listen } from '@tauri-apps/api/event';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import type {
  MysqlCreateUserRequest,
  MysqlQueryLogEntry,
  MysqlServerStatus,
  MysqlUpdateConfigRequest,
  MysqlUpdateUserRequest,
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

export function mysqlCreateUserIpc(
  request: MysqlCreateUserRequest,
): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus, { request: MysqlCreateUserRequest }>(
    'mysql_create_user',
    { request },
  );
}

export function mysqlUpdateUserIpc(
  request: MysqlUpdateUserRequest,
): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus, { request: MysqlUpdateUserRequest }>(
    'mysql_update_user',
    { request },
  );
}

export function mysqlDeleteUserIpc(
  username: string,
  host: string,
): Promise<MysqlServerStatus> {
  return invokeCommand<MysqlServerStatus, { username: string; host: string }>(
    'mysql_delete_user',
    { username, host },
  );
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
