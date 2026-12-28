import { useMemo, type KeyboardEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Table2,
  Terminal,
  Trash2,
} from 'lucide-react';
import { cn } from '@/utils/cn';
import { tableKey, useDatabaseStore } from '../store/database-store';
import type { ColumnInfo, DbTab } from '../types/database.types';
import styles from './DatabaseWorkspace.module.scss';

const SQL_KEYWORDS = [
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE FROM',
  'ORDER BY',
  'GROUP BY',
  'LIMIT',
  'JOIN',
  'LEFT JOIN',
  'CREATE TABLE',
  'DROP TABLE',
];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m yang lalu`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}j yang lalu`;
  const days = Math.floor(hrs / 24);
  return `${days}h yang lalu`;
}

function StructureTable({ columns }: { columns: ColumnInfo[] }) {
  if (columns.length === 0) {
    return <div className={styles.emptyWorkspace}>Tidak ada informasi kolom.</div>;
  }
  return (
    <div className={styles.gridWrap}>
      <table className={styles.dataTable}>
        <thead>
          <tr>
            <th>Kolom</th>
            <th>Tipe Data</th>
            <th>Constraint</th>
            <th>Default</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((col) => (
            <tr key={col.name}>
              <td>{col.name}</td>
              <td>{col.dataType || 'ANY'}</td>
              <td>
                {col.primaryKey ? (
                  <span className={cn(styles.badgeChip, styles.badgePk)}>PK</span>
                ) : null}
                {col.notNull ? (
                  <span className={cn(styles.badgeChip, styles.badgeNn)}>NN</span>
                ) : null}
                {col.autoIncrement ? (
                  <span className={cn(styles.badgeChip, styles.badgeAi)}>AI</span>
                ) : null}
                {col.unique ? (
                  <span className={cn(styles.badgeChip, styles.badgeUq)}>UQ</span>
                ) : null}
              </td>
              <td>
                {col.defaultValue !== null ? (
                  col.defaultValue
                ) : (
                  <span className={styles.nullBadge}>NULL</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TableDataTabView({ tab }: { tab: DbTab }) {
  const isLowEndMode = useDatabaseStore((s) => s.isLowEndMode);
  const setTableSubTab = useDatabaseStore((s) => s.setTableSubTab);
  const setSelectedRowIndex = useDatabaseStore((s) => s.setSelectedRowIndex);
  const loadTableTabPage = useDatabaseStore((s) => s.loadTableTabPage);
  const openInsertRowModal = useDatabaseStore((s) => s.openInsertRowModal);
  const openEditRowModal = useDatabaseStore((s) => s.openEditRowModal);
  const deleteSelectedRow = useDatabaseStore((s) => s.deleteSelectedRow);

  const subTab = tab.subTab ?? 'data';
  const page = tab.page ?? 1;
  const pageLimit = isLowEndMode ? 20 : 100;
  const result = tab.dataResult;
  const hasSelection = tab.selectedRowIndex != null;

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <button
            type="button"
            className={cn(
              styles.subTabBtn,
              subTab === 'data' && styles.subTabBtnActive,
            )}
            onClick={() => setTableSubTab(tab.id, 'data')}
          >
            Data
          </button>
          <button
            type="button"
            className={cn(
              styles.subTabBtn,
              subTab === 'structure' && styles.subTabBtnActive,
            )}
            onClick={() => setTableSubTab(tab.id, 'structure')}
          >
            Structure
          </button>
        </div>

        <div className={styles.toolbarGroup}>
          {subTab === 'data' ? (
            <>
              <button
                type="button"
                className={cn(styles.toolActionBtn, styles.toolActionTeal)}
                onClick={() => openInsertRowModal(tab.id)}
              >
                <Plus size={12} />
                <span>Insert Row</span>
              </button>
              <button
                type="button"
                className={cn(styles.toolActionBtn, styles.toolActionYellow)}
                disabled={!hasSelection}
                onClick={() => openEditRowModal(tab.id)}
              >
                <Pencil size={12} />
                <span>Edit Row</span>
              </button>
              <button
                type="button"
                className={cn(styles.toolActionBtn, styles.toolActionRed)}
                disabled={!hasSelection}
                onClick={() => void deleteSelectedRow(tab.id)}
              >
                <Trash2 size={12} />
                <span>Delete Row</span>
              </button>
            </>
          ) : null}
          <button
            type="button"
            className={styles.toolActionBtn}
            onClick={() => void loadTableTabPage(tab.id, page)}
          >
            <RefreshCw size={12} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {tab.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{tab.error}</span>
        </div>
      ) : null}

      {subTab === 'structure' ? (
        <StructureTable columns={tab.structure ?? []} />
      ) : tab.isLoading && !result ? (
        <div className={styles.emptyWorkspace}>Memuat data tabel...</div>
      ) : !result || result.columns.length === 0 ? (
        <div className={styles.emptyWorkspace}>Tabel kosong atau tidak memiliki kolom.</div>
      ) : (
        <>
          <div className={styles.gridWrap}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  {result.columns.map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.length === 0 ? (
                  <tr>
                    <td colSpan={result.columns.length}>
                      <span className={styles.nullBadge}>
                        Belum ada baris data pada halaman ini.
                      </span>
                    </td>
                  </tr>
                ) : (
                  result.rows.map((row, rowIdx) => (
                    <tr
                      key={rowIdx}
                      className={cn(
                        styles.dataRow,
                        tab.selectedRowIndex === rowIdx && styles.dataRowSelected,
                      )}
                      onClick={() =>
                        setSelectedRowIndex(
                          tab.id,
                          tab.selectedRowIndex === rowIdx ? null : rowIdx,
                        )
                      }
                    >
                      {row.map((cell, cellIdx) => (
                        <td key={cellIdx}>
                          {cell === null || cell === undefined ? (
                            <span className={styles.nullBadge}>NULL</span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className={styles.paginationBar}>
            <span>
              Halaman {page} • Limit {pageLimit}
              {result.totalCount !== null ? ` • Total ${result.totalCount} baris` : ''}
            </span>
            <div className={styles.pageBtns}>
              <button
                type="button"
                className={styles.pageBtn}
                aria-label="Halaman Sebelumnya"
                disabled={page <= 1 || tab.isLoading}
                onClick={() => void loadTableTabPage(tab.id, page - 1)}
              >
                <ChevronLeft size={11} /> Prev
              </button>
              <button
                type="button"
                className={styles.pageBtn}
                aria-label="Halaman Berikutnya"
                disabled={!result.hasMore || tab.isLoading}
                onClick={() => void loadTableTabPage(tab.id, page + 1)}
              >
                Next <ChevronRight size={11} />
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function SqlEditorTabView({ tab }: { tab: DbTab }) {
  const tablesByKey = useDatabaseStore((s) => s.tablesByKey);
  const columnsByTableKey = useDatabaseStore((s) => s.columnsByTableKey);
  const updateSqlText = useDatabaseStore((s) => s.updateSqlText);
  const runSqlEditorTab = useDatabaseStore((s) => s.runSqlEditorTab);

  const sql = tab.sqlText ?? '';

  const suggestions = useMemo(() => {
    const tables = tablesByKey[tableKey(tab.connectionId, tab.database, tab.schema)] ?? [];
    const cols = new Set<string>();
    const prefix = `${tab.connectionId}::${tab.database}::${tab.schema ?? ''}::`;
    for (const [k, list] of Object.entries(columnsByTableKey)) {
      if (k.startsWith(prefix)) {
        for (const c of list) cols.add(c.name);
      }
    }
    const pool = [...tables, ...Array.from(cols), ...SQL_KEYWORDS];
    const lastWordMatch = /([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(sql);
    const token = lastWordMatch?.[1]?.toLowerCase() ?? '';
    if (!token) return pool.slice(0, 8);
    return pool
      .filter((item) => item.toLowerCase().startsWith(token) && item.toLowerCase() !== token)
      .slice(0, 8);
  }, [sql, tab.connectionId, tab.database, tab.schema, tablesByKey, columnsByTableKey]);

  const applySuggestion = (suggestion: string) => {
    const replaced = sql.replace(/([a-zA-Z_][a-zA-Z0-9_]*)$/, suggestion);
    updateSqlText(
      tab.id,
      replaced === sql ? `${sql}${sql.endsWith(' ') || !sql ? '' : ' '}${suggestion} ` : `${replaced} `,
    );
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void runSqlEditorTab(tab.id);
    }
  };

  const result = tab.queryResult;

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <span className={styles.fieldLabel}>
            Database: <strong>{tab.database || 'default'}</strong>
          </span>
        </div>
        <div className={styles.toolbarGroup}>
          <button
            type="button"
            className={cn(styles.toolActionBtn, styles.toolActionTeal)}
            disabled={tab.isLoading || !sql.trim()}
            onClick={() => void runSqlEditorTab(tab.id)}
          >
            <Play size={12} />
            <span>{tab.isLoading ? 'Menjalankan...' : 'Run'}</span>
          </button>
        </div>
      </div>

      <div className={styles.sqlEditorTop}>
        <textarea
          className={styles.sqlTextarea}
          aria-label="SQL Editor"
          placeholder="Tulis query SQL di sini... (Ctrl/Cmd+Enter untuk Run)"
          spellCheck={false}
          value={sql}
          onChange={(e) => updateSqlText(tab.id, e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {suggestions.length > 0 ? (
          <div className={styles.autocompleteBar} aria-label="SQL Suggestions">
            <span className={styles.autocompleteLabel}>Saran:</span>
            {suggestions.map((sug) => (
              <button
                key={sug}
                type="button"
                className={styles.suggestionPill}
                onClick={() => applySuggestion(sug)}
              >
                {sug}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {tab.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{tab.error}</span>
        </div>
      ) : null}

      {result ? (
        result.isResultSet ? (
          <>
            <div className={styles.resultStatus}>
              {result.rows.length} baris ditampilkan dalam {result.durationMs} ms
              {result.hasMore ? ' (dibatasi limit tampilan)' : ''}
            </div>
            <div className={styles.gridWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, idx) => (
                    <tr key={idx}>
                      {row.map((cell, ci) => (
                        <td key={ci}>
                          {cell === null || cell === undefined ? (
                            <span className={styles.nullBadge}>NULL</span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className={styles.resultStatus}>
            Affected rows: {result.affectedRows} ({result.durationMs} ms)
          </div>
        )
      ) : (
        <div className={styles.emptyWorkspace}>
          Jalankan query SQL untuk melihat hasil di sini.
        </div>
      )}
    </>
  );
}

function DatabaseInfoTabView({ tab }: { tab: DbTab }) {
  const tables =
    useDatabaseStore(
      (s) => s.tablesByKey[tableKey(tab.connectionId, tab.database, tab.schema)],
    ) ?? [];
  const openCreateTableModal = useDatabaseStore((s) => s.openCreateTableModal);
  const openSqlEditorTab = useDatabaseStore((s) => s.openSqlEditorTab);
  const openTableDataTab = useDatabaseStore((s) => s.openTableDataTab);

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <span className={styles.fieldLabel}>
            Database: <strong>{tab.schema ? `${tab.database}.${tab.schema}` : tab.database}</strong> ({tables.length} tabel)
          </span>
        </div>
        <div className={styles.toolbarGroup}>
          <button
            type="button"
            className={cn(styles.toolActionBtn, styles.toolActionTeal)}
            onClick={() =>
              openCreateTableModal({
                connectionId: tab.connectionId,
                database: tab.database,
                schema: tab.schema,
              })
            }
          >
            <Plus size={12} />
            <span>Buat Tabel</span>
          </button>
          <button
            type="button"
            className={cn(styles.toolActionBtn, styles.toolActionSky)}
            onClick={() =>
              openSqlEditorTab(tab.connectionId, tab.database, tab.schema)
            }
          >
            <Terminal size={12} />
            <span>SQL Editor</span>
          </button>
        </div>
      </div>

      <div className={styles.infoPage}>
        {tables.length === 0 ? (
          <div className={styles.emptyWorkspace}>
            Belum ada tabel di database ini. Klik &quot;Buat Tabel&quot; untuk mulai.
          </div>
        ) : (
          <div className={styles.infoGrid}>
            {tables.map((tbl) => (
              <button
                key={tbl}
                type="button"
                className={styles.tableCard}
                onClick={() =>
                  void openTableDataTab(
                    tab.connectionId,
                    tab.database,
                    tbl,
                    tab.schema,
                  )
                }
              >
                <span>{tbl}</span>
                <Table2 size={15} />
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function QueryHistoryTabView() {
  const queryHistory = useDatabaseStore((s) => s.queryHistory);
  const clearQueryHistory = useDatabaseStore((s) => s.clearQueryHistory);
  const openSqlEditorTab = useDatabaseStore((s) => s.openSqlEditorTab);

  return (
    <>
      <div className={styles.toolbar}>
        <span className={styles.fieldLabel}>
          Riwayat Query ({queryHistory.length})
        </span>
        <button
          type="button"
          className={cn(styles.toolActionBtn, styles.toolActionRed)}
          disabled={queryHistory.length === 0}
          onClick={() => void clearQueryHistory()}
        >
          <Trash2 size={12} />
          <span>Clear History</span>
        </button>
      </div>

      <div className={styles.historyList}>
        {queryHistory.length === 0 ? (
          <div className={styles.emptyWorkspace}>Belum ada riwayat query.</div>
        ) : (
          queryHistory.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.historyCard}
              onClick={() =>
                openSqlEditorTab(
                  item.connectionId,
                  item.database,
                  undefined,
                  item.sql,
                )
              }
            >
              <div className={styles.historyMeta}>
                <span>
                  {item.connectionName} • {item.database || 'default'}
                </span>
                <span>
                  {item.durationMs} ms • {formatRelativeTime(item.timestamp)}
                </span>
              </div>
              <pre className={styles.historySql}>{item.sql}</pre>
              {item.error ? (
                <span className={styles.historyErr}>{item.error}</span>
              ) : null}
            </button>
          ))
        )}
      </div>
    </>
  );
}

export function DatabaseActiveTabView({ tab }: { tab: DbTab }) {
  switch (tab.kind) {
    case 'table-data':
      return <TableDataTabView tab={tab} />;
    case 'table-structure':
      return (
        <>
          <div className={styles.toolbar}>
            <span className={styles.fieldLabel}>
              Struktur Tabel: <strong>{tab.table}</strong>
            </span>
          </div>
          {tab.error ? (
            <div className={styles.errorBanner} role="alert">
              <span>{tab.error}</span>
            </div>
          ) : (
            <StructureTable columns={tab.structure ?? []} />
          )}
        </>
      );
    case 'sql-editor':
      return <SqlEditorTabView tab={tab} />;
    case 'database-info':
      return <DatabaseInfoTabView tab={tab} />;
    case 'query-history':
      return <QueryHistoryTabView />;
  }
}
