import { Redo2, Save, Undo2 } from 'lucide-react';
import { cn } from '@/utils/cn';
import { triggerMonacoRedo, triggerMonacoUndo } from '../services/monaco-bridge';
import { useEditorStore } from '../store/editor-store';
import styles from './EditorTitleBarActions.module.scss';

export function EditorTitleBarActions() {
  const activeTab = useEditorStore((s) =>
    s.activePath ? s.tabs.find((t) => t.path === s.activePath) ?? null : null,
  );
  const saveActiveTab = useEditorStore((s) => s.saveActiveTab);

  if (!activeTab) return null;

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
        className={cn(styles.actionBtn, activeTab.isModified && styles.saveActive)}
        title="Simpan (Ctrl/Cmd+S)"
        aria-label="Simpan"
        disabled={!activeTab.isModified}
        onClick={() => void saveActiveTab()}
      >
        <Save size={14} />
      </button>
    </div>
  );
}
