export type DbEngine = 'sqlite' | 'mysql' | 'postgres';

export interface DbConnectionConfig {
  id: string;
  name: string;
  engine: DbEngine;
  filePath?: string;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: string;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  notNull: boolean;
  defaultValue: string | null;
  primaryKey: boolean;
  autoIncrement: boolean;
  unique: boolean;
}

export interface CreateColumnSpec {
  name: string;
  dataType: string;
  primaryKey: boolean;
  notNull: boolean;
  autoIncrement: boolean;
  unique: boolean;
  defaultValue?: string;
}

export interface AlterColumnSpec extends CreateColumnSpec {
  originalName?: string | null;
}

export interface QueryResult {
  columns: string[];
  rows: Array<Array<unknown>>;
  affectedRows: number;
  durationMs: number;
  totalCount: number | null;
  hasMore: boolean;
  isResultSet: boolean;
}

export interface QueryHistoryItem {
  id: string;
  connectionId: string;
  connectionName: string;
  database: string;
  sql: string;
  durationMs: number;
  rowCount: number;
  error: string | null;
  timestamp: number;
}

export type DbTabKind =
  | 'table-data'
  | 'table-structure'
  | 'sql-editor'
  | 'database-info'
  | 'query-history';

export interface DbTab {
  id: string;
  kind: DbTabKind;
  title: string;
  connectionId: string;
  database: string;
  schema?: string;
  table?: string;
  // Table data state
  subTab?: 'data' | 'structure';
  page?: number;
  selectedRowIndex?: number | null;
  dataResult?: QueryResult | null;
  structure?: ColumnInfo[];
  // SQL editor state
  sqlText?: string;
  lastExecutedSql?: string | null;
  queryResult?: QueryResult | null;
  // Shared status
  isLoading?: boolean;
  error?: string | null;
}

export interface CreateTableModalState {
  connectionId: string;
  database: string;
  schema?: string;
}

export interface EditTableModalState {
  connectionId: string;
  database: string;
  schema?: string;
  table: string;
  columns: ColumnInfo[];
}

export interface RowModalState {
  mode: 'insert' | 'edit';
  tabId: string;
  connectionId: string;
  database: string;
  schema?: string;
  table: string;
  columns: ColumnInfo[];
  initialValues: Record<string, string>;
  originalRow: Record<string, unknown> | null;
}

export interface DatabaseState {
  projectPath: string;
  isLowEndMode: boolean;
  isSidebarOpen: boolean;

  connections: DbConnectionConfig[];
  expandedNodes: Record<string, boolean>;
  databasesByConn: Record<string, string[]>;
  schemasByConnDb: Record<string, string[]>;
  tablesByKey: Record<string, string[]>;
  columnsByTableKey: Record<string, ColumnInfo[]>;
  loadingNodes: Record<string, boolean>;

  tabs: DbTab[];
  activeTabId: string | null;
  queryHistory: QueryHistoryItem[];

  connectionModal: { open: boolean; editing: DbConnectionConfig | null };
  createDatabaseModal: { connectionId: string } | null;
  dropDatabaseTarget: { connectionId: string; database: string } | null;
  createTableModal: CreateTableModalState | null;
  editTableModal: EditTableModalState | null;
  rowModal: RowModalState | null;
  dropTableTarget: {
    connectionId: string;
    database: string;
    schema?: string;
    table: string;
  } | null;
  deleteRowTabId: string | null;
  cellPreview: { column: string; value: string } | null;

  errorMessage: string | null;
  toastMessage: string | null;

  setProjectPath: (path: string) => Promise<void>;
  setLowEndMode: (lowEnd: boolean) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  clearError: () => void;

  openConnectionModal: (editing?: DbConnectionConfig | null) => void;
  closeConnectionModal: () => void;
  saveConnection: (cfg: DbConnectionConfig) => Promise<void>;
  deleteConnection: (connectionId: string) => Promise<void>;
  testConnection: (cfg: DbConnectionConfig) => Promise<string>;
  registerAndOpenSqliteFile: (filePath: string) => Promise<void>;

  toggleConnectionNode: (connectionId: string) => Promise<void>;
  toggleDatabaseNode: (connectionId: string, database: string) => Promise<void>;
  toggleSchemaNode: (
    connectionId: string,
    database: string,
    schema: string,
  ) => Promise<void>;
  refreshConnection: (connectionId: string) => Promise<void>;

  openTableDataTab: (
    connectionId: string,
    database: string,
    table: string,
    schema?: string,
    initialSubTab?: 'data' | 'structure',
  ) => Promise<void>;
  openTableStructureTab: (
    connectionId: string,
    database: string,
    table: string,
    schema?: string,
  ) => Promise<void>;
  openSqlEditorTab: (
    connectionId: string,
    database: string,
    schema?: string,
    initialSql?: string,
  ) => void;
  openDatabaseInfoTab: (
    connectionId: string,
    database: string,
    schema?: string,
  ) => Promise<void>;
  openQueryHistoryTab: (connectionId?: string) => void;

  setActiveTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  setTableSubTab: (tabId: string, subTab: 'data' | 'structure') => void;
  setSelectedRowIndex: (tabId: string, index: number | null) => void;
  loadTableTabPage: (tabId: string, page: number) => Promise<void>;
  updateSqlText: (tabId: string, sql: string) => void;
  runSqlEditorTab: (tabId: string) => Promise<void>;

  openCreateDatabaseModal: (connectionId: string) => void;
  closeCreateDatabaseModal: () => void;
  submitCreateDatabase: (databaseName: string) => Promise<boolean>;
  requestDropDatabase: (target: {
    connectionId: string;
    database: string;
  }) => void;
  cancelDropDatabase: () => void;
  confirmDropDatabase: () => Promise<void>;

  openCreateTableModal: (target: CreateTableModalState) => void;
  closeCreateTableModal: () => void;
  submitCreateTable: (
    tableName: string,
    columns: CreateColumnSpec[],
  ) => Promise<boolean>;

  openEditTableModal: (
    connectionId: string,
    database: string,
    table: string,
    schema?: string,
  ) => Promise<void>;
  closeEditTableModal: () => void;
  submitEditTable: (
    newTableName: string,
    columns: AlterColumnSpec[],
  ) => Promise<boolean>;

  requestDropTable: (target: {
    connectionId: string;
    database: string;
    schema?: string;
    table: string;
  }) => void;
  cancelDropTable: () => void;
  confirmDropTable: () => Promise<void>;

  openInsertRowModal: (tabId: string) => void;
  openEditRowModal: (tabId: string) => void;
  closeRowModal: () => void;
  submitRowModal: (values: Record<string, string>) => Promise<boolean>;
  requestDeleteSelectedRow: (tabId: string) => void;
  cancelDeleteSelectedRow: () => void;
  confirmDeleteSelectedRow: () => Promise<void>;
  deleteSelectedRow: (tabId: string) => Promise<void>;
  openCellPreview: (column: string, value: string) => void;
  closeCellPreview: () => void;

  clearQueryHistory: () => Promise<void>;
}
