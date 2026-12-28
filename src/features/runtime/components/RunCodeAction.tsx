import { Loader2, Play } from 'lucide-react';
import { useRuntimeStore } from '../store/runtime-store';
import styles from './RunCodeAction.module.scss';

export function RunCodeAction() {
  const activeFilePath = useRuntimeStore((s) => s.activeFilePath);
  const isRunningCode = useRuntimeStore((s) => s.isRunningCode);
  const runActiveFile = useRuntimeStore((s) => s.runActiveFile);

  if (!activeFilePath) return null;

  return (
    <button
      type="button"
      className={styles.runBtn}
      title="Jalankan Kode"
      aria-label="Jalankan Kode"
      disabled={isRunningCode}
      onClick={() => void runActiveFile()}
    >
      {isRunningCode ? (
        <Loader2 size={14} className={styles.spin} />
      ) : (
        <Play size={14} />
      )}
    </button>
  );
}
