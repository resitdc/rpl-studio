import { create } from 'zustand';
import { eventBus } from '@/core/events';

export type PaletteMode = 'files' | 'commands';

interface PaletteState {
  isOpen: boolean;
  mode: PaletteMode;
  workspaceRoot: string;
  setWorkspaceRoot: (root: string) => void;
  openPalette: (mode: PaletteMode) => void;
  closePalette: () => void;
}

export const usePaletteStore = create<PaletteState>((set) => ({
  isOpen: false,
  mode: 'files',
  workspaceRoot: '',
  setWorkspaceRoot: (workspaceRoot) => set({ workspaceRoot }),
  openPalette: (mode) => set({ isOpen: true, mode }),
  closePalette: () => set({ isOpen: false }),
}));

eventBus.on('workspace:opened', ({ path }) => {
  usePaletteStore.setState({ workspaceRoot: path });
});

eventBus.on('workspace:closed', () => {
  usePaletteStore.setState({ workspaceRoot: '', isOpen: false });
});
