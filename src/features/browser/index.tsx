import { listen } from '@tauri-apps/api/event';
import { Globe } from 'lucide-react';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { BrowserWorkspace } from './components/BrowserWorkspace';
import { ServerTitleBarActions } from './components/ServerTitleBarActions';
import { hideEmbeddedBrowser } from './services/server-ipc';
import { useBrowserStore } from './store/browser-store';

let disposers: Array<() => void> = [];

export const browserFeature: FeatureModule = {
  id: 'browser',
  name: 'Built-in Browser & DevTools',
  workspaces: [
    {
      id: 'browser.workspace',
      title: 'Browser',
      icon: <Globe size={20} />,
      order: 20,
      component: BrowserWorkspace,
    },
  ],
  titleBarActions: [
    {
      id: 'browser.serverActions',
      order: 15,
      component: ServerTitleBarActions,
    },
  ],
  commands: [
    {
      id: 'browser.openUrl',
      title: 'Buka URL di Browser',
      category: 'Browser',
      handler: (url) => {
        if (typeof url === 'string') {
          useBrowserStore.getState().navigate(url);
          eventBus.emit('browser:openUrl', { url });
        }
      },
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('browser:openUrl', ({ url }) => {
        useBrowserStore.getState().navigate(url);
      }),
      eventBus.on('workspace:opened', ({ path }) => {
        void useBrowserStore.getState().setWorkspaceRoot(path);
      }),
      eventBus.on('workspace:closed', () => {
        if (isTauriRuntime()) {
          void hideEmbeddedBrowser().catch(() => {});
        }
        void useBrowserStore.getState().setWorkspaceRoot(null);
      }),
      eventBus.on('editor:activeFileChanged', ({ fileName }) => {
        useBrowserStore.getState().setActiveEditorFile(fileName);
      }),
      eventBus.on('file:saved', () => {
        useBrowserStore.getState().handleFileSaved();
      }),
    ];

    if (isTauriRuntime()) {
      void listen<string>('browser:native:url', (ev) => {
        useBrowserStore.getState().syncNativeUrl(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<boolean>('browser:native:loading', (ev) => {
        useBrowserStore.getState().setLoading(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    if (isTauriRuntime()) {
      void hideEmbeddedBrowser().catch(() => {});
    }
    void useBrowserStore.getState().stopLocalServer();
  },
};
