import { Code2 } from 'lucide-react';
import { useEditorStore } from '../store/editor-store';
import styles from './EditorStatusBarItems.module.scss';

export function EditorLanguageStatus() {
  const languageLabel = useEditorStore((s) => {
    if (!s.activePath) return null;
    return s.tabs.find((t) => t.path === s.activePath)?.languageLabel ?? null;
  });
  const isLargeFile = useEditorStore((s) => {
    if (!s.activePath) return false;
    return s.tabs.find((t) => t.path === s.activePath)?.isLargeFile ?? false;
  });

  return (
    <span className={styles.leftGroup}>
      <span className={styles.langItem}>
        <Code2 size={12} />
        <span>{languageLabel ?? 'RPL'}</span>
      </span>
      <span className={styles.encoding}>UTF-8</span>
      {isLargeFile ? (
        <span className={styles.largeBadge} title="Mode File Besar aktif (performa dioptimalkan)">
          Large File
        </span>
      ) : null}
    </span>
  );
}

export function EditorCursorStatus() {
  const hasActiveTab = useEditorStore((s) => Boolean(s.activePath));
  const isModified = useEditorStore((s) => {
    if (!s.activePath) return false;
    return s.tabs.find((t) => t.path === s.activePath)?.isModified ?? false;
  });
  const cursorLine = useEditorStore((s) => s.activeCursorLine);
  const cursorColumn = useEditorStore((s) => s.activeCursorColumn);

  if (!hasActiveTab) {
    return <span>Ln 1, Col 1</span>;
  }

  return (
    <span className={styles.rightGroup}>
      <span>
        Ln {cursorLine}, Col {cursorColumn}
      </span>
      {isModified ? <span className={styles.dirtyDot} /> : null}
    </span>
  );
}
