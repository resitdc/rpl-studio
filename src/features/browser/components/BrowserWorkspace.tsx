import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  RotateCw,
  Search,
} from 'lucide-react';
import rakodaBlueLogo from '@/assets/logos/rakoda-blue.svg';
import { isTauriRuntime } from '@/core/ipc';
import { useBrowserStore } from '../store/browser-store';
import type { NetworkRequestEntry } from '../types/browser.types';
import { BROWSER_START_URL } from '../utils/url-resolver';
import { DevToolsPanel } from './DevToolsPanel';
import styles from './BrowserWorkspace.module.scss';

export function BrowserWorkspace() {
  const currentUrl = useBrowserStore((s) => s.currentUrl);
  const addressInput = useBrowserStore((s) => s.addressInput);
  const history = useBrowserStore((s) => s.history);
  const historyIndex = useBrowserStore((s) => s.historyIndex);
  const reloadNonce = useBrowserStore((s) => s.reloadNonce);
  const isLoading = useBrowserStore((s) => s.isLoading);
  const serverStatus = useBrowserStore((s) => s.serverStatus);

  const navigate = useBrowserStore((s) => s.navigate);
  const setAddressInput = useBrowserStore((s) => s.setAddressInput);
  const goBack = useBrowserStore((s) => s.goBack);
  const goForward = useBrowserStore((s) => s.goForward);
  const reload = useBrowserStore((s) => s.reload);
  const setLoading = useBrowserStore((s) => s.setLoading);
  const appendConsoleLog = useBrowserStore((s) => s.appendConsoleLog);
  const upsertNetworkRequest = useBrowserStore((s) => s.upsertNetworkRequest);
  const applyPageSnapshot = useBrowserStore((s) => s.applyPageSnapshot);

  const [startQuery, setStartQuery] = useState('');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const isStartPage = currentUrl === BROWSER_START_URL;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < history.length - 1;

  const sendBridgeCommand = useCallback((command: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ source: 'rpl-studio-devtools', ...command }, '*');
  }, []);

  // Listen to live DevTools messages from locally served HTML pages
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | { source?: string; kind?: string; payload?: unknown }
        | null
        | undefined;
      if (!data || data.source !== 'rpl-devtools') return;

      if (data.kind === 'console' && data.payload && typeof data.payload === 'object') {
        const p = data.payload as { level?: string; text?: string };
        const lvl =
          p.level === 'error' || p.level === 'warn' || p.level === 'info'
            ? p.level
            : 'log';
        appendConsoleLog({ level: lvl, text: p.text ?? '' });
      } else if (data.kind === 'evalResult' && data.payload && typeof data.payload === 'object') {
        const p = data.payload as { ok?: boolean; result?: string };
        appendConsoleLog({
          level: p.ok ? 'output' : 'error',
          text: `< ${p.result ?? ''}`,
        });
      } else if (data.kind === 'network' && data.payload && typeof data.payload === 'object') {
        upsertNetworkRequest(data.payload as NetworkRequestEntry);
      } else if (data.kind === 'snapshot' && data.payload && typeof data.payload === 'object') {
        const p = data.payload as {
          html?: string;
          cookies?: Record<string, string>;
          localStorage?: Record<string, string>;
        };
        applyPageSnapshot({
          html: p.html ?? '',
          cookies: p.cookies ?? {},
          localStorage: p.localStorage ?? {},
        });
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [appendConsoleLog, applyPageSnapshot, upsertNetworkRequest]);

  const handleAddressSubmit = (e: FormEvent) => {
    e.preventDefault();
    navigate(addressInput);
  };

  const handleStartSearch = (e: FormEvent) => {
    e.preventDefault();
    if (!startQuery.trim()) return;
    navigate(startQuery);
    setStartQuery('');
  };

  const handleOpenExternal = () => {
    if (isStartPage) return;
    if (isTauriRuntime()) {
      void openUrl(currentUrl);
    } else {
      window.open(currentUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div className={styles.workspace}>
      <header className={styles.addressBar}>
        <button
          type="button"
          className={styles.navBtn}
          title="Kembali"
          aria-label="Halaman Sebelumnya"
          disabled={!canGoBack}
          onClick={goBack}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          className={styles.navBtn}
          title="Maju"
          aria-label="Halaman Berikutnya"
          disabled={!canGoForward}
          onClick={goForward}
        >
          <ArrowRight size={16} />
        </button>
        <button
          type="button"
          className={styles.navBtn}
          title="Muat Ulang"
          aria-label="Muat Ulang Halaman"
          disabled={isStartPage}
          onClick={reload}
        >
          <RotateCw size={15} />
        </button>

        <form className={styles.urlForm} onSubmit={handleAddressSubmit}>
          <input
            type="text"
            className={styles.urlInput}
            placeholder="Cari atau masukkan alamat website..."
            aria-label="Alamat website"
            value={addressInput}
            onChange={(e) => setAddressInput(e.target.value)}
          />
        </form>

        <button
          type="button"
          className={styles.navBtn}
          title="Buka di Browser Eksternal"
          aria-label="Buka di Browser Eksternal"
          disabled={isStartPage}
          onClick={handleOpenExternal}
        >
          <ExternalLink size={15} />
        </button>
      </header>

      {isLoading ? <div className={styles.loadingBar} /> : null}

      <div className={styles.viewport}>
        {isStartPage ? (
          <div className={styles.startPage}>
            <img
              src={rakodaBlueLogo}
              alt="Rakoda Logo"
              className={styles.startLogo}
            />
            <h2 className={styles.startTitle}>RPL Browser</h2>
            <p className={styles.startSubtitle}>
              Pratinjau server lokal &amp; inspeksi DevTools langsung di dalam IDE
            </p>

            <form className={styles.startSearchForm} onSubmit={handleStartSearch}>
              <Search size={16} className={styles.startSearchIcon} />
              <input
                type="text"
                className={styles.startSearchInput}
                placeholder="Cari di Google atau ketik localhost:8000..."
                aria-label="Pencarian cepat browser"
                value={startQuery}
                onChange={(e) => setStartQuery(e.target.value)}
              />
            </form>

            {serverStatus.isRunning && serverStatus.localUrl ? (
              <button
                type="button"
                className={styles.quickLocalBtn}
                onClick={() => navigate(serverStatus.localUrl!)}
              >
                <Globe size={14} />
                <span>Buka Server Lokal ({serverStatus.localUrl})</span>
              </button>
            ) : null}
          </div>
        ) : (
          <iframe
            key={`${currentUrl}#${reloadNonce}`}
            ref={iframeRef}
            src={currentUrl}
            title="RPL Browser Viewport"
            className={styles.iframe}
            onLoad={() => {
              setLoading(false);
              sendBridgeCommand({ kind: 'requestSnapshot' });
            }}
          />
        )}
      </div>

      <DevToolsPanel onSendBridgeCommand={sendBridgeCommand} />
    </div>
  );
}
