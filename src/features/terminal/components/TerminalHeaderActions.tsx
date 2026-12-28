import { Copy, Trash2 } from 'lucide-react';
import { useTerminalStore } from '../store/terminal-store';
import styles from './TerminalHeaderActions.module.scss';

export function TerminalHeaderActions() {
  const copyOutput = useTerminalStore((s) => s.copyOutput);
  const clearTerminal = useTerminalStore((s) => s.clearTerminal);

  return (
    <div className={styles.actions}>
      <button
        type="button"
        className={styles.iconBtn}
        title="Copy Output"
        aria-label="Salin Output Terminal"
        onClick={() => void copyOutput()}
      >
        <Copy size={13} />
      </button>
      <button
        type="button"
        className={styles.iconBtn}
        title="Clear Terminal"
        aria-label="Bersihkan Terminal"
        onClick={clearTerminal}
      >
        <Trash2 size={13} />
      </button>
    </div>
  );
}
