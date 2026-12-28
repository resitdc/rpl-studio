import {
  ChevronDown,
  ChevronRight,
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
import type { DbEngine } from '../types/database.types';
import styles from './DatabaseWorkspace.module.scss';

function engineClass(engine: DbEngine): string | undefined {
  if (engine === 'sqlite') return styles.engineIconSqlite;
  if (engine === 'mysql') return styles.engineIconMysql;
  return styles.engineIconPostgres;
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
  const openCreateTableModal = useDatabaseStore((s) => s.openCreateTableModal);
  const requestDropTable = useDatabaseStore((s) => s.requestDropTable);

  return (
    <aside className={styles.sidebar} aria-label="Database Explorer">
      <div className={styles.sidebarHeader}>
        <span className={styles.sidebarTitle}>DATABASE</span>
        <div className={styles.sidebarActions}>
          <button
            type="button"
            className={styles.iconBtn}
            title="Query History"
            aria-label="Query History"
            onClick={() => openQueryHistoryTab()}
          >
            <History size={14} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Tambah Koneksi"
            aria-label="Tambah Koneksi"
            onClick={() => openConnectionModal(null)}
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className={styles.treeScroll} role="tree" aria-label="Database Tree">
        {connections.length === 0 ? (
          <div className={styles.emptySidebar}>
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
                  onClick={() => void toggleConnectionNode(conn.id)}
                >
                  <span className={styles.chevron}>
                    {connOpen ? (
                      <ChevronDown size={13} />
                    ) : (
                      <ChevronRight size={13} />
                    )}
                  </span>
                  <Database size={14} className={engineClass(conn.engine)} />
                  <span className={styles.nodeLabel} title={conn.name}>
                    {conn.name}
                  </span>
                  <span
                    className={styles.rowHoverActions}
                    onClick={(e) => e.stopPropagation()}
                  >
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
                          >
                            <span className={styles.chevron}>
                              {dbOpen ? (
                                <ChevronDown size={13} />
                              ) : (
                                <ChevronRight size={13} />
                              )}
                            </span>
                            <Database size={13} />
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
                                    >
                                      <span className={styles.chevron}>
                                        {schemaOpen ? (
                                          <ChevronDown size={13} />
                                        ) : (
                                          <ChevronRight size={13} />
                                        )}
                                      </span>
                                      <Layers size={13} />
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
                                          >
                                            <Table2 size={13} />
                                            <span className={styles.nodeLabel}>
                                              {tbl}
                                            </span>
                                            <span
                                              className={styles.rowHoverActions}
                                              onClick={(e) =>
                                                e.stopPropagation()
                                              }
                                            >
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
                                >
                                  <Table2 size={13} />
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
    </aside>
  );
}
