import { Code2 } from 'lucide-react';
import { useEditorStore } from '../store/editor-store';
import styles from './EditorStatusBarItems.module.scss';

export function EditorLanguageStatus() {
  const languageLabel = useEditorStore((s) => {
    if (!s.activePath) return null;
    return s.tabs.find((t) => t.path === s.activePath)?.languageLabel ?? null;
  });

  return (
    <span className={styles.leftGroup}>
      <span className={styles.langItem}>
        <Code2 size={12} />
        <span>{languageLabel ?? 'RPL'}</span>
      </span>
      <span className={styles.encoding}>UTF-8</span>
    </span>
  );
}

export function EditorCursorStatus() {
  const activeTab = useEditorStore((s) =>
    s.activePath ? s.tabs.find((t) => t.path === s.activePath) ?? null : null,
  );

  if (!activeTab) {
    return <span>Ln 1, Col 1</span>;
  }

  return (
    <span className={styles.rightGroup}>
      <span>
        Ln {activeTab.cursorLine}, Col {activeTab.cursorColumn}
      </span>
      {activeTab.isModified ? <span className={styles.dirtyDot} /> : null}
    </span>
  );
}
