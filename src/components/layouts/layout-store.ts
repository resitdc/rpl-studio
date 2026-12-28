import { create } from 'zustand';
import { eventBus } from '@/core/events';

export type AppScreen = 'welcome' | 'project';

function extractFolderName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, '');
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized;
}

interface LayoutState {
  activeScreen: AppScreen;
  projectPath: string | null;
  projectName: string | null;
  activeSidebarId: string | null;
  activeWorkspaceId: string | null;
  activeMainViewId: string | null;
  activePanelId: string | null;
  isSidebarOpen: boolean;
  isPanelOpen: boolean;
  isExitConfirmOpen: boolean;

  enterProject: (path: string) => void;
  exitToWelcome: () => void;
  setActiveSidebar: (id: string) => void;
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
  activeWorkspaceId: null,
  activeMainViewId: null,
  activePanelId: null,
  isSidebarOpen: true,
  isPanelOpen: false,
  isExitConfirmOpen: false,

  enterProject: (path) =>
    set({
      activeScreen: 'project',
      projectPath: path,
      projectName: extractFolderName(path),
      activeWorkspaceId: null,
      activeSidebarId: 'explorer.tree',
      isSidebarOpen: true,
      isExitConfirmOpen: false,
    }),

  exitToWelcome: () => {
    set({
      activeScreen: 'welcome',
      projectPath: null,
      projectName: null,
      activeWorkspaceId: null,
      isExitConfirmOpen: false,
    });
    eventBus.emit('ui:modalVisibilityChanged', { open: false });
    eventBus.emit('workspace:closed');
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
      set({ activeWorkspaceId: id });
    }
  },

  setActiveMainView: (id) => set({ activeMainViewId: id }),

  setActivePanel: (id) => set({ activePanelId: id, isPanelOpen: true }),

  closeSidebar: () => set({ isSidebarOpen: false }),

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
  useLayoutStore.setState({ activeWorkspaceId: 'browser.workspace' });
});

eventBus.on('database:openSqliteFile', () => {
  useLayoutStore.setState({ activeWorkspaceId: 'database.workspace' });
});
