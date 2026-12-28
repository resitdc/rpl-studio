import { Fragment } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Code2,
  File as FileIcon,
  ReplaceAll,
} from 'lucide-react';
import { getFileIconSrc } from '@/utils/file-icon';
import { useSearchStore } from '../store/search-store';
import styles from './SearchPanel.module.scss';

function renderHighlightedLine(lineText: string, query: string) {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return lineText;

  const lowerLine = lineText.toLowerCase();
  const lowerQuery = trimmedQuery.toLowerCase();
  const parts: Array<{ text: string; highlight: boolean }> = [];

  let cursor = 0;
  let matchIdx = lowerLine.indexOf(lowerQuery, cursor);
  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push({ text: lineText.slice(cursor, matchIdx), highlight: false });
    }
    parts.push({
      text: lineText.slice(matchIdx, matchIdx + trimmedQuery.length),
      highlight: true,
    });
    cursor = matchIdx + trimmedQuery.length;
    matchIdx = lowerLine.indexOf(lowerQuery, cursor);
  }
  if (cursor < lineText.length) {
    parts.push({ text: lineText.slice(cursor), highlight: false });
  }

  return parts.map((part, idx) =>
    part.highlight ? (
      <mark key={idx} className={styles.highlight}>
        {part.text}
      </mark>
    ) : (
      <Fragment key={idx}>{part.text}</Fragment>
    ),
  );
}

export function SearchPanel() {
  const rootPath = useSearchStore((s) => s.rootPath);
  const query = useSearchStore((s) => s.query);
  const replacement = useSearchStore((s) => s.replacement);
  const showReplace = useSearchStore((s) => s.showReplace);
  const results = useSearchStore((s) => s.results);
  const totalMatches = useSearchStore((s) => s.totalMatches);
  const truncated = useSearchStore((s) => s.truncated);
  const collapsedFiles = useSearchStore((s) => s.collapsedFiles);
  const isSearching = useSearchStore((s) => s.isSearching);
  const isReplacing = useSearchStore((s) => s.isReplacing);
  const toastMessage = useSearchStore((s) => s.toastMessage);
  const errorMessage = useSearchStore((s) => s.errorMessage);

  const setQuery = useSearchStore((s) => s.setQuery);
  const setReplacement = useSearchStore((s) => s.setReplacement);
  const toggleShowReplace = useSearchStore((s) => s.toggleShowReplace);
  const toggleFileCollapsed = useSearchStore((s) => s.toggleFileCollapsed);
  const runSearch = useSearchStore((s) => s.runSearch);
  const runReplaceAll = useSearchStore((s) => s.runReplaceAll);
  const openMatch = useSearchStore((s) => s.openMatch);
  const clearError = useSearchStore((s) => s.clearError);

  const hasQuery = query.trim().length > 0;

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.headerTitle}>SEARCH</span>
      </div>

      <div className={styles.inputsArea}>
        <div className={styles.inputRow}>
          <button
            type="button"
            className={styles.chevronToggle}
            title={showReplace ? 'Sembunyikan Replace' : 'Tampilkan Replace'}
            aria-label="Toggle Replace"
            onClick={toggleShowReplace}
          >
            {showReplace ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>

          <input
            type="text"
            className={styles.input}
            placeholder="Search"
            aria-label="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void runSearch();
              }
            }}
          />
        </div>

        {showReplace ? (
          <div className={styles.replaceRow}>
            <span className={styles.replaceSpacer} />
            <input
              type="text"
              className={styles.input}
              placeholder="Replace"
              aria-label="Replace"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void runReplaceAll();
                }
              }}
            />
            <button
              type="button"
              className={styles.replaceAllBtn}
              title="Replace All"
              aria-label="Replace All"
              disabled={!hasQuery || !rootPath || isReplacing}
              onClick={() => void runReplaceAll()}
            >
              <ReplaceAll size={14} />
            </button>
          </div>
        ) : null}
      </div>

      {errorMessage ? (
        <div className={styles.errorBanner} role="alert">
          <span>{errorMessage}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            ×
          </button>
        </div>
      ) : null}

      {toastMessage ? (
        <div className={styles.toastBanner} role="status">
          {toastMessage}
        </div>
      ) : null}

      {hasQuery ? (
        <div className={styles.summary}>
          {isSearching
            ? 'Mencari...'
            : results.length === 0
              ? 'Tidak ditemukan'
              : `${totalMatches}${truncated ? '+' : ''} hasil di ${results.length} file`}
        </div>
      ) : null}

      <div className={styles.results}>
        {results.map((fileResult) => {
          const isCollapsed = Boolean(collapsedFiles[fileResult.filePath]);
          const iconSrc = getFileIconSrc(fileResult.fileName);
          const isRpl = fileResult.fileName.toLowerCase().endsWith('.rpl');

          return (
            <div key={fileResult.filePath} className={styles.fileGroup}>
              <button
                type="button"
                className={styles.fileRow}
                title={fileResult.relativePath}
                onClick={() => toggleFileCollapsed(fileResult.filePath)}
              >
                <span className={styles.fileChevron}>
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </span>
                <span className={styles.fileIcon}>
                  {isRpl ? (
                    <Code2 size={14} className={styles.rplIcon} />
                  ) : iconSrc ? (
                    <img src={iconSrc} alt="" className={styles.fileSvg} />
                  ) : (
                    <FileIcon size={14} className={styles.genericIcon} />
                  )}
                </span>
                <span className={styles.fileName}>{fileResult.fileName}</span>
                <span className={styles.badge}>{fileResult.matches.length}</span>
              </button>

              {!isCollapsed ? (
                <div className={styles.matchList}>
                  {fileResult.matches.map((match) => (
                    <button
                      key={`${fileResult.filePath}:${match.lineNumber}`}
                      type="button"
                      className={styles.matchRow}
                      onClick={() => openMatch(fileResult.filePath, match.lineNumber)}
                    >
                      <span className={styles.lineNum}>{match.lineNumber}</span>
                      <span className={styles.lineText}>
                        {renderHighlightedLine(match.lineText, query)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
