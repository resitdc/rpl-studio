import { Globe } from 'lucide-react';
import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { BrowserWorkspace } from './components/BrowserWorkspace';
import { ServerTitleBarActions } from './components/ServerTitleBarActions';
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
        void useBrowserStore.getState().setWorkspaceRoot(null);
      }),
      eventBus.on('editor:activeFileChanged', ({ fileName }) => {
        useBrowserStore.getState().setActiveEditorFile(fileName);
      }),
      eventBus.on('file:saved', () => {
        useBrowserStore.getState().handleFileSaved();
      }),
    ];
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    void useBrowserStore.getState().stopLocalServer();
  },
};
