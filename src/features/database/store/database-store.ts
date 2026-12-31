import { create } from 'zustand';
import {
  alterTableIpc,
  createDatabaseIpc,
  createTableIpc,
  deleteRowIpc,
  dropDatabaseIpc,
  dropTableIpc,
  executeQueryIpc,
  getTableDataIpc,
  getTableStructureIpc,
  insertRowIpc,
  listDatabasesIpc,
  listSchemasIpc,
  listTablesIpc,
  loadConnectionsIpc,
  loadQueryHistoryIpc,
  saveConnectionsIpc,
  saveQueryHistoryIpc,
  testConnectionIpc,
  updateRowIpc,
} from '../services/database-ipc';
import type {
  ColumnInfo,
  DatabaseState,
  DbConnectionConfig,
  DbTab,
  QueryHistoryItem,
} from '../types/database.types';

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let idCounter = 0;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

export function tableKey(
  connectionId: string,
  database: string,
  schema?: string,
): string {
  return `${connectionId}::${database}::${schema ?? ''}`;
}

export function columnCacheKey(
  connectionId: string,
  database: string,
  schema: string | undefined,
  table: string,
): string {
  return `${connectionId}::${database}::${schema ?? ''}::${table}`;
}

function getPageLimit(isLowEndMode: boolean): number {
  return isLowEndMode ? 20 : 100;
}

function formatErr(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const NUMERIC_TYPE_RE =
  /\b(?:TINY|SMALL|MEDIUM|BIG)?INT(?:EGER|2|4|8)?\b|\bSERIAL\b|\bNUMERIC\b|\bREAL\b|\bFLOAT(?:4|8)?\b|\bDOUBLE\b|\bDECIMAL\b/;

function coerceInputValue(raw: string, col: ColumnInfo): unknown {
  const trimmed = raw.trim();
  if (trimmed === '' && !col.notNull) return null;
  if (trimmed === 'NULL' && !col.notNull) return null;
  const upperType = col.dataType.toUpperCase();
  if (NUMERIC_TYPE_RE.test(upperType) && trimmed !== '') {
    // Preserve >53-bit BIGINT or high-precision DECIMAL values as strings so JS floats don't truncate low bits
    if (/^-?\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isSafeInteger(num)) return num;
      return trimmed;
    }
    const num = Number(trimmed);
    if (!Number.isNaN(num) && Number.isFinite(num)) return num;
  }
  if (/\bBOOL(?:EAN)?\b/.test(upperType)) {
    if (trimmed.toLowerCase() === 'true' || trimmed === '1') return true;
    if (trimmed.toLowerCase() === 'false' || trimmed === '0') return false;
  }
  return raw;
}

function normalizePathSlashes(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

const BINARY_PLACEHOLDER_RE = /^<(?:BLOB|BYTEA) \d+ B>$/;

function buildWhereMatch(
  columns: ColumnInfo[],
  rowObj: Record<string, unknown>,
): Record<string, unknown> {
  const pks = columns.filter((c) => c.primaryKey);
  const keys = pks.length > 0 ? pks : columns;
  const whereMatch: Record<string, unknown> = {};
  for (const col of keys) {
    const val = rowObj[col.name];
    // Never match on binary display placeholders like "<BLOB 12 B>"
    if (typeof val === 'string' && BINARY_PLACEHOLDER_RE.test(val)) continue;
    whereMatch[col.name] = val ?? null;
  }
  return whereMatch;
}

export const useDatabaseStore = create<DatabaseState>((set, get) => {
  const showToast = (msg: string) => {
    set({ toastMessage: msg });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 2200);
  };

  const findConn = (connectionId: string): DbConnectionConfig | undefined =>
    get().connections.find((c) => c.id === connectionId);

  const patchTab = (tabId: string, patch: Partial<DbTab>) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)),
    }));
  };

  const appendHistory = async (item: QueryHistoryItem) => {
    const next = [item, ...get().queryHistory].slice(0, 200);
    set({ queryHistory: next });
    const projectPath = get().projectPath;
    if (projectPath) {
      try {
        await saveQueryHistoryIpc(projectPath, next);
      } catch {
        // Best-effort persistence
      }
    }
  };

  return {
    projectPath: '',
    isLowEndMode: false,
    isSidebarOpen: true,

    connections: [],
    expandedNodes: {},
    databasesByConn: {},
    schemasByConnDb: {},
    tablesByKey: {},
    columnsByTableKey: {},
    loadingNodes: {},

    tabs: [],
    activeTabId: null,
    queryHistory: [],

    connectionModal: { open: false, editing: null },
    createDatabaseModal: null,
    dropDatabaseTarget: null,
    createTableModal: null,
    editTableModal: null,
    rowModal: null,
    dropTableTarget: null,
    deleteRowTabId: null,
    cellPreview: null,

    errorMessage: null,
    toastMessage: null,

    setProjectPath: async (path) => {
      const emptyWorkspaceState = {
        connections: [] as DbConnectionConfig[],
        expandedNodes: {} as Record<string, boolean>,
        databasesByConn: {} as Record<string, string[]>,
        schemasByConnDb: {} as Record<string, string[]>,
        tablesByKey: {} as Record<string, string[]>,
        columnsByTableKey: {} as Record<string, ColumnInfo[]>,
        tabs: [] as DbTab[],
        activeTabId: null as string | null,
        queryHistory: [] as QueryHistoryItem[],
        errorMessage: null as string | null,
      };
      if (!path) {
        set({ projectPath: '', ...emptyWorkspaceState });
        return;
      }

      // Immediately clear previous workspace's connections & open tabs so nothing leaks across projects
      set({ projectPath: path, ...emptyWorkspaceState });
      try {
        const [connections, history] = await Promise.all([
          loadConnectionsIpc(path),
          loadQueryHistoryIpc(path),
        ]);
        if (get().projectPath !== path) return;
        set({ connections, queryHistory: history });
      } catch {
        // Ignore if .rpl_studio folder doesn't exist yet
      }
    },

    setLowEndMode: (isLowEndMode) => set({ isLowEndMode }),
    toggleSidebar: () => set((s) => ({ isSidebarOpen: !s.isSidebarOpen })),
    setSidebarOpen: (isSidebarOpen) => set({ isSidebarOpen }),
    clearError: () => set({ errorMessage: null }),

    openConnectionModal: (editing = null) =>
      set({ connectionModal: { open: true, editing }, errorMessage: null }),

    closeConnectionModal: () =>
      set({ connectionModal: { open: false, editing: null } }),

    saveConnection: async (cfg) => {
      const existing = get().connections;
      const exists = existing.some((c) => c.id === cfg.id);
      const next = exists
        ? existing.map((c) => (c.id === cfg.id ? cfg : c))
        : [...existing, cfg];

      set({
        connections: next,
        connectionModal: { open: false, editing: null },
        errorMessage: null,
      });

      const projectPath = get().projectPath;
      if (projectPath) {
        try {
          await saveConnectionsIpc(projectPath, next);
        } catch (err) {
          set({ errorMessage: formatErr(err) });
        }
      }
      showToast(exists ? 'Koneksi diperbarui' : 'Koneksi ditambahkan');
    },

    deleteConnection: async (connectionId) => {
      const next = get().connections.filter((c) => c.id !== connectionId);
      const nextTabs = get().tabs.filter((t) => t.connectionId !== connectionId);
      const activeStillExists = nextTabs.some((t) => t.id === get().activeTabId);

      set({
        connections: next,
        tabs: nextTabs,
        activeTabId: activeStillExists
          ? get().activeTabId
          : (nextTabs[nextTabs.length - 1]?.id ?? null),
      });

      const projectPath = get().projectPath;
      if (projectPath) {
        try {
          await saveConnectionsIpc(projectPath, next);
        } catch {
          // Best-effort
        }
      }
      showToast('Koneksi dihapus');
    },

    testConnection: async (cfg) => {
      return testConnectionIpc(cfg);
    },

    registerAndOpenSqliteFile: async (filePath) => {
      const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
      const normTarget = normalizePathSlashes(filePath);
      const existing = get().connections.find(
        (c) =>
          c.engine === 'sqlite' &&
          c.filePath != null &&
          normalizePathSlashes(c.filePath) === normTarget,
      );

      let targetConn = existing;
      if (!targetConn) {
        targetConn = {
          id: nextId('sqlite'),
          name: fileName,
          engine: 'sqlite',
          filePath,
        };
        await get().saveConnection(targetConn);
      }

      set((s) => ({
        isSidebarOpen: true,
        expandedNodes: {
          ...s.expandedNodes,
          [`conn:${targetConn.id}`]: true,
          [`db:${targetConn.id}:main`]: true,
        },
      }));

      await get().refreshConnection(targetConn.id);
      await get().openDatabaseInfoTab(targetConn.id, 'main');
    },

    toggleConnectionNode: async (connectionId) => {
      const nodeKey = `conn:${connectionId}`;
      const isOpen = Boolean(get().expandedNodes[nodeKey]);
      if (isOpen) {
        set((s) => ({
          expandedNodes: { ...s.expandedNodes, [nodeKey]: false },
        }));
        return;
      }

      set((s) => ({
        expandedNodes: { ...s.expandedNodes, [nodeKey]: true },
        loadingNodes: { ...s.loadingNodes, [nodeKey]: true },
        errorMessage: null,
      }));

      const conn = findConn(connectionId);
      if (!conn) return;

      try {
        const dbs = await listDatabasesIpc(conn);
        set((s) => ({
          databasesByConn: { ...s.databasesByConn, [connectionId]: dbs },
          loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
        }));
        // For SQLite, auto-expand `main` database immediately for smoother UX
        if (conn.engine === 'sqlite' && dbs.includes('main')) {
          await get().toggleDatabaseNode(connectionId, 'main');
        }
      } catch (err) {
        set((s) => ({
          loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
          errorMessage: formatErr(err),
        }));
      }
    },

    toggleDatabaseNode: async (connectionId, database) => {
      const nodeKey = `db:${connectionId}:${database}`;
      const isOpen = Boolean(get().expandedNodes[nodeKey]);
      if (isOpen) {
        set((s) => ({
          expandedNodes: { ...s.expandedNodes, [nodeKey]: false },
        }));
        return;
      }

      const conn = findConn(connectionId);
      if (!conn) return;

      set((s) => ({
        expandedNodes: { ...s.expandedNodes, [nodeKey]: true },
        loadingNodes: { ...s.loadingNodes, [nodeKey]: true },
        errorMessage: null,
      }));

      try {
        if (conn.engine === 'postgres') {
          const schemas = await listSchemasIpc(conn, database);
          set((s) => ({
            schemasByConnDb: {
              ...s.schemasByConnDb,
              [`${connectionId}::${database}`]: schemas,
            },
            loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
          }));
        } else {
          const tables = await listTablesIpc(conn, database, null);
          set((s) => ({
            tablesByKey: {
              ...s.tablesByKey,
              [tableKey(connectionId, database)]: tables,
            },
            loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
          }));
        }
      } catch (err) {
        set((s) => ({
          loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
          errorMessage: formatErr(err),
        }));
      }
    },

    toggleSchemaNode: async (connectionId, database, schema) => {
      const nodeKey = `schema:${connectionId}:${database}:${schema}`;
      const isOpen = Boolean(get().expandedNodes[nodeKey]);
      if (isOpen) {
        set((s) => ({
          expandedNodes: { ...s.expandedNodes, [nodeKey]: false },
        }));
        return;
      }

      const conn = findConn(connectionId);
      if (!conn) return;

      set((s) => ({
        expandedNodes: { ...s.expandedNodes, [nodeKey]: true },
        loadingNodes: { ...s.loadingNodes, [nodeKey]: true },
        errorMessage: null,
      }));

      try {
        const tables = await listTablesIpc(conn, database, schema);
        set((s) => ({
          tablesByKey: {
            ...s.tablesByKey,
            [tableKey(connectionId, database, schema)]: tables,
          },
          loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
        }));
      } catch (err) {
        set((s) => ({
          loadingNodes: { ...s.loadingNodes, [nodeKey]: false },
          errorMessage: formatErr(err),
        }));
      }
    },

    refreshConnection: async (connectionId) => {
      const conn = findConn(connectionId);
      if (!conn) return;
      try {
        const dbs = await listDatabasesIpc(conn);
        set((s) => ({
          databasesByConn: { ...s.databasesByConn, [connectionId]: dbs },
          errorMessage: null,
        }));
        if (conn.engine === 'sqlite') {
          const tables = await listTablesIpc(conn, 'main', null);
          set((s) => ({
            tablesByKey: {
              ...s.tablesByKey,
              [tableKey(connectionId, 'main')]: tables,
            },
          }));
        } else {
          // Also refresh tables for any already-expanded MySQL databases or Postgres schemas
          const expanded = get().expandedNodes;
          for (const db of dbs) {
            if (conn.engine === 'mysql' && expanded[`db:${connectionId}:${db}`]) {
              const tables = await listTablesIpc(conn, db, null);
              set((s) => ({
                tablesByKey: {
                  ...s.tablesByKey,
                  [tableKey(connectionId, db)]: tables,
                },
              }));
            } else if (conn.engine === 'postgres' && expanded[`db:${connectionId}:${db}`]) {
              const schemas = await listSchemasIpc(conn, db);
              set((s) => ({
                schemasByConnDb: {
                  ...s.schemasByConnDb,
                  [`${connectionId}::${db}`]: schemas,
                },
              }));
              for (const sc of schemas) {
                if (expanded[`schema:${connectionId}:${db}:${sc}`]) {
                  const tables = await listTablesIpc(conn, db, sc);
                  set((s) => ({
                    tablesByKey: {
                      ...s.tablesByKey,
                      [tableKey(connectionId, db, sc)]: tables,
                    },
                  }));
                }
              }
            }
          }
        }
      } catch (err) {
        set({ errorMessage: formatErr(err) });
      }
    },

    openTableDataTab: async (
      connectionId,
      database,
      table,
      schema,
      initialSubTab = 'data',
    ) => {
      const tabId = `table-data:${connectionId}:${database}:${schema ?? ''}:${table}`;
      const existing = get().tabs.find((t) => t.id === tabId);
      if (existing) {
        patchTab(tabId, { subTab: initialSubTab });
        set({ activeTabId: tabId });
        return;
      }

      const newTab: DbTab = {
        id: tabId,
        kind: 'table-data',
        title: table,
        connectionId,
        database,
        schema,
        table,
        subTab: initialSubTab,
        page: 1,
        selectedRowIndex: null,
        dataResult: null,
        structure: [],
        isLoading: true,
        error: null,
      };
      set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: tabId }));
      await get().loadTableTabPage(tabId, 1);
    },

    openTableStructureTab: async (connectionId, database, table, schema) => {
      const tabId = `table-structure:${connectionId}:${database}:${schema ?? ''}:${table}`;
      const existing = get().tabs.find((t) => t.id === tabId);
      if (existing) {
        set({ activeTabId: tabId });
        return;
      }

      const newTab: DbTab = {
        id: tabId,
        kind: 'table-structure',
        title: `Struktur: ${table}`,
        connectionId,
        database,
        schema,
        table,
        structure: [],
        isLoading: true,
        error: null,
      };
      set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: tabId }));

      const conn = findConn(connectionId);
      if (!conn) return;
      try {
        const structure = await getTableStructureIpc(
          conn,
          database,
          schema ?? null,
          table,
        );
        set((s) => ({
          columnsByTableKey: {
            ...s.columnsByTableKey,
            [columnCacheKey(connectionId, database, schema, table)]: structure,
          },
        }));
        patchTab(tabId, { structure, isLoading: false, error: null });
      } catch (err) {
        patchTab(tabId, { isLoading: false, error: formatErr(err) });
      }
    },

    openSqlEditorTab: (connectionId, database, schema, initialSql = '') => {
      const tabId = nextId('sql');
      const conn = findConn(connectionId);
      const title = `SQL (${database || conn?.name || 'Query'})`;
      const newTab: DbTab = {
        id: tabId,
        kind: 'sql-editor',
        title,
        connectionId,
        database,
        schema,
        sqlText: initialSql,
        queryResult: null,
        isLoading: false,
        error: null,
      };
      set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: tabId }));
    },

    openDatabaseInfoTab: async (connectionId, database, schema) => {
      const tabId = `db-info:${connectionId}:${database}:${schema ?? ''}`;
      const existing = get().tabs.find((t) => t.id === tabId);
      if (!existing) {
        const newTab: DbTab = {
          id: tabId,
          kind: 'database-info',
          title: schema ? `${database}.${schema}` : database,
          connectionId,
          database,
          schema,
          isLoading: false,
        };
        set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: tabId }));
      } else {
        set({ activeTabId: tabId });
      }

      const conn = findConn(connectionId);
      if (!conn) return;
      try {
        const tables = await listTablesIpc(conn, database, schema ?? null);
        set((s) => ({
          tablesByKey: {
            ...s.tablesByKey,
            [tableKey(connectionId, database, schema)]: tables,
          },
        }));
      } catch (err) {
        set({ errorMessage: formatErr(err) });
      }
    },

    openQueryHistoryTab: (connectionId = '') => {
      const tabId = 'query-history:global';
      const existing = get().tabs.find((t) => t.id === tabId);
      if (existing) {
        set({ activeTabId: tabId });
        return;
      }
      const newTab: DbTab = {
        id: tabId,
        kind: 'query-history',
        title: 'Query History',
        connectionId,
        database: '',
      };
      set((s) => ({ tabs: [...s.tabs, newTab], activeTabId: tabId }));
    },

    setActiveTab: (activeTabId) => set({ activeTabId }),

    closeTab: (tabId) => {
      set((state) => {
        const idx = state.tabs.findIndex((t) => t.id === tabId);
        if (idx === -1) return state;
        const nextTabs = state.tabs.filter((t) => t.id !== tabId);
        let nextActive = state.activeTabId;
        if (state.activeTabId === tabId) {
          nextActive =
            nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null;
        }
        return { tabs: nextTabs, activeTabId: nextActive };
      });
    },

    setTableSubTab: (tabId, subTab) => patchTab(tabId, { subTab }),

    setSelectedRowIndex: (tabId, selectedRowIndex) =>
      patchTab(tabId, { selectedRowIndex }),

    loadTableTabPage: async (tabId, page) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab || !tab.table) return;
      const conn = findConn(tab.connectionId);
      if (!conn) return;

      const safePage = Math.max(1, page);
      const limit = getPageLimit(get().isLowEndMode);
      const offset = (safePage - 1) * limit;

      patchTab(tabId, {
        isLoading: true,
        error: null,
        page: safePage,
        selectedRowIndex: null,
      });

      try {
        const [structure, dataResult] = await Promise.all([
          getTableStructureIpc(conn, tab.database, tab.schema ?? null, tab.table),
          getTableDataIpc(
            conn,
            tab.database,
            tab.schema ?? null,
            tab.table,
            limit,
            offset,
          ),
        ]);

        set((s) => ({
          columnsByTableKey: {
            ...s.columnsByTableKey,
            [columnCacheKey(tab.connectionId, tab.database, tab.schema, tab.table!)]:
              structure,
          },
        }));

        patchTab(tabId, {
          structure,
          dataResult,
          page: safePage,
          isLoading: false,
          error: null,
        });
      } catch (err) {
        patchTab(tabId, { isLoading: false, error: formatErr(err) });
      }
    },

    updateSqlText: (tabId, sqlText) =>
      patchTab(tabId, { sqlText, error: null, lastExecutedSql: null }),

    runSqlEditorTab: async (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab) return;
      const conn = findConn(tab.connectionId);
      if (!conn) return;
      const rawSql = tab.sqlText ?? '';
      const sql = rawSql.trim();
      if (!sql) return;

      patchTab(tabId, {
        isLoading: true,
        error: null,
        lastExecutedSql: rawSql,
      });
      const maxRows = getPageLimit(get().isLowEndMode);
      try {
        const res = await executeQueryIpc(
          conn,
          tab.database,
          tab.schema ?? null,
          sql,
          maxRows,
        );
        patchTab(tabId, {
          queryResult: res,
          isLoading: false,
          error: null,
          lastExecutedSql: rawSql,
        });

        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: tab.database,
          sql,
          durationMs: res.durationMs,
          rowCount: res.isResultSet ? res.rows.length : res.affectedRows,
          error: null,
          timestamp: Date.now(),
        });
      } catch (err) {
        const message = formatErr(err);
        patchTab(tabId, {
          isLoading: false,
          error: message,
          queryResult: null,
          lastExecutedSql: rawSql,
        });
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: tab.database,
          sql,
          durationMs: 0,
          rowCount: 0,
          error: message,
          timestamp: Date.now(),
        });
      }
    },

    openCreateTableModal: (createTableModal) =>
      set({ createTableModal, errorMessage: null }),

    closeCreateTableModal: () => set({ createTableModal: null }),

    openEditTableModal: async (connectionId, database, table, schema) => {
      const conn = findConn(connectionId);
      if (!conn) return;
      try {
        const columns = await getTableStructureIpc(
          conn,
          database,
          schema ?? null,
          table,
        );
        set({
          editTableModal: {
            connectionId,
            database,
            schema,
            table,
            columns,
          },
          errorMessage: null,
        });
      } catch (err) {
        set({ errorMessage: formatErr(err) });
      }
    },

    closeEditTableModal: () => set({ editTableModal: null }),

    submitEditTable: async (newTableName, columns) => {
      const modal = get().editTableModal;
      if (!modal) return false;
      const conn = findConn(modal.connectionId);
      if (!conn) return false;

      try {
        const alteredSql = await alterTableIpc(
          conn,
          modal.database,
          modal.schema ?? null,
          modal.table,
          newTableName,
          columns,
        );
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: modal.database,
          sql: alteredSql || `ALTER TABLE "${modal.table}" ...`,
          durationMs: 0,
          rowCount: 0,
          error: null,
          timestamp: Date.now(),
        });

        const [tables, nextStructure] = await Promise.all([
          listTablesIpc(conn, modal.database, modal.schema ?? null),
          getTableStructureIpc(
            conn,
            modal.database,
            modal.schema ?? null,
            newTableName,
          ),
        ]);

        const affectedTabIds: string[] = [];
        set((s) => {
          const nextCols = { ...s.columnsByTableKey };
          if (modal.table !== newTableName) {
            delete nextCols[
              columnCacheKey(
                modal.connectionId,
                modal.database,
                modal.schema,
                modal.table,
              )
            ];
          }
          nextCols[
            columnCacheKey(
              modal.connectionId,
              modal.database,
              modal.schema,
              newTableName,
            )
          ] = nextStructure;

          const nextTabs = s.tabs.map((t) => {
            if (
              t.connectionId === modal.connectionId &&
              t.database === modal.database &&
              (t.schema ?? '') === (modal.schema ?? '') &&
              t.table === modal.table
            ) {
              affectedTabIds.push(t.id);
              return {
                ...t,
                table: newTableName,
                title:
                  t.kind === 'table-structure'
                    ? `${newTableName} (Structure)`
                    : newTableName,
                structure: nextStructure,
                selectedRowIndex: null,
              };
            }
            return t;
          });

          return {
            editTableModal: null,
            tabs: nextTabs,
            tablesByKey: {
              ...s.tablesByKey,
              [tableKey(modal.connectionId, modal.database, modal.schema)]:
                tables,
            },
            columnsByTableKey: nextCols,
            errorMessage: null,
          };
        });

        for (const tabId of affectedTabIds) {
          const t = get().tabs.find((x) => x.id === tabId);
          if (t?.kind === 'table-data') {
            await get().loadTableTabPage(tabId, t.page ?? 1);
          }
        }

        showToast(`Tabel '${newTableName}' berhasil diperbarui`);
        return true;
      } catch (err) {
        set({ errorMessage: formatErr(err) });
        return false;
      }
    },

    submitCreateTable: async (tableName, columns) => {
      const modal = get().createTableModal;
      if (!modal) return false;
      const conn = findConn(modal.connectionId);
      if (!conn) return false;

      try {
        const createdSql = await createTableIpc(
          conn,
          modal.database,
          modal.schema ?? null,
          tableName,
          columns,
        );
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: modal.database,
          sql: createdSql || `CREATE TABLE "${tableName}" (...)`,
          durationMs: 0,
          rowCount: 0,
          error: null,
          timestamp: Date.now(),
        });
        const tables = await listTablesIpc(
          conn,
          modal.database,
          modal.schema ?? null,
        );
        set((s) => ({
          createTableModal: null,
          tablesByKey: {
            ...s.tablesByKey,
            [tableKey(modal.connectionId, modal.database, modal.schema)]: tables,
          },
          errorMessage: null,
        }));
        showToast(`Tabel '${tableName}' berhasil dibuat`);
        return true;
      } catch (err) {
        set({ errorMessage: formatErr(err) });
        return false;
      }
    },

    requestDropTable: (dropTableTarget) => set({ dropTableTarget }),
    cancelDropTable: () => set({ dropTableTarget: null }),

    confirmDropTable: async () => {
      const target = get().dropTableTarget;
      if (!target) return;
      const conn = findConn(target.connectionId);
      if (!conn) return;

      try {
        await dropTableIpc(
          conn,
          target.database,
          target.schema ?? null,
          target.table,
        );
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: target.database,
          sql: `DROP TABLE "${target.table}"`,
          durationMs: 0,
          rowCount: 0,
          error: null,
          timestamp: Date.now(),
        });
        const tables = await listTablesIpc(
          conn,
          target.database,
          target.schema ?? null,
        );
        set((s) => {
          const nextTabs = s.tabs.filter(
            (t) =>
              !(
                t.connectionId === target.connectionId &&
                t.database === target.database &&
                (t.schema ?? '') === (target.schema ?? '') &&
                t.table === target.table
              ),
          );
          const activeExists = nextTabs.some((t) => t.id === s.activeTabId);
          return {
            dropTableTarget: null,
            tabs: nextTabs,
            activeTabId: activeExists
              ? s.activeTabId
              : (nextTabs[nextTabs.length - 1]?.id ?? null),
            tablesByKey: {
              ...s.tablesByKey,
              [tableKey(target.connectionId, target.database, target.schema)]:
                tables,
            },
          };
        });
        showToast(`Tabel '${target.table}' dihapus`);
      } catch (err) {
        set({ dropTableTarget: null, errorMessage: formatErr(err) });
      }
    },

    openInsertRowModal: (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab || !tab.table || !tab.structure?.length) return;
      const initialValues: Record<string, string> = {};
      for (const col of tab.structure) {
        initialValues[col.name] = '';
      }
      set({
        rowModal: {
          mode: 'insert',
          tabId,
          connectionId: tab.connectionId,
          database: tab.database,
          schema: tab.schema,
          table: tab.table,
          columns: tab.structure,
          initialValues,
          originalRow: null,
        },
      });
    },

    openEditRowModal: (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (
        !tab ||
        !tab.table ||
        !tab.structure?.length ||
        !tab.dataResult ||
        tab.selectedRowIndex == null
      ) {
        return;
      }
      const rowValues = tab.dataResult.rows[tab.selectedRowIndex];
      if (!rowValues) return;

      const originalRow: Record<string, unknown> = {};
      const initialValues: Record<string, string> = {};
      tab.dataResult.columns.forEach((colName, idx) => {
        const val = rowValues[idx];
        originalRow[colName] = val;
        initialValues[colName] =
          val === null || val === undefined ? '' : String(val);
      });

      set({
        rowModal: {
          mode: 'edit',
          tabId,
          connectionId: tab.connectionId,
          database: tab.database,
          schema: tab.schema,
          table: tab.table,
          columns: tab.structure,
          initialValues,
          originalRow,
        },
      });
    },

    closeRowModal: () => set({ rowModal: null }),

    submitRowModal: async (values) => {
      const modal = get().rowModal;
      if (!modal) return false;
      const conn = findConn(modal.connectionId);
      if (!conn) return false;

      const payload: Record<string, unknown> = {};
      for (const col of modal.columns) {
        const raw = values[col.name] ?? '';
        if (
          modal.mode === 'insert' &&
          raw.trim() === '' &&
          (col.autoIncrement ||
            (col.defaultValue != null && col.defaultValue.trim() !== ''))
        ) {
          // Let database apply AUTO_INCREMENT / DEFAULT constraint
          continue;
        }
        if (modal.mode === 'edit') {
          const initialRaw = modal.initialValues[col.name] ?? '';
          // Only include modified columns in UPDATE so untouched BLOB/BYTEA, DATE,
          // TIMESTAMP, NUMERIC, UUID, and JSONB values are never overwritten.
          if (raw === initialRaw) {
            continue;
          }
          if (BINARY_PLACEHOLDER_RE.test(raw.trim())) {
            continue;
          }
        }
        payload[col.name] = coerceInputValue(raw, col);
      }

      if (modal.mode === 'edit' && Object.keys(payload).length === 0) {
        set({ rowModal: null });
        showToast('Tidak ada perubahan');
        return true;
      }

      try {
        if (modal.mode === 'insert') {
          await insertRowIpc(
            conn,
            modal.database,
            modal.schema ?? null,
            modal.table,
            payload,
          );
          await appendHistory({
            id: nextId('qh'),
            connectionId: conn.id,
            connectionName: conn.name,
            database: modal.database,
            sql: `INSERT INTO "${modal.table}" (${Object.keys(payload).join(', ')}) VALUES (...)`,
            durationMs: 0,
            rowCount: 1,
            error: null,
            timestamp: Date.now(),
          });
          showToast('Baris berhasil ditambahkan');
        } else if (modal.originalRow) {
          const whereMatch = buildWhereMatch(modal.columns, modal.originalRow);
          const affected = await updateRowIpc(
            conn,
            modal.database,
            modal.schema ?? null,
            modal.table,
            whereMatch,
            payload,
          );
          await appendHistory({
            id: nextId('qh'),
            connectionId: conn.id,
            connectionName: conn.name,
            database: modal.database,
            sql: `UPDATE "${modal.table}" SET ...`,
            durationMs: 0,
            rowCount: affected,
            error: null,
            timestamp: Date.now(),
          });
          showToast(
            affected === 0
              ? 'Tidak ada baris yang cocok (0 baris terpengaruh)'
              : `${affected} baris berhasil diperbarui`,
          );
        }
        const tab = get().tabs.find((t) => t.id === modal.tabId);
        set({ rowModal: null });
        if (tab) {
          await get().loadTableTabPage(tab.id, tab.page ?? 1);
        }
        return true;
      } catch (err) {
        set({ errorMessage: formatErr(err) });
        return false;
      }
    },

    requestDeleteSelectedRow: (tabId) => set({ deleteRowTabId: tabId }),
    cancelDeleteSelectedRow: () => set({ deleteRowTabId: null }),
    confirmDeleteSelectedRow: async () => {
      const tabId = get().deleteRowTabId;
      set({ deleteRowTabId: null });
      if (tabId) {
        await get().deleteSelectedRow(tabId);
      }
    },

    deleteSelectedRow: async (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (
        !tab ||
        !tab.table ||
        !tab.structure?.length ||
        !tab.dataResult ||
        tab.selectedRowIndex == null
      ) {
        return;
      }
      const conn = findConn(tab.connectionId);
      if (!conn) return;
      const rowValues = tab.dataResult.rows[tab.selectedRowIndex];
      if (!rowValues) return;

      const rowObj: Record<string, unknown> = {};
      tab.dataResult.columns.forEach((colName, idx) => {
        rowObj[colName] = rowValues[idx];
      });
      const whereMatch = buildWhereMatch(tab.structure, rowObj);

      try {
        const affected = await deleteRowIpc(
          conn,
          tab.database,
          tab.schema ?? null,
          tab.table,
          whereMatch,
        );
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: tab.database,
          sql: `DELETE FROM "${tab.table}" WHERE ...`,
          durationMs: 0,
          rowCount: affected,
          error: null,
          timestamp: Date.now(),
        });
        showToast(
          affected === 0
            ? 'Tidak ada baris yang cocok (0 baris terpengaruh)'
            : `${affected} baris berhasil dihapus`,
        );
        const currentPage = tab.page ?? 1;
        const rowsBeforeDelete = tab.dataResult.rows.length;
        const nextPage =
          affected > 0 && rowsBeforeDelete <= 1 && currentPage > 1
            ? currentPage - 1
            : currentPage;
        await get().loadTableTabPage(tab.id, nextPage);
      } catch (err) {
        set({ errorMessage: formatErr(err) });
      }
    },

    openCreateDatabaseModal: (connectionId) =>
      set({ createDatabaseModal: { connectionId }, errorMessage: null }),
    closeCreateDatabaseModal: () => set({ createDatabaseModal: null }),

    submitCreateDatabase: async (databaseName) => {
      const modal = get().createDatabaseModal;
      if (!modal) return false;
      const conn = findConn(modal.connectionId);
      if (!conn) return false;
      const trimmed = databaseName.trim();
      if (!trimmed) {
        set({ errorMessage: 'Nama database tidak boleh kosong.' });
        return false;
      }
      try {
        const created = await createDatabaseIpc(conn, trimmed);
        const dbs = await listDatabasesIpc(conn);
        set((state) => ({
          createDatabaseModal: null,
          databasesByConn: { ...state.databasesByConn, [conn.id]: dbs },
          expandedNodes: {
            ...state.expandedNodes,
            [`conn:${conn.id}`]: true,
            [`db:${conn.id}:${created}`]: true,
          },
          errorMessage: null,
        }));
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: created,
          sql:
            conn.engine === 'mysql'
              ? `CREATE DATABASE \`${created}\``
              : `CREATE DATABASE "${created}"`,
          durationMs: 0,
          rowCount: 0,
          error: null,
          timestamp: Date.now(),
        });
        showToast(`Database "${created}" berhasil dibuat`);
        if (conn.engine !== 'postgres') {
          await get().openDatabaseInfoTab(conn.id, created);
        }
        return true;
      } catch (err) {
        set({ errorMessage: formatErr(err) });
        return false;
      }
    },

    requestDropDatabase: (target) => set({ dropDatabaseTarget: target }),
    cancelDropDatabase: () => set({ dropDatabaseTarget: null }),
    confirmDropDatabase: async () => {
      const target = get().dropDatabaseTarget;
      if (!target) return;
      const conn = findConn(target.connectionId);
      set({ dropDatabaseTarget: null });
      if (!conn) return;
      try {
        await dropDatabaseIpc(conn, target.database);
        const dbs = await listDatabasesIpc(conn);
        set((state) => {
          const remainingTabs = state.tabs.filter(
            (t) =>
              !(
                t.connectionId === target.connectionId &&
                t.database === target.database
              ),
          );
          const activeStillExists = remainingTabs.some(
            (t) => t.id === state.activeTabId,
          );
          return {
            databasesByConn: { ...state.databasesByConn, [conn.id]: dbs },
            tabs: remainingTabs,
            activeTabId: activeStillExists
              ? state.activeTabId
              : (remainingTabs[remainingTabs.length - 1]?.id ?? null),
            errorMessage: null,
          };
        });
        await appendHistory({
          id: nextId('qh'),
          connectionId: conn.id,
          connectionName: conn.name,
          database: target.database,
          sql:
            conn.engine === 'mysql'
              ? `DROP DATABASE \`${target.database}\``
              : `DROP DATABASE "${target.database}"`,
          durationMs: 0,
          rowCount: 0,
          error: null,
          timestamp: Date.now(),
        });
        showToast(`Database "${target.database}" berhasil dihapus`);
      } catch (err) {
        set({ errorMessage: formatErr(err) });
      }
    },

    openCellPreview: (column, value) => set({ cellPreview: { column, value } }),
    closeCellPreview: () => set({ cellPreview: null }),

    clearQueryHistory: async () => {
      set({ queryHistory: [] });
      const projectPath = get().projectPath;
      if (projectPath) {
        try {
          await saveQueryHistoryIpc(projectPath, []);
        } catch {
          // Best-effort
        }
      }
      showToast('Riwayat query dibersihkan');
    },
  };
});
