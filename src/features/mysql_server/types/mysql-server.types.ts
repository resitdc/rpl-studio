export interface MysqlGrant {
  database: string;
  table: string;
  privileges: string[];
  withGrantOption: boolean;
}

export interface MysqlUserInfo {
  username: string;
  host: string;
  hasPassword: boolean;
  isPrimaryAdmin: boolean;
  grants: MysqlGrant[];
}

export interface MysqlCreateUserRequest {
  username: string;
  host: string;
  password: string;
  grants: MysqlGrant[];
}

export interface MysqlUpdateUserRequest {
  username: string;
  host: string;
  password?: string | null;
  grants?: MysqlGrant[] | null;
}

export interface MysqlQueryLogEntry {
  id: number;
  timestampMs: number;
  database: string | null;
  sql: string;
  durationMs: number;
  ok: boolean;
  error: string | null;
  rowsAffected: number;
}

export interface MysqlServerStatus {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  autoStart: boolean;
  allowLan: boolean;
  lanIp: string | null;
  dataDir: string;
  version: string;
  databases: string[];
  users: MysqlUserInfo[];
  activeConnections: number;
  portConflict: boolean;
  suggestedPort: number | null;
  lastError: string | null;
  logs: MysqlQueryLogEntry[];
}

export interface MysqlUpdateConfigRequest {
  username: string;
  password: string;
  port: number;
  autoStart: boolean;
  allowLan: boolean;
}
