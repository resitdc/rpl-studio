import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Table2 } from 'lucide-react';
import { VirtualList } from '@/components/ui';
import type { CustomFileViewerProps } from '@/core/registry';
import { cn } from '@/utils/cn';
import { readViewerSpreadsheet } from '../services/viewers-ipc';
import type { SpreadsheetSheet } from '../types/viewers.types';
import styles from './SpreadsheetViewer.module.scss';

const ROW_HEIGHT = 28;

export function SpreadsheetViewer({ path, fileName }: CustomFileViewerProps) {
  const [sheets, setSheets] = useState<SpreadsheetSheet[] | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [filterQuery, setFilterQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    readViewerSpreadsheet(path)
      .then((res) => {
        if (cancelled) return;
        setSheets(res.sheets);
        setActiveSheetIdx(0);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const activeSheet = sheets?.[activeSheetIdx] ?? null;

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [];
    const q = filterQuery.trim().toLowerCase();
    if (!q) {
      return activeSheet.rows.map((cells, idx) => ({ rowNumber: idx + 1, cells }));
    }
    const matched: Array<{ rowNumber: number; cells: string[] }> = [];
    for (let i = 0; i < activeSheet.rows.length; i += 1) {
      const row = activeSheet.rows[i];
      if (row && row.some((c) => c.toLowerCase().includes(q))) {
        matched.push({ rowNumber: i + 1, cells: row });
      }
    }
    return matched;
  }, [activeSheet, filterQuery]);

  const getRowKey = useCallback(
    (item: { rowNumber: number }) => `${activeSheetIdx}:${item.rowNumber}`,
    [activeSheetIdx],
  );

  const renderRow = useCallback(
    (item: { rowNumber: number; cells: string[] }) => (
      <div className={styles.dataRow} role="row">
        <span className={styles.rowIndexCell}>{item.rowNumber}</span>
        {item.cells.map((cell, cIdx) => (
          <span key={cIdx} className={styles.dataCell} title={cell}>
            {cell}
          </span>
        ))}
      </div>
    ),
    [],
  );

  if (error) {
    return (
      <div className={styles.centerState} role="alert">
        <span className={styles.errorText}>Error memuat spreadsheet: {error}</span>
      </div>
    );
  }

  if (!sheets) {
    return (
      <div className={styles.centerState}>
        <span className={styles.mutedText}>Memuat spreadsheet...</span>
      </div>
    );
  }

  if (sheets.length === 0 || !activeSheet) {
    return (
      <div className={styles.centerState}>
        <span className={styles.mutedText}>Data kosong</span>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.toolbar}>
        <div className={styles.titleMeta}>
          <Table2 size={15} className={styles.titleIcon} />
          <span className={styles.fileName}>{fileName}</span>
          <span className={styles.statBadge}>
            {filteredRows.length}
            {activeSheet.truncated ? ` / ${activeSheet.totalRows}` : ''} baris ×{' '}
            {activeSheet.headers.length} kolom
          </span>
        </div>

        <div className={styles.filterBox}>
          <Search size={13} className={styles.filterIcon} />
          <input
            type="text"
            className={styles.filterInput}
            placeholder="Filter baris..."
            aria-label="Filter spreadsheet"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
        </div>
      </div>

      {sheets.length > 1 ? (
        <div className={styles.sheetTabs} role="tablist" aria-label="Sheet Tabs">
          {sheets.map((sheet, idx) => (
            <button
              key={sheet.name}
              type="button"
              role="tab"
              aria-selected={idx === activeSheetIdx}
              className={cn(
                styles.sheetTab,
                idx === activeSheetIdx && styles.sheetTabActive,
              )}
              onClick={() => {
                setActiveSheetIdx(idx);
                setFilterQuery('');
              }}
            >
              {sheet.name}
            </button>
          ))}
        </div>
      ) : null}

      {activeSheet.headers.length === 0 ? (
        <div className={styles.centerState}>
          <span className={styles.mutedText}>Sheet kosong</span>
        </div>
      ) : (
        <div className={styles.gridScrollX}>
          <div className={styles.gridInner}>
            <div className={styles.headerRow} role="row">
              <span className={styles.rowIndexHeader}>#</span>
              {activeSheet.headers.map((header, idx) => (
                <span key={idx} className={styles.headerCell} title={header}>
                  {header}
                </span>
              ))}
            </div>

            <VirtualList
              items={filteredRows}
              rowHeight={ROW_HEIGHT}
              overscan={10}
              getKey={getRowKey}
              renderRow={renderRow}
              className={styles.rowsViewport}
              role="grid"
              ariaLabel={`Data ${activeSheet.name}`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
