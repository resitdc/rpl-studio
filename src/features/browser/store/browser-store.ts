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
      if (nextHistory[nextHistory.length - 1] !== resolved) {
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
      const nextHistory = state.history.slice(0, state.historyIndex + 1);
      if (nextHistory[nextHistory.length - 1] !== url) {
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
    if (!rootPath) {
      await get().stopLocalServer();
      set({
        workspaceRoot: null,
        detectedProjectType: 'none',
        activeEditorFile: null,
      });
      return;
    }

    set({ workspaceRoot: rootPath });
    if (!isTauriRuntime()) return;

    try {
      const res = await detectWebProjectType(rootPath);
      set({ detectedProjectType: res.projectType });
    } catch {
      set({ detectedProjectType: 'none' });
    }
  },

  setActiveEditorFile: (fileName) => set({ activeEditorFile: fileName }),

  openPortDialog: () => set({ isPortDialogOpen: true }),
  closePortDialog: () => set({ isPortDialogOpen: false }),

  setPreferredPort: (port) => {
    const clamped = Math.min(65535, Math.max(1, Math.round(port)));
    set({ preferredPort: clamped });
  },

  startLocalServer: async () => {
    const { workspaceRoot, preferredPort, detectedProjectType, activeEditorFile, isServerBusy } =
      get();
    if (!workspaceRoot || isServerBusy) return;

    set({ isServerBusy: true });
    const usePhp =
      detectedProjectType === 'php-web' ||
      Boolean(activeEditorFile?.toLowerCase().endsWith('.php'));

    try {
      const status = usePhp
        ? await startPhpServer(workspaceRoot, preferredPort)
        : await startStaticServer(workspaceRoot, preferredPort);

      set({ serverStatus: status, isServerBusy: false });

      if (status.localUrl) {
        const lines = [
          '\r\n>_ Web Server berjalan di:\r\n',
          `>_ - Lokal:   ${status.localUrl}\r\n`,
          status.networkUrl ? `>_ - Network: ${status.networkUrl}\r\n` : '',
        ].join('');
        eventBus.emit('terminal:write', { text: lines, openPanel: true });
        get().navigate(status.localUrl);
        eventBus.emit('browser:openUrl', { url: status.localUrl });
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
      eventBus.emit('terminal:write', {
        text: '\r\n>_ Server dihentikan.\r\n',
        openPanel: true,
      });
    } catch {
      set({ serverStatus: EMPTY_SERVER, isServerBusy: false });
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
