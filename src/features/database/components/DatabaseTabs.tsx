import { lazy, Suspense, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Download,
  Info,
  Lightbulb,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Terminal,
  Trash2,
  Wand2,
} from 'lucide-react';
import { cn } from '@/utils/cn';
import { tableKey, useDatabaseStore } from '../store/database-store';
import type { ColumnInfo, DbTab } from '../types/database.types';
import {
  analyzeSqlQuery,
  diagnoseRuntimeSqlError,
  type SqlDiagnostic,
  type SqlSchemaContext,
} from '../utils/sql-diagnostics';
import styles from './DatabaseWorkspace.module.scss';

const SqlMonacoPane = lazy(() => import('./SqlMonacoPane'));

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
  if (diffSec < 60) return `${diffSec} detik lalu`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} menit lalu`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} jam lalu`;
  const days = Math.floor(hrs / 24);
  return `${days} hari lalu`;
}

function downloadCsv(tableName: string, columns: string[], rows: Array<Array<unknown>>) {
  const escapeCsv = (val: unknown): string => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    columns.map(escapeCsv).join(','),
    ...rows.map((r) => r.map(escapeCsv).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${tableName}.csv`;
  a.click();
  URL.revokeObjectURL(url);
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
            <th className={styles.rowNumCol}>#</th>
            <th>Kolom</th>
            <th>Tipe Data</th>
            <th>Constraint</th>
            <th>Default</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((col, idx) => (
            <tr key={col.name}>
              <td className={styles.rowNumCell}>{idx + 1}</td>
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
  const openEditTableModal = useDatabaseStore((s) => s.openEditTableModal);
  const requestDeleteSelectedRow = useDatabaseStore(
    (s) => s.requestDeleteSelectedRow,
  );
  const openCellPreview = useDatabaseStore((s) => s.openCellPreview);

  const [filterText, setFilterText] = useState('');
  const [sortColIdx, setSortColIdx] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const subTab = tab.subTab ?? 'data';
  const page = tab.page ?? 1;
  const pageLimit = isLowEndMode ? 20 : 100;
  const result = tab.dataResult;
  const hasSelection = tab.selectedRowIndex != null;

  const displayedRows = useMemo(() => {
    if (!result) return [];
    const indexed = result.rows.map((cells, originalIdx) => ({
      cells,
      originalIdx,
    }));
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? indexed.filter(({ cells }) =>
          cells.some((c) => c != null && String(c).toLowerCase().includes(q)),
        )
      : indexed;

    if (sortColIdx === null) return filtered;

    return [...filtered].sort((a, b) => {
      const av = a.cells[sortColIdx];
      const bv = b.cells[sortColIdx];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const na = Number(av);
      const nb = Number(bv);
      const cmp =
        !Number.isNaN(na) && !Number.isNaN(nb)
          ? na - nb
          : String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [result, filterText, sortColIdx, sortDir]);

  const handleSort = (colIdx: number) => {
    if (sortColIdx === colIdx) {
      if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortColIdx(null);
      }
    } else {
      setSortColIdx(colIdx);
      setSortDir('asc');
    }
  };

  return (
    <>
      <div className={styles.subTabBar}>
        <div className={styles.subTabGroup}>
          <button
            type="button"
            className={cn(
              styles.subTabUnderline,
              subTab === 'data' && styles.subTabUnderlineActive,
            )}
            onClick={() => setTableSubTab(tab.id, 'data')}
          >
            Data
          </button>
          <button
            type="button"
            className={cn(
              styles.subTabUnderline,
              subTab === 'structure' && styles.subTabUnderlineActive,
            )}
            onClick={() => setTableSubTab(tab.id, 'structure')}
          >
            Structure
          </button>

          {subTab === 'structure' && tab.table ? (
            <>
              <span className={styles.vDivider} />
              <button
                type="button"
                className={cn(styles.toolActionBtn, styles.toolActionYellow)}
                onClick={() =>
                  void openEditTableModal(
                    tab.connectionId,
                    tab.database,
                    tab.table!,
                    tab.schema,
                  )
                }
              >
                <Pencil size={12} />
                <span>Edit Tabel</span>
              </button>
            </>
          ) : null}

          {subTab === 'data' ? (
            <>
              <span className={styles.vDivider} />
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
                onClick={() => requestDeleteSelectedRow(tab.id)}
              >
                <Trash2 size={12} />
                <span>Delete Row</span>
              </button>
              {result && result.rows.length > 0 ? (
                <button
                  type="button"
                  className={styles.toolActionBtn}
                  title="Ekspor halaman ini ke CSV"
                  onClick={() =>
                    downloadCsv(tab.table ?? 'data', result.columns, result.rows)
                  }
                >
                  <Download size={12} />
                  <span>CSV</span>
                </button>
              ) : null}
            </>
          ) : null}
        </div>

        <div className={styles.toolbarGroup}>
          {subTab === 'data' && result && result.rows.length > 0 ? (
            <div className={styles.filterBox}>
              <Search size={12} className={styles.filterIcon} />
              <input
                type="text"
                className={styles.filterInput}
                placeholder="Filter baris..."
                aria-label="Filter baris tabel"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
            </div>
          ) : null}
          {result ? (
            <span className={styles.rowCountMeta}>
              {displayedRows.length} rows
            </span>
          ) : null}
          <button
            type="button"
            className={styles.iconBtn}
            title="Refresh"
            aria-label="Refresh"
            onClick={() => void loadTableTabPage(tab.id, page)}
          >
            <RefreshCw size={13} />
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
                  <th className={styles.rowNumCol}>#</th>
                  {result.columns.map((col, colIdx) => (
                    <th
                      key={col}
                      className={styles.sortableTh}
                      onClick={() => handleSort(colIdx)}
                    >
                      <span className={styles.thInner}>
                        <span>{col}</span>
                        {sortColIdx === colIdx ? (
                          sortDir === 'asc' ? (
                            <ArrowUp size={11} />
                          ) : (
                            <ArrowDown size={11} />
                          )
                        ) : null}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {displayedRows.length === 0 ? (
                  <tr>
                    <td colSpan={result.columns.length + 1}>
                      <span className={styles.nullBadge}>
                        Belum ada baris data yang cocok.
                      </span>
                    </td>
                  </tr>
                ) : (
                  displayedRows.map(({ cells, originalIdx }, displayIdx) => (
                    <tr
                      key={originalIdx}
                      className={cn(
                        styles.dataRow,
                        tab.selectedRowIndex === originalIdx &&
                          styles.dataRowSelected,
                      )}
                      onClick={() =>
                        setSelectedRowIndex(
                          tab.id,
                          tab.selectedRowIndex === originalIdx
                            ? null
                            : originalIdx,
                        )
                      }
                    >
                      <td className={styles.rowNumCell}>
                        {(page - 1) * pageLimit + displayIdx + 1}
                      </td>
                      {cells.map((cell, cellIdx) => (
                        <td
                          key={cellIdx}
                          title="Klik dua kali untuk melihat nilai penuh"
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            openCellPreview(
                              result.columns[cellIdx] ?? `Kolom ${cellIdx + 1}`,
                              cell === null || cell === undefined
                                ? 'NULL'
                                : String(cell),
                            );
                          }}
                        >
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

function SqlDiagnosticCard({
  diag,
  onJump,
  onApplyFix,
}: {
  diag: SqlDiagnostic;
  onJump: (line: number, column: number) => void;
  onApplyFix: (replacementSql: string) => void;
}) {
  const isWarning = diag.severity === 'warning';
  return (
    <div
      className={cn(
        styles.sqlDiagCard,
        isWarning ? styles.sqlDiagWarning : styles.sqlDiagError,
      )}
      role={isWarning ? 'status' : 'alert'}
    >
      <div className={styles.sqlDiagHeader}>
        <div className={styles.sqlDiagTitleGroup}>
          {isWarning ? (
            <AlertTriangle size={15} className={styles.sqlDiagWarnIcon} />
          ) : (
            <AlertCircle size={15} className={styles.sqlDiagErrIcon} />
          )}
          <span className={styles.sqlDiagCategory}>{diag.category}</span>
          <strong className={styles.sqlDiagTitle}>{diag.title}</strong>
        </div>
        <button
          type="button"
          className={styles.sqlDiagLocBtn}
          title="Lompat ke posisi error di SQL Editor"
          onClick={() => onJump(diag.startLine, diag.startColumn)}
        >
          Baris {diag.startLine}, Kolom {diag.startColumn}
        </button>
      </div>

      <p className={styles.sqlDiagMessage}>{diag.message}</p>

      <div className={styles.sqlDiagSuggestionBox}>
        <Lightbulb size={13} className={styles.sqlDiagBulbIcon} />
        <div className={styles.sqlDiagSuggestionContent}>
          <span className={styles.sqlDiagSuggestionLabel}>Saran Perbaikan: </span>
          <span>{diag.suggestion}</span>
        </div>
      </div>

      {diag.exampleSql ? (
        <pre className={styles.sqlDiagExample}>{diag.exampleSql}</pre>
      ) : null}

      {diag.quickFix ? (
        <div className={styles.sqlDiagActions}>
          <button
            type="button"
            className={styles.sqlDiagQuickFixBtn}
            onClick={() => onApplyFix(diag.quickFix!.replacementSql)}
          >
            <Wand2 size={12} />
            <span>Terapkan Perbaikan: {diag.quickFix.label}</span>
          </button>
        </div>
      ) : null}

      {diag.rawError ? (
        <div className={styles.sqlDiagRaw}>
          <span className={styles.sqlDiagRawLabel}>Detail asli engine:</span>{' '}
          <code>{diag.rawError}</code>
        </div>
      ) : null}
    </div>
  );
}

function SqlEditorTabView({ tab }: { tab: DbTab }) {
  const connections = useDatabaseStore((s) => s.connections);
  const tablesByKey = useDatabaseStore((s) => s.tablesByKey);
  const columnsByTableKey = useDatabaseStore((s) => s.columnsByTableKey);
  const updateSqlText = useDatabaseStore((s) => s.updateSqlText);
  const runSqlEditorTab = useDatabaseStore((s) => s.runSqlEditorTab);
  const openCellPreview = useDatabaseStore((s) => s.openCellPreview);

  const [focusLocation, setFocusLocation] = useState<{
    line: number;
    column: number;
    nonce: number;
  } | null>(null);

  const sql = tab.sqlText ?? '';

  const schemaCtx = useMemo<SqlSchemaContext>(() => {
    const engine =
      connections.find((c) => c.id === tab.connectionId)?.engine ?? 'sqlite';
    const tables =
      tablesByKey[tableKey(tab.connectionId, tab.database, tab.schema)] ?? [];
    const columnsByTable: Record<string, string[]> = {};
    const prefix = `${tab.connectionId}::${tab.database}::${tab.schema ?? ''}::`;
    for (const [k, list] of Object.entries(columnsByTableKey)) {
      if (k.startsWith(prefix)) {
        const tblName = k.slice(prefix.length);
        columnsByTable[tblName.toLowerCase()] = list.map((c) => c.name);
      }
    }
    return { engine, tables, columnsByTable };
  }, [
    connections,
    tab.connectionId,
    tab.database,
    tab.schema,
    tablesByKey,
    columnsByTableKey,
  ]);

  // Diagnostics ONLY run & appear after the user presses Run (never while typing).
  const isShowingRunResult =
    tab.lastExecutedSql != null && tab.lastExecutedSql === sql;

  const runStaticDiagnostics = useMemo(
    () => (isShowingRunResult ? analyzeSqlQuery(sql, schemaCtx) : []),
    [isShowingRunResult, sql, schemaCtx],
  );

  const runtimeDiagnostic = useMemo(
    () =>
      isShowingRunResult && tab.error
        ? diagnoseRuntimeSqlError(tab.error, sql, schemaCtx)
        : null,
    [isShowingRunResult, tab.error, sql, schemaCtx],
  );

  const postRunWarnings = useMemo(
    () =>
      isShowingRunResult && !tab.error
        ? runStaticDiagnostics.filter((d) => d.severity === 'warning')
        : [],
    [isShowingRunResult, tab.error, runStaticDiagnostics],
  );

  const editorDiagnostics = useMemo(() => {
    if (!isShowingRunResult) return [];
    if (runtimeDiagnostic) {
      const others = runStaticDiagnostics.filter(
        (d) =>
          d.title !== runtimeDiagnostic.title ||
          d.startLine !== runtimeDiagnostic.startLine,
      );
      return [runtimeDiagnostic, ...others];
    }
    return postRunWarnings;
  }, [
    isShowingRunResult,
    runtimeDiagnostic,
    runStaticDiagnostics,
    postRunWarnings,
  ]);

  const displayedErrorCount = editorDiagnostics.filter(
    (d) => d.severity === 'error',
  ).length;
  const displayedWarnCount = editorDiagnostics.filter(
    (d) => d.severity === 'warning',
  ).length;

  const suggestions = useMemo(() => {
    const cols = new Set<string>();
    for (const list of Object.values(schemaCtx.columnsByTable)) {
      for (const c of list) cols.add(c);
    }
    const pool = [...schemaCtx.tables, ...Array.from(cols), ...SQL_KEYWORDS];
    const lastWordMatch = /([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(sql);
    const token = lastWordMatch?.[1]?.toLowerCase() ?? '';
    if (!token) return pool.slice(0, 8);
    return pool
      .filter((item) => item.toLowerCase().startsWith(token) && item.toLowerCase() !== token)
      .slice(0, 8);
  }, [sql, schemaCtx]);

  const applySuggestion = (suggestion: string) => {
    const replaced = sql.replace(/([a-zA-Z_][a-zA-Z0-9_]*)$/, suggestion);
    updateSqlText(
      tab.id,
      replaced === sql ? `${sql}${sql.endsWith(' ') || !sql ? '' : ' '}${suggestion} ` : `${replaced} `,
    );
  };

  const handleJump = (line: number, column: number) => {
    setFocusLocation({ line, column, nonce: Date.now() });
  };

  const handleApplyFix = (replacementSql: string) => {
    updateSqlText(tab.id, replacementSql);
  };

  const result = tab.queryResult;

  return (
    <>
      <div className={styles.sqlHeaderBar}>
        <div className={styles.toolbarGroup}>
          <Code2 size={14} className={styles.connIcon} />
          <span className={styles.sqlTitle}>SQL Editor</span>
          <span className={styles.rowCountMeta}>
            ({tab.database || 'default'} • {schemaCtx.engine.toUpperCase()})
          </span>
          {displayedErrorCount > 0 ? (
            <button
              type="button"
              className={styles.sqlStatusErrPill}
              onClick={() => {
                const firstErr = editorDiagnostics.find(
                  (d) => d.severity === 'error',
                );
                if (firstErr) handleJump(firstErr.startLine, firstErr.startColumn);
              }}
            >
              <AlertCircle size={11} />
              <span>{displayedErrorCount} Error</span>
            </button>
          ) : null}
          {displayedWarnCount > 0 ? (
            <button
              type="button"
              className={styles.sqlStatusWarnPill}
              onClick={() => {
                const firstWarn = editorDiagnostics.find(
                  (d) => d.severity === 'warning',
                );
                if (firstWarn) handleJump(firstWarn.startLine, firstWarn.startColumn);
              }}
            >
              <AlertTriangle size={11} />
              <span>{displayedWarnCount} Peringatan</span>
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className={styles.runSqlBtn}
          disabled={tab.isLoading || !sql.trim()}
          onClick={() => void runSqlEditorTab(tab.id)}
        >
          <Play size={12} />
          <span>{tab.isLoading ? 'Running...' : 'Run'}</span>
        </button>
      </div>

      <div className={styles.sqlEditorTop}>
        <div className={styles.sqlMonacoWrap}>
          <Suspense
            fallback={
              <textarea
                className={styles.sqlTextarea}
                aria-label="SQL Editor"
                placeholder="Tulis query SQL di sini... (Ctrl/Cmd+Enter untuk Run)"
                spellCheck={false}
                value={sql}
                onChange={(e) => updateSqlText(tab.id, e.target.value)}
              />
            }
          >
            <SqlMonacoPane
              tabId={tab.id}
              value={sql}
              diagnostics={editorDiagnostics}
              focusLocation={focusLocation}
              onChange={(next) => updateSqlText(tab.id, next)}
              onRun={() => void runSqlEditorTab(tab.id)}
            />
          </Suspense>
        </div>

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

      <div className={styles.sqlAccentDivider} />

      {runtimeDiagnostic ? (
        <div className={styles.sqlDiagList}>
          <SqlDiagnosticCard
            diag={runtimeDiagnostic}
            onJump={handleJump}
            onApplyFix={handleApplyFix}
          />
          {runStaticDiagnostics
            .filter(
              (d) =>
                d.title !== runtimeDiagnostic.title ||
                d.startLine !== runtimeDiagnostic.startLine,
            )
            .slice(0, 3)
            .map((d) => (
              <SqlDiagnosticCard
                key={d.id}
                diag={d}
                onJump={handleJump}
                onApplyFix={handleApplyFix}
              />
            ))}
        </div>
      ) : result ? (
        result.isResultSet ? (
          <>
            {postRunWarnings.length > 0 ? (
              <div className={styles.sqlDiagCompactStrip}>
                <SqlDiagnosticCard
                  diag={postRunWarnings[0]!}
                  onJump={handleJump}
                  onApplyFix={handleApplyFix}
                />
              </div>
            ) : null}
            <div className={styles.resultMetaBar}>
              <Table2 size={13} />
              <span>
                {result.rows.length} rows × {result.columns.length} columns ({result.durationMs} ms)
                {result.hasMore ? ' • dibatasi limit tampilan' : ''}
              </span>
            </div>
            <div className={styles.gridWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th className={styles.rowNumCol}>#</th>
                    {result.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, idx) => (
                    <tr key={idx}>
                      <td className={styles.rowNumCell}>{idx + 1}</td>
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          onDoubleClick={() =>
                            openCellPreview(
                              result.columns[ci] ?? `Kolom ${ci + 1}`,
                              cell === null || cell === undefined
                                ? 'NULL'
                                : String(cell),
                            )
                          }
                        >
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
          <div className={styles.sqlSuccessPane}>
            <CheckCircle2 size={28} />
            <span>
              Query executed successfully • Affected rows: {result.affectedRows} ({result.durationMs} ms)
            </span>
          </div>
        )
      ) : (
        <div className={styles.emptyWorkspace}>
          <Terminal size={28} />
          <span>Tulis query SQL dan tekan Run (Ctrl/Cmd+Enter)</span>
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
  const openDatabaseInfoTab = useDatabaseStore((s) => s.openDatabaseInfoTab);

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <Info size={14} className={styles.connIcon} />
          <span className={styles.infoHeaderTitle}>
            Info: {tab.schema ? `${tab.database}.${tab.schema}` : tab.database}
          </span>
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

        <button
          type="button"
          className={styles.iconBtn}
          title="Refresh Info"
          aria-label="Refresh Info"
          onClick={() =>
            void openDatabaseInfoTab(tab.connectionId, tab.database, tab.schema)
          }
        >
          <RefreshCw size={13} />
        </button>
      </div>

      <div className={styles.infoPage}>
        {tables.length === 0 ? (
          <div className={styles.emptyWorkspace}>
            Belum ada tabel di database ini. Klik &quot;Buat Tabel&quot; untuk mulai.
          </div>
        ) : (
          <div className={styles.infoList}>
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
                <span className={styles.tableCardLeft}>
                  <Table2 size={15} className={styles.tableIcon} />
                  <span>{tbl}</span>
                </span>
                <ChevronRight size={14} className={styles.cardArrow} />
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
        <span className={styles.infoHeaderTitle}>
          Query History ({queryHistory.length})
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
              <pre className={styles.historySql}>{item.sql}</pre>
              <div className={styles.historyMeta}>
                <span>
                  Executed: {formatRelativeTime(item.timestamp)} | Connection:{' '}
                  {item.connectionName}
                  {item.database ? ` | DB: ${item.database}` : ''}
                </span>
                <span>{item.durationMs} ms</span>
              </div>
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
  const openEditTableModal = useDatabaseStore((s) => s.openEditTableModal);

  switch (tab.kind) {
    case 'table-data':
      return <TableDataTabView tab={tab} />;
    case 'table-structure':
      return (
        <>
          <div className={styles.toolbar}>
            <div className={styles.toolbarGroup}>
              <span className={styles.infoHeaderTitle}>
                Struktur Tabel: {tab.table}
              </span>
              {tab.table ? (
                <button
                  type="button"
                  className={cn(styles.toolActionBtn, styles.toolActionYellow)}
                  onClick={() =>
                    void openEditTableModal(
                      tab.connectionId,
                      tab.database,
                      tab.table!,
                      tab.schema,
                    )
                  }
                >
                  <Pencil size={12} />
                  <span>Edit Tabel</span>
                </button>
              ) : null}
            </div>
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
