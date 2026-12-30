import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Monitor,
  RotateCw,
  Search,
  Smartphone,
  Tablet,
  X,
  Zap,
} from 'lucide-react';
import rakodaBlueLogo from '@/assets/logos/rakoda-blue.svg';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
import {
  hideEmbeddedBrowser,
  openNativeBrowserWindow,
  runEmbeddedBrowserAction,
  syncEmbeddedBrowser,
} from '../services/server-ipc';
import { useBrowserStore } from '../store/browser-store';
import type { NetworkRequestEntry } from '../types/browser.types';
import {
  BROWSER_START_URL,
  isLocalServerUrl,
} from '../utils/url-resolver';
import { DevToolsPanel } from './DevToolsPanel';
import styles from './BrowserWorkspace.module.scss';

export function BrowserWorkspace() {
  const currentUrl = useBrowserStore((s) => s.currentUrl);
  const addressInput = useBrowserStore((s) => s.addressInput);
  const history = useBrowserStore((s) => s.history);
  const historyIndex = useBrowserStore((s) => s.historyIndex);
  const reloadNonce = useBrowserStore((s) => s.reloadNonce);
  const isLoading = useBrowserStore((s) => s.isLoading);
  const deviceMode = useBrowserStore((s) => s.deviceMode);
  const isLiveReloadEnabled = useBrowserStore((s) => s.isLiveReloadEnabled);
  const isDevToolsOpen = useBrowserStore((s) => s.isDevToolsOpen);
  const serverStatus = useBrowserStore((s) => s.serverStatus);

  const navigate = useBrowserStore((s) => s.navigate);
  const setAddressInput = useBrowserStore((s) => s.setAddressInput);
  const syncNativeUrl = useBrowserStore((s) => s.syncNativeUrl);
  const goBack = useBrowserStore((s) => s.goBack);
  const goForward = useBrowserStore((s) => s.goForward);
  const reload = useBrowserStore((s) => s.reload);
  const setLoading = useBrowserStore((s) => s.setLoading);
  const setDeviceMode = useBrowserStore((s) => s.setDeviceMode);
  const toggleLiveReload = useBrowserStore((s) => s.toggleLiveReload);
  const appendConsoleLog = useBrowserStore((s) => s.appendConsoleLog);
  const upsertNetworkRequest = useBrowserStore((s) => s.upsertNetworkRequest);
  const applyPageSnapshot = useBrowserStore((s) => s.applyPageSnapshot);

  const [startQuery, setStartQuery] = useState('');
  const [dismissedBannerUrl, setDismissedBannerUrl] = useState<string | null>(null);
  const [isModalBlocking, setIsModalBlocking] = useState(false);
  const [isWorkspaceVisible, setIsWorkspaceVisible] = useState(true);
  const [nativeUnavailable, setNativeUnavailable] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const nativeHostRef = useRef<HTMLDivElement | null>(null);
  const lastReloadNonceRef = useRef(reloadNonce);

  const isStartPage = currentUrl === BROWSER_START_URL;
  const isLocal = isLocalServerUrl(currentUrl);
  // Use the real native child WebView (WKWebView / WebView2 / WebKitGTK) for BOTH local
  // servers (WordPress, PHP, Laravel, HTML) and external sites on Desktop so first-party
  // cookies, sessions, auth, localStorage, and Web APIs work exactly like a real browser.
  const useEmbeddedNative =
    isTauriRuntime() && !isStartPage && !nativeUnavailable;
  const showExternalHint =
    !isStartPage &&
    !isLocal &&
    !useEmbeddedNative &&
    dismissedBannerUrl !== currentUrl;
  const canGoBack = historyIndex > 0;
  const canGoForward = historyIndex < history.length - 1;

  // Hide native child webview whenever ANY modal/dialog/overlay is open in the DOM
  // (ref-counted via DOM observation so overlapping modals never prematurely re-show
  // the OS child webview) or when switching away from the persistent Browser workspace.
  useEffect(() => {
    const syncModalBlocking = () => {
      const hasModal = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"]'),
      );
      setIsModalBlocking(hasModal);
    };

    syncModalBlocking();

    const observer =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(syncModalBlocking)
        : null;
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'aria-modal'],
    });

    const offModal = eventBus.on('ui:modalVisibilityChanged', ({ open }) => {
      if (open) {
        setIsModalBlocking(true);
      } else {
        // Re-check actual DOM so closing one modal doesn't uncover another open dialog.
        window.requestAnimationFrame(syncModalBlocking);
      }
    });
    const offVisibility = eventBus.on('browser:visibilityChanged', ({ visible }) => {
      setIsWorkspaceVisible(visible);
    });
    return () => {
      observer?.disconnect();
      offModal();
      offVisibility();
    };
  }, []);

  // Sync embedded native Tauri child webview position, size, and URL for external sites
  useEffect(() => {
    if (!useEmbeddedNative || isModalBlocking || !isWorkspaceVisible) {
      if (isTauriRuntime()) {
        void hideEmbeddedBrowser().catch(() => {});
      }
      return;
    }

    const hostEl = nativeHostRef.current;
    if (!hostEl) return;

    const forceNav = lastReloadNonceRef.current !== reloadNonce;
    lastReloadNonceRef.current = reloadNonce;

    const pushBounds = (forceNavigate: boolean) => {
      const rect = hostEl.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) {
        void hideEmbeddedBrowser().catch(() => {});
        return;
      }
      void syncEmbeddedBrowser({
        url: currentUrl,
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        viewportHeight: window.innerHeight,
        forceNavigate,
      }).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        // Only fall back to iframe when native child WebView is genuinely unsupported on this platform.
        if (
          /not_supported|not supported|tidak didukung|mobile|versi desktop/i.test(
            msg,
          )
        ) {
          setNativeUnavailable(true);
        }
      });
    };

    const rafId = window.requestAnimationFrame(() => pushBounds(forceNav));

    const handleResize = () => pushBounds(false);
    window.addEventListener('resize', handleResize);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => pushBounds(false));
      observer.observe(hostEl);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [
    useEmbeddedNative,
    isModalBlocking,
    isWorkspaceVisible,
    currentUrl,
    reloadNonce,
    deviceMode,
    isDevToolsOpen,
  ]);

  // Always hide native child webview when leaving Browser workspace
  useEffect(() => {
    return () => {
      if (isTauriRuntime()) {
        void hideEmbeddedBrowser().catch(() => {});
      }
    };
  }, []);

  // Sync loading indicator & address bar from Android native WebView bridge events
  useEffect(() => {
    const handleAndroidBrowserEvent = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          type?: string;
          url?: string;
          progress?: number;
        }>
      ).detail;
      if (!detail) return;
      if (detail.type === 'started') {
        setLoading(true);
        if (detail.url) {
          syncNativeUrl(detail.url);
        }
      } else if (detail.type === 'progress') {
        if (typeof detail.progress === 'number') {
          setLoading(detail.progress < 100);
        }
        if (detail.url) {
          syncNativeUrl(detail.url);
        }
      } else if (detail.type === 'finished') {
        setLoading(false);
        if (detail.url) {
          syncNativeUrl(detail.url);
        }
      }
    };

    window.addEventListener('rpl-android-browser', handleAndroidBrowserEvent);
    return () => {
      window.removeEventListener(
        'rpl-android-browser',
        handleAndroidBrowserEvent,
      );
    };
  }, [setLoading, syncNativeUrl]);

  const sendBridgeCommand = useCallback(
    (command: Record<string, unknown>) => {
      if (useEmbeddedNative) {
        const serialized = JSON.stringify(command);
        const js = `window.__rplDevTools && window.__rplDevTools.handleCommand(${serialized})`;
        void runEmbeddedBrowserAction('eval', js).catch(() => {});
        return;
      }
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      win.postMessage({ source: 'rpl-studio-devtools', ...command }, '*');
    },
    [useEmbeddedNative],
  );

  // Listen to live DevTools messages from locally served HTML/PHP pages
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

  const handleReload = () => {
    reload();
  };

  const handleOpenExternal = () => {
    if (isStartPage) return;
    if (isTauriRuntime()) {
      void openUrl(currentUrl);
    } else {
      window.open(currentUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleOpenNativeWindow = async () => {
    if (isStartPage) return;
    try {
      await openNativeBrowserWindow(currentUrl);
    } catch {
      handleOpenExternal();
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
          title={isLoading ? 'Sedang memuat...' : 'Muat Ulang'}
          aria-label="Muat Ulang Halaman"
          disabled={isStartPage}
          onClick={handleReload}
        >
          <RotateCw
            size={15}
            className={isLoading ? styles.spinIcon : undefined}
          />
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

        <div
          className={styles.deviceGroup}
          role="group"
          aria-label="Ukuran layar pratinjau"
        >
          <button
            type="button"
            className={cn(
              styles.deviceBtn,
              deviceMode === 'desktop' && styles.deviceBtnActive,
            )}
            title="Desktop (Full)"
            aria-label="Tampilan Desktop"
            aria-pressed={deviceMode === 'desktop'}
            onClick={() => setDeviceMode('desktop')}
          >
            <Monitor size={14} />
          </button>
          <button
            type="button"
            className={cn(
              styles.deviceBtn,
              deviceMode === 'tablet' && styles.deviceBtnActive,
            )}
            title="Tablet (768px)"
            aria-label="Tampilan Tablet"
            aria-pressed={deviceMode === 'tablet'}
            onClick={() => setDeviceMode('tablet')}
          >
            <Tablet size={14} />
          </button>
          <button
            type="button"
            className={cn(
              styles.deviceBtn,
              deviceMode === 'mobile' && styles.deviceBtnActive,
            )}
            title="Mobile (375px)"
            aria-label="Tampilan Mobile"
            aria-pressed={deviceMode === 'mobile'}
            onClick={() => setDeviceMode('mobile')}
          >
            <Smartphone size={14} />
          </button>
        </div>

        <button
          type="button"
          className={cn(
            styles.navBtn,
            isLiveReloadEnabled && styles.liveReloadActive,
          )}
          title={
            isLiveReloadEnabled
              ? 'Live Reload saat Save: AKTIF'
              : 'Live Reload saat Save: NONAKTIF'
          }
          aria-label="Toggle Live Reload"
          aria-pressed={isLiveReloadEnabled}
          onClick={toggleLiveReload}
        >
          <Zap size={14} />
        </button>

        {!(
          typeof navigator !== 'undefined' &&
          /android|iphone|ipad|ipod/i.test(navigator.userAgent)
        ) ? (
          <button
            type="button"
            className={`${styles.navBtn} ${styles.nativeWindowBtn}`}
            title="Buka di Jendela Browser Native"
            aria-label="Buka di Jendela Native"
            disabled={isStartPage}
            onClick={() => void handleOpenNativeWindow()}
          >
            <AppWindow size={15} />
          </button>
        ) : null}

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

        {isLoading ? (
          <div
            className={styles.loadingBar}
            role="progressbar"
            aria-label="Memuat halaman"
          >
            <div className={styles.loadingBarFill} />
          </div>
        ) : null}
      </header>

      {showExternalHint ? (
        <div className={styles.externalBanner} role="status">
          <span className={styles.externalBannerText}>
            Beberapa situs eksternal memblokir pratinjau tertanam (X-Frame-Options). Jika blank, buka lewat Jendela Native.
          </span>
          <button
            type="button"
            className={styles.externalActionBtn}
            onClick={() => void handleOpenNativeWindow()}
          >
            Jendela Native
          </button>
          <button
            type="button"
            className={styles.externalDismissBtn}
            aria-label="Tutup informasi situs eksternal"
            onClick={() => setDismissedBannerUrl(currentUrl)}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div
        className={cn(
          styles.viewport,
          !isStartPage && deviceMode !== 'desktop' && styles.viewportFramed,
        )}
      >
        {isStartPage ? (
          <div className={styles.startPage}>
            <img
              src={rakodaBlueLogo}
              alt="Rakoda Logo"
              className={styles.startLogo}
            />
            <h2 className={styles.startTitle}>RPL Browser</h2>
            <p className={styles.startSubtitle}>
              Pratinjau server lokal &amp; jelajahi situs web langsung di dalam IDE
            </p>

            <form className={styles.startSearchForm} onSubmit={handleStartSearch}>
              <Search size={16} className={styles.startSearchIcon} />
              <input
                type="text"
                className={styles.startSearchInput}
                placeholder="Cari di Google atau ketik 127.0.0.1:8000..."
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
        ) : useEmbeddedNative ? (
          <div
            ref={nativeHostRef}
            aria-label="RPL Native Browser Viewport"
            className={cn(
              styles.iframe,
              styles.nativeHost,
              deviceMode === 'tablet' && styles.iframeTablet,
              deviceMode === 'mobile' && styles.iframeMobile,
            )}
          />
        ) : (
          <iframe
            key={`${currentUrl}#${reloadNonce}`}
            ref={iframeRef}
            src={currentUrl}
            title="RPL Browser Viewport"
            className={cn(
              styles.iframe,
              deviceMode === 'tablet' && styles.iframeTablet,
              deviceMode === 'mobile' && styles.iframeMobile,
            )}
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
