import { Redo2, Save, Undo2 } from 'lucide-react';
import { cn } from '@/utils/cn';
import { triggerMonacoRedo, triggerMonacoUndo } from '../services/monaco-bridge';
import { useEditorStore } from '../store/editor-store';
import styles from './EditorTitleBarActions.module.scss';

export function EditorTitleBarActions() {
  const hasEditableTab = useEditorStore((s) => {
    if (!s.activePath) return false;
    const tab = s.tabs.find((t) => t.path === s.activePath);
    return Boolean(tab && !tab.viewerId);
  });
  const isModified = useEditorStore((s) => {
    if (!s.activePath) return false;
    return s.tabs.find((t) => t.path === s.activePath)?.isModified ?? false;
  });
  const saveActiveTab = useEditorStore((s) => s.saveActiveTab);

  if (!hasEditableTab) return null;

  return (
    <div className={styles.actions}>
      <button
        type="button"
        className={styles.actionBtn}
        title="Undo"
        aria-label="Undo"
        onClick={triggerMonacoUndo}
      >
        <Undo2 size={14} />
      </button>
      <button
        type="button"
        className={styles.actionBtn}
        title="Redo"
        aria-label="Redo"
        onClick={triggerMonacoRedo}
      >
        <Redo2 size={14} />
      </button>
      <button
        type="button"
        className={cn(styles.actionBtn, isModified && styles.saveActive)}
        title="Simpan (Ctrl/Cmd+S)"
        aria-label="Simpan"
        disabled={!isModified}
        onClick={() => void saveActiveTab()}
      >
        <Save size={14} />
      </button>
    </div>
  );
}
