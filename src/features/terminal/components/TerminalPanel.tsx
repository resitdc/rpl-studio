import { lazy, Suspense, useEffect, useRef, type FormEvent } from 'react';
import { Globe, RotateCw, X } from 'lucide-react';
import { useTerminalStore } from '../store/terminal-store';
import styles from './TerminalPanel.module.scss';

// Lazy-load xterm.js so Welcome Screen pays zero terminal bundle cost.
const XtermPane = lazy(() => import('./XtermPane'));

export function TerminalPanel() {
  const mode = useTerminalStore((s) => s.mode);
  const fontSize = useTerminalStore((s) => s.fontSize);
  const isLowEndMode = useTerminalStore((s) => s.isLowEndMode);
  const hasExited = useTerminalStore((s) => s.hasExited);
  const errorMessage = useTerminalStore((s) => s.errorMessage);
  const consoleLines = useTerminalStore((s) => s.consoleLines);
  const consoleInput = useTerminalStore((s) => s.consoleInput);
  const detectedServerUrl = useTerminalStore((s) => s.detectedServerUrl);
  const toastMessage = useTerminalStore((s) => s.toastMessage);

  const setConsoleInput = useTerminalStore((s) => s.setConsoleInput);
  const submitConsoleCommand = useTerminalStore((s) => s.submitConsoleCommand);
  const setTerminalFocused = useTerminalStore((s) => s.setTerminalFocused);
  const restartSession = useTerminalStore((s) => s.restartSession);
  const openDetectedServerInBrowser = useTerminalStore(
    (s) => s.openDetectedServerInBrowser,
  );
  const dismissDetectedServer = useTerminalStore((s) => s.dismissDetectedServer);

  const consoleScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (mode !== 'pty' && consoleScrollRef.current) {
      consoleScrollRef.current.scrollTop = consoleScrollRef.current.scrollHeight;
    }
  }, [consoleLines, mode]);

  const handleConsoleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitConsoleCommand();
  };

  return (
    <div className={styles.container}>
      {mode === 'pty' ? (
        <Suspense
          fallback={<div className={styles.loadingState}>Memuat terminal...</div>}
        >
          <XtermPane fontSize={fontSize} isLowEndMode={isLowEndMode} />
        </Suspense>
      ) : (
        <div
          className={styles.consoleMode}
          onFocus={() => setTerminalFocused(true)}
          onBlur={() => setTerminalFocused(false)}
        >
          <div ref={consoleScrollRef} className={styles.consoleOutput}>
            {consoleLines.map((line, idx) => (
              <div
                key={idx}
                className={
                  line.startsWith('>_') ? styles.consolePromptLine : styles.consoleLine
                }
              >
                {line || '\u00A0'}
              </div>
            ))}
          </div>

          <form className={styles.consoleForm} onSubmit={handleConsoleSubmit}>
            <span className={styles.promptPrefix}>&gt;_</span>
            <input
              type="text"
              className={styles.consoleInput}
              placeholder="Ketik perintah (mis. help, ls, rpl main.rpl)..."
              aria-label="Perintah terminal"
              value={consoleInput}
              onChange={(e) => setConsoleInput(e.target.value)}
            />
          </form>
        </div>
      )}

      {hasExited ? (
        <div className={styles.serverBanner} role="status">
          <RotateCw size={14} className={styles.serverIcon} />
          <span className={styles.serverText}>
            Sesi shell telah berakhir.
          </span>
          <button
            type="button"
            className={styles.openBrowserBtn}
            onClick={() => void restartSession()}
          >
            MULAI ULANG
          </button>
        </div>
      ) : errorMessage && mode === 'pty' ? (
        <div className={styles.serverBanner} role="alert">
          <span className={styles.serverText}>{errorMessage}</span>
          <button
            type="button"
            className={styles.openBrowserBtn}
            onClick={() => void restartSession()}
          >
            COBA LAGI
          </button>
        </div>
      ) : null}

      {detectedServerUrl ? (
        <div className={styles.serverBanner} role="status">
          <Globe size={14} className={styles.serverIcon} />
          <span className={styles.serverText}>
            Web Server terdeteksi berjalan di <strong>{detectedServerUrl}</strong>
          </span>
          <button
            type="button"
            className={styles.openBrowserBtn}
            onClick={openDetectedServerInBrowser}
          >
            BUKA BROWSER
          </button>
          <button
            type="button"
            className={styles.dismissBtn}
            aria-label="Tutup notifikasi server"
            onClick={dismissDetectedServer}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {toastMessage ? (
        <div className={styles.toast} role="status">
          {toastMessage}
        </div>
      ) : null}
    </div>
  );
}
