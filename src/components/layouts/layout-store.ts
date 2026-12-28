import { create } from 'zustand';

interface LayoutState {
  activeSidebarId: string | null;
  activeMainViewId: string | null;
  activePanelId: string | null;
  isSidebarOpen: boolean;
  isPanelOpen: boolean;
  setActiveSidebar: (id: string) => void;
  setActiveMainView: (id: string) => void;
  setActivePanel: (id: string) => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  activeSidebarId: 'explorer.tree',
  activeMainViewId: null,
  activePanelId: null,
  isSidebarOpen: true,
  isPanelOpen: false,

  setActiveSidebar: (id) => {
    const current = get();
    if (current.activeSidebarId === id && current.isSidebarOpen) {
      set({ isSidebarOpen: false });
    } else {
      set({ activeSidebarId: id, isSidebarOpen: true });
    }
  },

  setActiveMainView: (id) => set({ activeMainViewId: id }),

  setActivePanel: (id) => set({ activePanelId: id, isPanelOpen: true }),

  toggleSidebar: () => set((s) => ({ isSidebarOpen: !s.isSidebarOpen })),

  togglePanel: () => set((s) => ({ isPanelOpen: !s.isPanelOpen })),
}));
