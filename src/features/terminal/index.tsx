import { listen } from '@tauri-apps/api/event';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { MobileSymbolBar } from './components/MobileSymbolBar';
import { TerminalHeaderActions } from './components/TerminalHeaderActions';
import { TerminalPanel } from './components/TerminalPanel';
import { useTerminalStore } from './store/terminal-store';
import type {
  TerminalExitPayload,
  TerminalOutputPayload,
} from './types/terminal.types';

let disposers: Array<() => void> = [];

export const terminalFeature: FeatureModule = {
  id: 'terminal',
  name: 'Integrated Terminal',
  bottomPanels: [
    {
      id: 'terminal.panel',
      title: 'TERMINAL',
      order: 0,
      component: TerminalPanel,
      headerActions: TerminalHeaderActions,
    },
  ],
  bottomAccessories: [
    {
      id: 'terminal.mobileSymbolBar',
      order: 10,
      component: MobileSymbolBar,
    },
  ],
  commands: [
    {
      id: 'terminal.toggle',
      title: 'Toggle Terminal',
      category: 'Terminal',
      shortcut: 'Ctrl+J',
      handler: () => eventBus.emit('terminal:toggle'),
    },
    {
      id: 'terminal.clear',
      title: 'Bersihkan Terminal',
      category: 'Terminal',
      handler: () => useTerminalStore.getState().clearTerminal(),
    },
    {
      id: 'terminal.copyOutput',
      title: 'Salin Output Terminal',
      category: 'Terminal',
      handler: () => useTerminalStore.getState().copyOutput(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        void useTerminalStore.getState().startForWorkspace(path);
      }),
      eventBus.on('workspace:closed', () => {
        void useTerminalStore.getState().stopSession();
      }),
      eventBus.on('terminal:write', ({ text }) => {
        useTerminalStore.getState().appendOutput(text);
      }),
      eventBus.on('terminal:clear', () => {
        useTerminalStore.getState().clearTerminal();
      }),
      eventBus.on('settings:changed', ({ terminalFontSize, isLowEndMode }) => {
        useTerminalStore
          .getState()
          .applySettings(terminalFontSize, isLowEndMode);
      }),
    ];

    if (isTauriRuntime()) {
      void listen<TerminalOutputPayload>('terminal:output', (ev) => {
        const currentSession = useTerminalStore.getState().sessionId;
        if (currentSession && ev.payload.sessionId === currentSession) {
          useTerminalStore.getState().appendOutput(ev.payload.data);
        }
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<TerminalExitPayload>('terminal:exit', (ev) => {
        const currentSession = useTerminalStore.getState().sessionId;
        if (currentSession && ev.payload.sessionId === currentSession) {
          useTerminalStore
            .getState()
            .appendOutput('\r\n[Proses terminal berakhir]\r\n');
        }
      }).then((unlisten) => {
        disposers.push(unlisten);
      });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    void useTerminalStore.getState().stopSession();
  },
};
