import { create } from 'zustand';
import { eventBus } from '@/core/events';

export type AppScreen = 'welcome' | 'project';

function extractFolderName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized;
}

const RIGHT_PANEL_WIDTH_KEY = 'rpl_studio_right_panel_width';
const DEFAULT_RIGHT_PANEL_WIDTH = 360;
const TERMINAL_HEIGHT_KEY = 'setting_terminal_height';
const DEFAULT_TERMINAL_HEIGHT = 170;
const MIN_TERMINAL_HEIGHT = 120;

function getMaxTerminalHeight(): number {
  if (typeof window === 'undefined') return 640;
  return Math.max(480, Math.floor(window.innerHeight * 0.72));
}

function readInitialRightPanelWidth(): number {
  try {
    const raw = localStorage.getItem(RIGHT_PANEL_WIDTH_KEY);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 280 && n <= 680) return n;
    }
  } catch {
    // ignore
  }
  return DEFAULT_RIGHT_PANEL_WIDTH;
}

function readInitialTerminalHeight(): number {
  try {
    const raw = localStorage.getItem(TERMINAL_HEIGHT_KEY);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= MIN_TERMINAL_HEIGHT && n <= 900) return n;
    }
  } catch {
    // ignore
  }
  return DEFAULT_TERMINAL_HEIGHT;
}

interface LayoutState {
  activeScreen: AppScreen;
  projectPath: string | null;
  projectName: string | null;
  activeSidebarId: string | null;
  activeRightPanelId: string | null;
  activeWorkspaceId: string | null;
  hasOpenedBrowser: boolean;
  activeMainViewId: string | null;
  activePanelId: string | null;
  isSidebarOpen: boolean;
  isRightPanelOpen: boolean;
  rightPanelWidth: number;
  terminalHeight: number;
  isPanelOpen: boolean;
  isExitConfirmOpen: boolean;
  dirtyTabCount: number;

  enterProject: (path: string) => void;
  exitToWelcome: () => void;
  saveAndExitToWelcome: () => Promise<void>;
  setActiveSidebar: (id: string) => void;
  setActiveRightPanel: (id: string) => void;
  toggleRightPanel: (id?: string) => void;
  setRightPanelOpen: (open: boolean, id?: string) => void;
  setRightPanelWidth: (width: number) => void;
  setTerminalHeight: (height: number) => void;
  setActiveWorkspace: (id: string) => void;
  setActiveMainView: (id: string) => void;
  setActivePanel: (id: string) => void;
  closeSidebar: () => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  setExitConfirmOpen: (open: boolean) => void;
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  activeScreen: 'welcome',
  projectPath: null,
  projectName: null,
  activeSidebarId: 'explorer.tree',
  activeRightPanelId: 'antigravity.panel',
  activeWorkspaceId: null,
  hasOpenedBrowser: false,
  activeMainViewId: null,
  activePanelId: null,
  isSidebarOpen: true,
  isRightPanelOpen: false,
  rightPanelWidth: readInitialRightPanelWidth(),
  terminalHeight: readInitialTerminalHeight(),
  isPanelOpen: false,
  isExitConfirmOpen: false,
  dirtyTabCount: 0,

  enterProject: (path) =>
    set({
      activeScreen: 'project',
      projectPath: path,
      projectName: extractFolderName(path),
      activeWorkspaceId: null,
      hasOpenedBrowser: false,
      activeSidebarId: 'explorer.tree',
      isSidebarOpen: true,
      isExitConfirmOpen: false,
      dirtyTabCount: 0,
    }),

  exitToWelcome: () => {
    set({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeWorkspaceId: null,
      hasOpenedBrowser: false,
      isExitConfirmOpen: false,
      dirtyTabCount: 0,
    });
    eventBus.emit('ui:modalVisibilityChanged', { open: false });
    eventBus.emit('workspace:closed');
  },

  saveAndExitToWelcome: async () => {
    const allSaved = await new Promise<boolean>((resolve) => {
      if (!eventBus.hasListeners('editor:saveAllDirty')) {
        resolve(true);
        return;
      }
      eventBus.emit('editor:saveAllDirty', { resolve });
    });
    if (allSaved) {
      get().exitToWelcome();
    }
  },

  setActiveSidebar: (id) => {
    const current = get();
    if (
      current.activeWorkspaceId === null &&
      current.activeSidebarId === id &&
      current.isSidebarOpen
    ) {
      set({ isSidebarOpen: false });
    } else {
      set({
        activeWorkspaceId: null,
        activeSidebarId: id,
        isSidebarOpen: true,
      });
    }
  },

  setActiveWorkspace: (id) => {
    const current = get();
    if (current.activeWorkspaceId === id) {
      set({ activeWorkspaceId: null });
    } else {
      set({
        activeWorkspaceId: id,
        hasOpenedBrowser: current.hasOpenedBrowser || id === 'browser.workspace',
      });
    }
  },

  setActiveMainView: (id) => set({ activeMainViewId: id }),

  setActivePanel: (id) => set({ activePanelId: id, isPanelOpen: true }),

  closeSidebar: () => set({ isSidebarOpen: false }),

  setActiveRightPanel: (id) =>
    set({ activeRightPanelId: id, isRightPanelOpen: true }),

  toggleRightPanel: (id) => {
    const current = get();
    if (id && current.activeRightPanelId !== id) {
      set({ activeRightPanelId: id, isRightPanelOpen: true });
    } else {
      set({ isRightPanelOpen: !current.isRightPanelOpen });
    }
  },

  setRightPanelOpen: (open, id) =>
    set((s) => ({
      isRightPanelOpen: open,
      activeRightPanelId: id ?? s.activeRightPanelId,
    })),

  setRightPanelWidth: (width) => {
    const clamped = Math.max(280, Math.min(680, Math.round(width)));
    set({ rightPanelWidth: clamped });
    try {
      localStorage.setItem(RIGHT_PANEL_WIDTH_KEY, String(clamped));
    } catch {
      // ignore
    }
  },

  setTerminalHeight: (height) => {
    const clamped = Math.max(
      MIN_TERMINAL_HEIGHT,
      Math.min(getMaxTerminalHeight(), Math.round(height)),
    );
    set({ terminalHeight: clamped });
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty(
        '--terminal-height',
        `${clamped}px`,
      );
    }
    try {
      localStorage.setItem(TERMINAL_HEIGHT_KEY, String(clamped));
    } catch {
      // ignore
    }
  },

  toggleSidebar: () => set((s) => ({ isSidebarOpen: !s.isSidebarOpen })),

  togglePanel: () => set((s) => ({ isPanelOpen: !s.isPanelOpen })),

  setExitConfirmOpen: (open) => {
    set({ isExitConfirmOpen: open });
    eventBus.emit('ui:modalVisibilityChanged', { open });
  },
}));

// Keep layout screen synchronized with workspace events (zero cross-feature imports).
eventBus.on('workspace:opened', ({ path }) => {
  useLayoutStore.getState().enterProject(path);
});

eventBus.on('settings:changed', ({ terminalHeight, isLowEndMode }) => {
  useLayoutStore.setState({ terminalHeight });
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--terminal-height', `${terminalHeight}px`);
    document.documentElement.dataset.lowEnd = String(isLowEndMode);
  }
});

eventBus.on('terminal:open', () => {
  useLayoutStore.setState({ isPanelOpen: true });
});

eventBus.on('terminal:toggle', () => {
  useLayoutStore.getState().togglePanel();
});

eventBus.on('terminal:write', ({ openPanel }) => {
  if (openPanel) {
    useLayoutStore.setState({ isPanelOpen: true });
  }
});

eventBus.on('browser:openUrl', () => {
  useLayoutStore.setState({
    activeWorkspaceId: 'browser.workspace',
    hasOpenedBrowser: true,
  });
});

// Keep persistent BrowserWorkspace aware of its visibility (so native child webview
// hides immediately on switch and re-shows instantaneously without reloading).
useLayoutStore.subscribe((state, prev) => {
  if (state.activeWorkspaceId === 'browser.workspace' && !state.hasOpenedBrowser) {
    useLayoutStore.setState({ hasOpenedBrowser: true });
  }
  const wasVisible =
    prev.activeScreen === 'project' && prev.activeWorkspaceId === 'browser.workspace';
  const isVisible =
    state.activeScreen === 'project' && state.activeWorkspaceId === 'browser.workspace';
  if (wasVisible !== isVisible) {
    eventBus.emit('browser:visibilityChanged', { visible: isVisible });
  }
});

eventBus.on('database:openSqliteFile', () => {
  useLayoutStore.setState({ activeWorkspaceId: 'database.workspace' });
});

eventBus.on('rightPanel:toggle', (payload) => {
  useLayoutStore.getState().toggleRightPanel(payload?.id);
});

eventBus.on('rightPanel:setOpen', ({ open, id }) => {
  useLayoutStore.getState().setRightPanelOpen(open, id);
});

eventBus.on('editor:dirtyStateChanged', ({ dirtyCount }) => {
  useLayoutStore.setState({ dirtyTabCount: dirtyCount });
});

eventBus.on('ui:requestExitConfirm', () => {
  const state = useLayoutStore.getState();
  if (state.activeScreen === 'project') {
    state.setExitConfirmOpen(true);
  }
});
