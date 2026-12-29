import { Loader2, Play, Square } from 'lucide-react';
import { cn } from '@/utils/cn';
import {
  isWebServerRunContext,
  useRuntimeStore,
} from '../store/runtime-store';
import styles from './RunCodeAction.module.scss';

export function RunCodeAction() {
  const activeFilePath = useRuntimeStore((s) => s.activeFilePath);
  const activeFileName = useRuntimeStore((s) => s.activeFileName);
  const serverIsRunning = useRuntimeStore((s) => s.serverIsRunning);
  const serverPort = useRuntimeStore((s) => s.serverPort);
  const detectedWebProjectType = useRuntimeStore(
    (s) => s.detectedWebProjectType,
  );
  const isRunningCode = useRuntimeStore((s) => s.isRunningCode);
  const runActiveFile = useRuntimeStore((s) => s.runActiveFile);

  if (!activeFilePath) return null;

  const isWebContext = isWebServerRunContext(
    activeFileName,
    detectedWebProjectType,
  );
  const showStop = isWebContext && serverIsRunning;

  return (
    <button
      type="button"
      className={cn(styles.runBtn, showStop && styles.stopBtn)}
      title={
        showStop
          ? `Hentikan Web Server (:${serverPort ?? ''})`
          : isWebContext
            ? 'Jalankan Web Server'
            : 'Jalankan Kode'
      }
      aria-label={showStop ? 'Hentikan Web Server' : 'Jalankan Kode'}
      disabled={isRunningCode}
      onClick={() => void runActiveFile()}
    >
      {isRunningCode ? (
        <Loader2 size={14} className={styles.spin} />
      ) : showStop ? (
        <Square size={12} />
      ) : (
        <Play size={14} />
      )}
    </button>
  );
}
