import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import {
  detectWebProjectType,
  startPhpServer,
  startStaticServer,
  stopLocalServerIpc,
} from '../services/server-ipc';
import type { BrowserState, LocalServerStatus } from '../types/browser.types';
import {
  BROWSER_START_URL,
  isLocalServerUrl,
  resolveBrowserUrl,
} from '../utils/url-resolver';

const EMPTY_SERVER: LocalServerStatus = {
  isRunning: false,
  kind: null,
  port: null,
  localUrl: null,
  networkUrl: null,
  rootPath: null,
};

function toRelativeWebPath(filePath: string, rootPath: string): string {
  const normFile = filePath.replace(/\\/g, '/');
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (normFile.startsWith(`${normRoot}/`)) {
    return normFile
      .slice(normRoot.length + 1)
      .split('/')
      .map(encodeURIComponent)
      .join('/');
  }
  const base = normFile.split('/').pop() ?? '';
  return encodeURIComponent(base);
}

function canonicalCompareUrl(raw: string): string {
  if (raw === BROWSER_START_URL) return raw;
  try {
    return new URL(raw).toString();
  } catch {
    return raw;
  }
}

let logCounter = 0;

export const useBrowserStore = create<BrowserState>((set, get) => ({
  currentUrl: BROWSER_START_URL,
  addressInput: '',
  history: [BROWSER_START_URL],
  historyIndex: 0,
  reloadNonce: 0,
  isLoading: false,
  deviceMode: 'desktop',
  isLiveReloadEnabled: true,

  workspaceRoot: null,
  activeEditorFile: null,
  detectedProjectType: 'none',
  preferredPort: 8000,
  isPortDialogOpen: false,
  serverStatus: EMPTY_SERVER,
  isServerBusy: false,

  isDevToolsOpen: false,
  activeDevToolsTab: 'elements',
  pageHtml: '',
  consoleLogs: [],
  networkRequests: [],
  networkFilter: 'all',
  selectedNetworkId: null,
  cookies: {},
  localStorageMap: {},

  navigate: (rawInput) => {
    const resolved = resolveBrowserUrl(rawInput);
    set((state) => {
      const nextHistory = state.history.slice(0, state.historyIndex + 1);
      const lastEntry = nextHistory[nextHistory.length - 1];
      if (!lastEntry || canonicalCompareUrl(lastEntry) !== canonicalCompareUrl(resolved)) {
        nextHistory.push(resolved);
      }
      return {
        currentUrl: resolved,
        addressInput: resolved === BROWSER_START_URL ? '' : resolved,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        isLoading: resolved !== BROWSER_START_URL,
        pageHtml: '',
        networkRequests: [],
        selectedNetworkId: null,
      };
    });
  },

  syncNativeUrl: (url) => {
    set((state) => {
      if (state.currentUrl === url && state.addressInput === url) {
        return state;
      }
      // If the native WebView merely canonicalized the current URL (e.g. added a trailing
      // slash), update the active history slot in place without duplicating or wiping forward history.
      if (canonicalCompareUrl(state.currentUrl) === canonicalCompareUrl(url)) {
        const updatedHistory = [...state.history];
        updatedHistory[state.historyIndex] = url;
        return {
          currentUrl: url,
          addressInput: url,
          history: updatedHistory,
        };
      }
      const nextHistory = state.history.slice(0, state.historyIndex + 1);
      const lastEntry = nextHistory[nextHistory.length - 1];
      if (!lastEntry || canonicalCompareUrl(lastEntry) !== canonicalCompareUrl(url)) {
        nextHistory.push(url);
      }
      return {
        currentUrl: url,
        addressInput: url,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
      };
    });
  },

  setAddressInput: (val) => set({ addressInput: val }),

  goBack: () => {
    const { history, historyIndex } = get();
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const url = history[nextIdx] ?? BROWSER_START_URL;
    set({
      historyIndex: nextIdx,
      currentUrl: url,
      addressInput: url === BROWSER_START_URL ? '' : url,
      isLoading: url !== BROWSER_START_URL,
    });
  },

  goForward: () => {
    const { history, historyIndex } = get();
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const url = history[nextIdx] ?? BROWSER_START_URL;
    set({
      historyIndex: nextIdx,
      currentUrl: url,
      addressInput: url === BROWSER_START_URL ? '' : url,
      isLoading: url !== BROWSER_START_URL,
    });
  },

  reload: () => {
    if (get().currentUrl === BROWSER_START_URL) return;
    set((s) => ({
      reloadNonce: s.reloadNonce + 1,
      isLoading: true,
    }));
  },

  setLoading: (loading) => set({ isLoading: loading }),

  setDeviceMode: (mode) => set({ deviceMode: mode }),

  toggleLiveReload: () =>
    set((s) => ({ isLiveReloadEnabled: !s.isLiveReloadEnabled })),

  handleFileSaved: () => {
    const { isLiveReloadEnabled, serverStatus, currentUrl } = get();
    if (!isLiveReloadEnabled || !serverStatus.isRunning) return;
    if (!isLocalServerUrl(currentUrl)) return;
    get().reload();
  },

  setWorkspaceRoot: async (rootPath) => {
    const prevRoot = get().workspaceRoot;
    if (!rootPath) {
      await get().stopLocalServer();
      set({
        workspaceRoot: null,
        detectedProjectType: 'none',
        activeEditorFile: null,
        currentUrl: BROWSER_START_URL,
        addressInput: '',
        history: [BROWSER_START_URL],
        historyIndex: 0,
      });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: false,
        port: null,
        detectedProjectType: 'none',
      });
      return;
    }

    if (prevRoot && prevRoot !== rootPath) {
      await get().stopLocalServer();
      set({
        currentUrl: BROWSER_START_URL,
        addressInput: '',
        history: [BROWSER_START_URL],
        historyIndex: 0,
      });
    }

    set({ workspaceRoot: rootPath });
    if (!isTauriRuntime()) return;

    try {
      const res = await detectWebProjectType(rootPath);
      set({ detectedProjectType: res.projectType });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: get().serverStatus.isRunning,
        port: get().serverStatus.port,
        detectedProjectType: res.projectType,
      });
    } catch {
      set({ detectedProjectType: 'none' });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: get().serverStatus.isRunning,
        port: get().serverStatus.port,
        detectedProjectType: 'none',
      });
    }
  },

  setActiveEditorFile: (fileName) => set({ activeEditorFile: fileName }),

  openPortDialog: () => set({ isPortDialogOpen: true }),
  closePortDialog: () => set({ isPortDialogOpen: false }),

  setPreferredPort: (port) => {
    const clamped = Math.min(65535, Math.max(1, Math.round(port)));
    set({ preferredPort: clamped });
  },

  startLocalServer: async (targetFilePath) => {
    const {
      workspaceRoot,
      preferredPort,
      detectedProjectType,
      activeEditorFile,
      serverStatus,
      isServerBusy,
    } = get();
    if (!workspaceRoot || isServerBusy) return;

    const lowerTarget = (targetFilePath ?? activeEditorFile ?? '').toLowerCase();
    const isPureHtml =
      (lowerTarget.endsWith('.html') || lowerTarget.endsWith('.htm')) &&
      detectedProjectType !== 'php-web';
    const usePhp =
      !isPureHtml &&
      (detectedProjectType === 'php-web' || lowerTarget.endsWith('.php'));

    const buildEntryUrl = (baseUrl: string): string => {
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const htmlTarget = targetFilePath ?? activeEditorFile;
      if (isPureHtml && htmlTarget) {
        const rel = toRelativeWebPath(htmlTarget, workspaceRoot);
        if (rel) return `${cleanBase}/${rel}`;
        const baseName = htmlTarget.split(/[\\/]/).pop() ?? htmlTarget;
        return `${cleanBase}/${encodeURIComponent(baseName)}`;
      }
      return baseUrl;
    };

    // If static server is already running and user plays an HTML file, jump right to it
    if (serverStatus.isRunning && serverStatus.localUrl && isPureHtml) {
      const targetUrl = buildEntryUrl(serverStatus.localUrl);
      get().navigate(targetUrl);
      eventBus.emit('browser:openUrl', { url: targetUrl });
      return;
    }

    set({ isServerBusy: true });

    try {
      const status = usePhp
        ? await startPhpServer(workspaceRoot, preferredPort)
        : await startStaticServer(workspaceRoot, preferredPort);

      set({ serverStatus: status, isServerBusy: false });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: status.isRunning,
        port: status.port,
        detectedProjectType,
      });

      if (status.localUrl) {
        const targetUrl = buildEntryUrl(status.localUrl);
        const lines = [
          '\r\n>_ Web Server berjalan di:\r\n',
          `>_ - Lokal:   ${status.localUrl}\r\n`,
          status.networkUrl ? `>_ - Network: ${status.networkUrl}\r\n` : '',
        ].join('');
        eventBus.emit('terminal:write', { text: lines, openPanel: false });
        get().navigate(targetUrl);
        eventBus.emit('browser:openUrl', { url: targetUrl });
      }
    } catch (err) {
      set({ isServerBusy: false });
      const msg = err instanceof Error ? err.message : String(err);
      eventBus.emit('terminal:write', {
        text: `\r\n>_ Error: ${msg}\r\n`,
        openPanel: true,
      });
    }
  },

  stopLocalServer: async () => {
    if (!get().serverStatus.isRunning) return;
    set({ isServerBusy: true });
    try {
      const status = await stopLocalServerIpc();
      set({ serverStatus: status, isServerBusy: false });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: status.isRunning,
        port: status.port,
        detectedProjectType: get().detectedProjectType,
      });
      eventBus.emit('terminal:write', {
        text: '\r\n>_ Server dihentikan.\r\n',
        openPanel: true,
      });
    } catch {
      set({ serverStatus: EMPTY_SERVER, isServerBusy: false });
      eventBus.emit('browser:serverStateChanged', {
        isRunning: false,
        port: null,
        detectedProjectType: get().detectedProjectType,
      });
    }
  },

  toggleDevTools: () => set((s) => ({ isDevToolsOpen: !s.isDevToolsOpen })),

  setActiveDevToolsTab: (tab) =>
    set({ activeDevToolsTab: tab, isDevToolsOpen: true }),

  setNetworkFilter: (filter) => set({ networkFilter: filter }),

  setSelectedNetworkId: (id) => set({ selectedNetworkId: id }),

  clearConsoleLogs: () => set({ consoleLogs: [] }),

  clearNetworkRequests: () =>
    set({ networkRequests: [], selectedNetworkId: null }),

  appendConsoleLog: (entry) => {
    logCounter += 1;
    const item = { id: `log-${logCounter}`, ...entry };
    set((state) => ({
      consoleLogs: [...state.consoleLogs.slice(-299), item],
    }));
  },

  // Fixes Flutter bug #1: updates Pending row in-place by id instead of duplicating!
  upsertNetworkRequest: (entry) => {
    set((state) => {
      const idx = state.networkRequests.findIndex((r) => r.id === entry.id);
      if (idx === -1) {
        return {
          networkRequests: [...state.networkRequests.slice(-299), entry],
        };
      }
      const next = [...state.networkRequests];
      next[idx] = { ...next[idx], ...entry };
      return { networkRequests: next };
    });
  },

  applyPageSnapshot: ({ html, cookies, localStorage }) => {
    set({
      pageHtml: html,
      cookies,
      localStorageMap: localStorage,
    });
  },
}));
