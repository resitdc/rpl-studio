import { invokeCommand } from '@/core/ipc';
import type {
  AlterColumnSpec,
  ColumnInfo,
  CreateColumnSpec,
  DbConnectionConfig,
  QueryHistoryItem,
  QueryResult,
} from '../types/database.types';

export function loadConnectionsIpc(
  projectPath: string,
): Promise<DbConnectionConfig[]> {
  return invokeCommand<DbConnectionConfig[], { projectPath: string }>(
    'db_load_connections',
    { projectPath },
  );
}

export function saveConnectionsIpc(
  projectPath: string,
  connections: DbConnectionConfig[],
): Promise<void> {
  return invokeCommand<
    void,
    { projectPath: string; connections: DbConnectionConfig[] }
  >('db_save_connections', { projectPath, connections });
}

export function loadQueryHistoryIpc(
  projectPath: string,
): Promise<QueryHistoryItem[]> {
  return invokeCommand<QueryHistoryItem[], { projectPath: string }>(
    'db_load_query_history',
    { projectPath },
  );
}

export function saveQueryHistoryIpc(
  projectPath: string,
  history: QueryHistoryItem[],
): Promise<void> {
  return invokeCommand<
    void,
    { projectPath: string; history: QueryHistoryItem[] }
  >('db_save_query_history', { projectPath, history });
}

export function testConnectionIpc(
  connection: DbConnectionConfig,
): Promise<string> {
  return invokeCommand<string, { connection: DbConnectionConfig }>(
    'db_test_connection',
    { connection },
  );
}

export function listDatabasesIpc(
  connection: DbConnectionConfig,
): Promise<string[]> {
  return invokeCommand<string[], { connection: DbConnectionConfig }>(
    'db_list_databases',
    { connection },
  );
}

export function createDatabaseIpc(
  connection: DbConnectionConfig,
  database: string,
): Promise<string> {
  return invokeCommand<
    string,
    { connection: DbConnectionConfig; database: string }
  >('db_create_database', { connection, database });
}

export function dropDatabaseIpc(
  connection: DbConnectionConfig,
  database: string,
): Promise<void> {
  return invokeCommand<
    void,
    { connection: DbConnectionConfig; database: string }
  >('db_drop_database', { connection, database });
}

export function listSchemasIpc(
  connection: DbConnectionConfig,
  database: string,
): Promise<string[]> {
  return invokeCommand<
    string[],
    { connection: DbConnectionConfig; database: string }
  >('db_list_schemas', { connection, database });
}

export function listTablesIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
): Promise<string[]> {
  return invokeCommand<
    string[],
    { connection: DbConnectionConfig; database: string; schema: string | null }
  >('db_list_tables', { connection, database, schema });
}

export function getTableStructureIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
): Promise<ColumnInfo[]> {
  return invokeCommand<
    ColumnInfo[],
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
    }
  >('db_get_table_structure', { connection, database, schema, table });
}

export function getTableDataIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
  limit: number,
  offset: number,
): Promise<QueryResult> {
  return invokeCommand<
    QueryResult,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
      limit: number;
      offset: number;
    }
  >('db_get_table_data', { connection, database, schema, table, limit, offset });
}

export function insertRowIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
  values: Record<string, unknown>,
): Promise<number> {
  return invokeCommand<
    number,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
      values: Record<string, unknown>;
    }
  >('db_insert_row', { connection, database, schema, table, values });
}

export function updateRowIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
  whereMatch: Record<string, unknown>,
  values: Record<string, unknown>,
): Promise<number> {
  return invokeCommand<
    number,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
      whereMatch: Record<string, unknown>;
      values: Record<string, unknown>;
    }
  >('db_update_row', {
    connection,
    database,
    schema,
    table,
    whereMatch,
    values,
  });
}

export function deleteRowIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
  whereMatch: Record<string, unknown>,
): Promise<number> {
  return invokeCommand<
    number,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
      whereMatch: Record<string, unknown>;
    }
  >('db_delete_row', { connection, database, schema, table, whereMatch });
}

export function createTableIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
  columns: CreateColumnSpec[],
): Promise<string> {
  return invokeCommand<
    string,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
      columns: CreateColumnSpec[];
    }
  >('db_create_table', { connection, database, schema, table, columns });
}

export function alterTableIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  oldTable: string,
  newTable: string,
  columns: AlterColumnSpec[],
): Promise<string> {
  return invokeCommand<
    string,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      oldTable: string;
      newTable: string;
      columns: AlterColumnSpec[];
    }
  >('db_alter_table', {
    connection,
    database,
    schema,
    oldTable,
    newTable,
    columns,
  });
}

export function dropTableIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  table: string,
): Promise<void> {
  return invokeCommand<
    void,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      table: string;
    }
  >('db_drop_table', { connection, database, schema, table });
}

export interface EmbeddedMysqlPreset {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number;
  username: string;
  password: string;
  databases: string[];
}

export async function getEmbeddedMysqlPresetIpc(): Promise<EmbeddedMysqlPreset | null> {
  try {
    return await invokeCommand<EmbeddedMysqlPreset>('mysql_get_status');
  } catch {
    return null;
  }
}

export function executeQueryIpc(
  connection: DbConnectionConfig,
  database: string,
  schema: string | null,
  sql: string,
  maxRows: number,
): Promise<QueryResult> {
  return invokeCommand<
    QueryResult,
    {
      connection: DbConnectionConfig;
      database: string;
      schema: string | null;
      sql: string;
      maxRows: number;
    }
  >('db_execute_query', { connection, database, schema, sql, maxRows });
}
