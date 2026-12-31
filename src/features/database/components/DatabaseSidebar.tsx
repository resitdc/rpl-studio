import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  History,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Table2,
  Terminal,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { cn } from '@/utils/cn';
import { tableKey, useDatabaseStore } from '../store/database-store';
import type { DbConnectionConfig } from '../types/database.types';
import styles from './DatabaseWorkspace.module.scss';

interface ContextMenuState {
  x: number;
  y: number;
  kind: 'connection' | 'database' | 'schema' | 'table';
  connection: DbConnectionConfig;
  database?: string;
  schema?: string;
  table?: string;
}

export function DatabaseSidebar() {
  const connections = useDatabaseStore((s) => s.connections);
  const expandedNodes = useDatabaseStore((s) => s.expandedNodes);
  const databasesByConn = useDatabaseStore((s) => s.databasesByConn);
  const schemasByConnDb = useDatabaseStore((s) => s.schemasByConnDb);
  const tablesByKey = useDatabaseStore((s) => s.tablesByKey);
  const loadingNodes = useDatabaseStore((s) => s.loadingNodes);

  const openConnectionModal = useDatabaseStore((s) => s.openConnectionModal);
  const deleteConnection = useDatabaseStore((s) => s.deleteConnection);
  const toggleConnectionNode = useDatabaseStore((s) => s.toggleConnectionNode);
  const toggleDatabaseNode = useDatabaseStore((s) => s.toggleDatabaseNode);
  const toggleSchemaNode = useDatabaseStore((s) => s.toggleSchemaNode);
  const refreshConnection = useDatabaseStore((s) => s.refreshConnection);
  const openTableDataTab = useDatabaseStore((s) => s.openTableDataTab);
  const openTableStructureTab = useDatabaseStore((s) => s.openTableStructureTab);
  const openSqlEditorTab = useDatabaseStore((s) => s.openSqlEditorTab);
  const openDatabaseInfoTab = useDatabaseStore((s) => s.openDatabaseInfoTab);
  const openQueryHistoryTab = useDatabaseStore((s) => s.openQueryHistoryTab);
  const openCreateDatabaseModal = useDatabaseStore(
    (s) => s.openCreateDatabaseModal,
  );
  const requestDropDatabase = useDatabaseStore((s) => s.requestDropDatabase);
  const openCreateTableModal = useDatabaseStore((s) => s.openCreateTableModal);
  const openEditTableModal = useDatabaseStore((s) => s.openEditTableModal);
  const requestDropTable = useDatabaseStore((s) => s.requestDropTable);

  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!ctxMenu || !menuRef.current) return;
    const maxX = Math.max(8, window.innerWidth - 210);
    const maxY = Math.max(8, window.innerHeight - 260);
    menuRef.current.style.setProperty('--ctx-x', `${Math.min(ctxMenu.x, maxX)}px`);
    menuRef.current.style.setProperty('--ctx-y', `${Math.min(ctxMenu.y, maxY)}px`);
  }, [ctxMenu]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', close);
    };
  }, [ctxMenu]);

  const openContextMenu = (
    e: MouseEvent,
    payload: Omit<ContextMenuState, 'x' | 'y'>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ ...payload, x: e.clientX, y: e.clientY });
  };

  return (
    <aside className={styles.sidebar} aria-label="Database Explorer">
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarTitleGroup}>
          <Database size={14} className={styles.connIcon} />
          <span className={styles.sidebarTitle}>DATABASE</span>
        </div>
        <div className={styles.sidebarActions}>
          <button
            type="button"
            className={styles.iconBtn}
            title="Tambah Koneksi"
            aria-label="Tambah Koneksi"
            onClick={() => openConnectionModal(null)}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Query History"
            aria-label="Query History"
            onClick={() => openQueryHistoryTab()}
          >
            <History size={14} />
          </button>
        </div>
      </div>

      <div className={styles.treeScroll} role="tree" aria-label="Database Tree">
        {connections.length === 0 ? (
          <div className={styles.emptySidebar}>
            <Database size={36} className={styles.emptySidebarIcon} />
            <span>Belum ada koneksi database.</span>
            <Button
              size="sm"
              leftIcon={<Plus size={13} />}
              onClick={() => openConnectionModal(null)}
            >
              Tambah Koneksi
            </Button>
          </div>
        ) : (
          connections.map((conn) => {
            const connKey = `conn:${conn.id}`;
            const connOpen = Boolean(expandedNodes[connKey]);
            const databases = databasesByConn[conn.id] ?? [];

            return (
              <div key={conn.id}>
                <div
                  role="treeitem"
                  aria-expanded={connOpen}
                  className={cn(styles.treeRow, styles.depth0)}
                  onClick={() => {
                    void toggleConnectionNode(conn.id);
                    if (conn.engine === 'sqlite') {
                      void openDatabaseInfoTab(conn.id, 'main');
                    }
                  }}
                  onContextMenu={(e) =>
                    openContextMenu(e, { kind: 'connection', connection: conn })
                  }
                >
                  <span className={styles.chevron}>
                    {connOpen ? (
                      <ChevronDown size={13} />
                    ) : (
                      <ChevronRight size={13} />
                    )}
                  </span>
                  <Database size={14} className={styles.connIcon} />
                  <span className={styles.nodeLabel} title={conn.name}>
                    {conn.name}
                  </span>
                  <span className={styles.enginePill}>
                    {conn.engine.toUpperCase()}
                  </span>
                  <span
                    className={styles.rowHoverActions}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {conn.engine !== 'sqlite' ? (
                      <button
                        type="button"
                        className={styles.iconBtn}
                        title="Buat Database Baru"
                        aria-label={`Buat Database di ${conn.name}`}
                        onClick={() => openCreateDatabaseModal(conn.id)}
                      >
                        <Plus size={12} />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title="Open SQL Editor"
                      aria-label={`SQL Editor ${conn.name}`}
                      onClick={() =>
                        openSqlEditorTab(
                          conn.id,
                          conn.engine === 'sqlite'
                            ? 'main'
                            : (conn.database ?? databases[0] ?? ''),
                        )
                      }
                    >
                      <Terminal size={12} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title="Refresh"
                      aria-label={`Refresh ${conn.name}`}
                      onClick={() => void refreshConnection(conn.id)}
                    >
                      <RefreshCw size={12} />
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title="Edit Connection"
                      aria-label={`Edit ${conn.name}`}
                      onClick={() => openConnectionModal(conn)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className={cn(styles.iconBtn, styles.iconBtnDanger)}
                      title="Delete Connection"
                      aria-label={`Hapus ${conn.name}`}
                      onClick={() => void deleteConnection(conn.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                </div>

                {connOpen ? (
                  loadingNodes[connKey] ? (
                    <div className={styles.emptySubText}>Memuat...</div>
                  ) : (
                    databases.map((dbName) => {
                      const dbKey = `db:${conn.id}:${dbName}`;
                      const dbOpen = Boolean(expandedNodes[dbKey]);
                      const schemas =
                        schemasByConnDb[`${conn.id}::${dbName}`] ?? [];
                      const tables =
                        tablesByKey[tableKey(conn.id, dbName)] ?? [];

                      return (
                        <div key={dbName}>
                          <div
                            role="treeitem"
                            aria-expanded={dbOpen}
                            className={cn(styles.treeRow, styles.depth1)}
                            onClick={() => {
                              void toggleDatabaseNode(conn.id, dbName);
                              if (conn.engine !== 'postgres') {
                                void openDatabaseInfoTab(conn.id, dbName);
                              }
                            }}
                            onContextMenu={(e) =>
                              openContextMenu(e, {
                                kind: 'database',
                                connection: conn,
                                database: dbName,
                              })
                            }
                          >
                            <span className={styles.chevron}>
                              {dbOpen ? (
                                <ChevronDown size={13} />
                              ) : (
                                <ChevronRight size={13} />
                              )}
                            </span>
                            <Database size={13} className={styles.dbIcon} />
                            <span className={styles.nodeLabel}>{dbName}</span>
                            <span
                              className={styles.rowHoverActions}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                className={styles.iconBtn}
                                title="Create Table"
                                aria-label={`Buat Tabel di ${dbName}`}
                                onClick={() =>
                                  openCreateTableModal({
                                    connectionId: conn.id,
                                    database: dbName,
                                    schema:
                                      conn.engine === 'postgres'
                                        ? 'public'
                                        : undefined,
                                  })
                                }
                              >
                                <Plus size={12} />
                              </button>
                              <button
                                type="button"
                                className={styles.iconBtn}
                                title="Open SQL Editor"
                                aria-label={`SQL di ${dbName}`}
                                onClick={() => openSqlEditorTab(conn.id, dbName)}
                              >
                                <Terminal size={12} />
                              </button>
                              {conn.engine !== 'sqlite' ? (
                                <button
                                  type="button"
                                  className={cn(
                                    styles.iconBtn,
                                    styles.iconBtnDanger,
                                  )}
                                  title="Hapus Database"
                                  aria-label={`Hapus Database ${dbName}`}
                                  onClick={() =>
                                    requestDropDatabase({
                                      connectionId: conn.id,
                                      database: dbName,
                                    })
                                  }
                                >
                                  <Trash2 size={12} />
                                </button>
                              ) : null}
                            </span>
                          </div>

                          {dbOpen && conn.engine === 'postgres'
                            ? schemas.map((schemaName) => {
                                const schemaKey = `schema:${conn.id}:${dbName}:${schemaName}`;
                                const schemaOpen = Boolean(
                                  expandedNodes[schemaKey],
                                );
                                const schemaTables =
                                  tablesByKey[
                                    tableKey(conn.id, dbName, schemaName)
                                  ] ?? [];

                                return (
                                  <div key={schemaName}>
                                    <div
                                      role="treeitem"
                                      aria-expanded={schemaOpen}
                                      className={cn(
                                        styles.treeRow,
                                        styles.depth2,
                                      )}
                                      onClick={() => {
                                        void toggleSchemaNode(
                                          conn.id,
                                          dbName,
                                          schemaName,
                                        );
                                        void openDatabaseInfoTab(
                                          conn.id,
                                          dbName,
                                          schemaName,
                                        );
                                      }}
                                      onContextMenu={(e) =>
                                        openContextMenu(e, {
                                          kind: 'schema',
                                          connection: conn,
                                          database: dbName,
                                          schema: schemaName,
                                        })
                                      }
                                    >
                                      <span className={styles.chevron}>
                                        {schemaOpen ? (
                                          <ChevronDown size={13} />
                                        ) : (
                                          <ChevronRight size={13} />
                                        )}
                                      </span>
                                      <Layers
                                        size={13}
                                        className={styles.schemaIcon}
                                      />
                                      <span className={styles.nodeLabel}>
                                        {schemaName}
                                      </span>
                                    </div>

                                    {schemaOpen
                                      ? schemaTables.map((tbl) => (
                                          <div
                                            key={tbl}
                                            role="treeitem"
                                            className={cn(
                                              styles.treeRow,
                                              styles.depth3,
                                            )}
                                            onClick={() =>
                                              void openTableDataTab(
                                                conn.id,
                                                dbName,
                                                tbl,
                                                schemaName,
                                              )
                                            }
                                            onContextMenu={(e) =>
                                              openContextMenu(e, {
                                                kind: 'table',
                                                connection: conn,
                                                database: dbName,
                                                schema: schemaName,
                                                table: tbl,
                                              })
                                            }
                                          >
                                            <Table2
                                              size={13}
                                              className={styles.tableIcon}
                                            />
                                            <span className={styles.nodeLabel}>
                                              {tbl}
                                            </span>
                                            <span
                                              className={styles.rowHoverActions}
                                              onClick={(e) => e.stopPropagation()}
                                            >
                                              <button
                                                type="button"
                                                className={styles.iconBtn}
                                                title="Edit Table"
                                                aria-label={`Edit Tabel ${tbl}`}
                                                onClick={() =>
                                                  void openEditTableModal(
                                                    conn.id,
                                                    dbName,
                                                    tbl,
                                                    schemaName,
                                                  )
                                                }
                                              >
                                                <Pencil size={12} />
                                              </button>
                                              <button
                                                type="button"
                                                className={cn(
                                                  styles.iconBtn,
                                                  styles.iconBtnDanger,
                                                )}
                                                title="Drop Table"
                                                aria-label={`Drop ${tbl}`}
                                                onClick={() =>
                                                  requestDropTable({
                                                    connectionId: conn.id,
                                                    database: dbName,
                                                    schema: schemaName,
                                                    table: tbl,
                                                  })
                                                }
                                              >
                                                <Trash2 size={12} />
                                              </button>
                                            </span>
                                          </div>
                                        ))
                                      : null}
                                  </div>
                                );
                              })
                            : null}

                          {dbOpen && conn.engine !== 'postgres' ? (
                            tables.length === 0 ? (
                              <div className={styles.emptySubText}>
                                Belum ada tabel
                              </div>
                            ) : (
                              tables.map((tbl) => (
                                <div
                                  key={tbl}
                                  role="treeitem"
                                  className={cn(styles.treeRow, styles.depth2)}
                                  onClick={() =>
                                    void openTableDataTab(conn.id, dbName, tbl)
                                  }
                                  onContextMenu={(e) =>
                                    openContextMenu(e, {
                                      kind: 'table',
                                      connection: conn,
                                      database: dbName,
                                      table: tbl,
                                    })
                                  }
                                >
                                  <Table2
                                    size={13}
                                    className={styles.tableIcon}
                                  />
                                  <span className={styles.nodeLabel}>
                                    {tbl}
                                  </span>
                                  <span
                                    className={styles.rowHoverActions}
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      className={styles.iconBtn}
                                      title="Edit Table"
                                      aria-label={`Edit Tabel ${tbl}`}
                                      onClick={() =>
                                        void openEditTableModal(
                                          conn.id,
                                          dbName,
                                          tbl,
                                        )
                                      }
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className={styles.iconBtn}
                                      title="Table Structure"
                                      aria-label={`Struktur ${tbl}`}
                                      onClick={() =>
                                        void openTableStructureTab(
                                          conn.id,
                                          dbName,
                                          tbl,
                                        )
                                      }
                                    >
                                      <Layers size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className={cn(
                                        styles.iconBtn,
                                        styles.iconBtnDanger,
                                      )}
                                      title="Drop Table"
                                      aria-label={`Drop ${tbl}`}
                                      onClick={() =>
                                        requestDropTable({
                                          connectionId: conn.id,
                                          database: dbName,
                                          table: tbl,
                                        })
                                      }
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </span>
                                </div>
                              ))
                            )
                          ) : null}
                        </div>
                      );
                    })
                  )
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* Right-Click Context Menu matching Flutter DBeaver-style node menu */}
      {ctxMenu ? (
        <div
          ref={menuRef}
          className={styles.contextMenu}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => {
              openQueryHistoryTab(ctxMenu.connection.id);
              setCtxMenu(null);
            }}
          >
            <History size={13} />
            <span>Query History</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => {
              openSqlEditorTab(
                ctxMenu.connection.id,
                ctxMenu.database ??
                  (ctxMenu.connection.engine === 'sqlite' ? 'main' : ''),
                ctxMenu.schema,
              );
              setCtxMenu(null);
            }}
          >
            <Code2 size={13} />
            <span>Open SQL Editor</span>
          </button>

          {ctxMenu.kind === 'database' || ctxMenu.kind === 'schema' ? (
            <button
              type="button"
              role="menuitem"
              className={styles.ctxItem}
              onClick={() => {
                openCreateTableModal({
                  connectionId: ctxMenu.connection.id,
                  database: ctxMenu.database ?? 'main',
                  schema: ctxMenu.schema,
                });
                setCtxMenu(null);
              }}
            >
              <Plus size={13} className={styles.tableIcon} />
              <span>Create Table</span>
            </button>
          ) : null}

          {ctxMenu.kind === 'database' &&
          ctxMenu.connection.engine !== 'sqlite' &&
          ctxMenu.database ? (
            <button
              type="button"
              role="menuitem"
              className={cn(styles.ctxItem, styles.ctxItemDanger)}
              onClick={() => {
                requestDropDatabase({
                  connectionId: ctxMenu.connection.id,
                  database: ctxMenu.database!,
                });
                setCtxMenu(null);
              }}
            >
              <Trash2 size={13} />
              <span>Hapus Database</span>
            </button>
          ) : null}

          {ctxMenu.kind === 'table' && ctxMenu.table ? (
            <>
              <button
                type="button"
                role="menuitem"
                className={styles.ctxItem}
                onClick={() => {
                  void openTableDataTab(
                    ctxMenu.connection.id,
                    ctxMenu.database ?? 'main',
                    ctxMenu.table!,
                    ctxMenu.schema,
                  );
                  setCtxMenu(null);
                }}
              >
                <Table2 size={13} className={styles.tableIcon} />
                <span>View Data</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.ctxItem}
                onClick={() => {
                  void openEditTableModal(
                    ctxMenu.connection.id,
                    ctxMenu.database ?? 'main',
                    ctxMenu.table!,
                    ctxMenu.schema,
                  );
                  setCtxMenu(null);
                }}
              >
                <Pencil size={13} />
                <span>Edit Table</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.ctxItem}
                onClick={() => {
                  void openTableStructureTab(
                    ctxMenu.connection.id,
                    ctxMenu.database ?? 'main',
                    ctxMenu.table!,
                    ctxMenu.schema,
                  );
                  setCtxMenu(null);
                }}
              >
                <Layers size={13} className={styles.schemaIcon} />
                <span>View Structure</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={cn(styles.ctxItem, styles.ctxItemDanger)}
                onClick={() => {
                  requestDropTable({
                    connectionId: ctxMenu.connection.id,
                    database: ctxMenu.database ?? 'main',
                    schema: ctxMenu.schema,
                    table: ctxMenu.table!,
                  });
                  setCtxMenu(null);
                }}
              >
                <Trash2 size={13} />
                <span>Drop Table</span>
              </button>
            </>
          ) : null}

          {ctxMenu.kind === 'connection' ? (
            <>
              {ctxMenu.connection.engine !== 'sqlite' ? (
                <button
                  type="button"
                  role="menuitem"
                  className={styles.ctxItem}
                  onClick={() => {
                    openCreateDatabaseModal(ctxMenu.connection.id);
                    setCtxMenu(null);
                  }}
                >
                  <Plus size={13} className={styles.dbIcon} />
                  <span>Buat Database Baru</span>
                </button>
              ) : null}
              <button
                type="button"
                role="menuitem"
                className={styles.ctxItem}
                onClick={() => {
                  openConnectionModal(ctxMenu.connection);
                  setCtxMenu(null);
                }}
              >
                <Pencil size={13} />
                <span>Edit Connection</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={cn(styles.ctxItem, styles.ctxItemDanger)}
                onClick={() => {
                  void deleteConnection(ctxMenu.connection.id);
                  setCtxMenu(null);
                }}
              >
                <Trash2 size={13} />
                <span>Delete Connection</span>
              </button>
            </>
          ) : null}

          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => {
              void refreshConnection(ctxMenu.connection.id);
              setCtxMenu(null);
            }}
          >
            <RefreshCw size={13} />
            <span>Refresh</span>
          </button>
        </div>
      ) : null}
    </aside>
  );
}
