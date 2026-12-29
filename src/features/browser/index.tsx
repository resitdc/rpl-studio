import { listen } from '@tauri-apps/api/event';
import { ActivityBrowserIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { BrowserWorkspace } from './components/BrowserWorkspace';
import { ServerTitleBarActions } from './components/ServerTitleBarActions';
import { hideEmbeddedBrowser } from './services/server-ipc';
import { useBrowserStore } from './store/browser-store';
import type { NetworkRequestEntry } from './types/browser.types';

let disposers: Array<() => void> = [];

export const browserFeature: FeatureModule = {
  id: 'browser',
  name: 'Built-in Browser & DevTools',
  workspaces: [
    {
      id: 'browser.workspace',
      title: 'Browser',
      icon: <ActivityBrowserIcon size={20} />,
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
      eventBus.on('browser:runWebServer', ({ filePath }) => {
        void useBrowserStore.getState().startLocalServer(filePath);
      }),
      eventBus.on('browser:stopWebServer', () => {
        void useBrowserStore.getState().stopLocalServer();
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
      eventBus.on('editor:activeFileChanged', ({ path, fileName }) => {
        useBrowserStore.getState().setActiveEditorFile(path ?? fileName);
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

      void listen<{ kind?: string; payload?: unknown }>(
        'browser:native:devtools',
        (ev) => {
          const data = ev.payload;
          if (!data || !data.kind || !data.payload || typeof data.payload !== 'object') {
            return;
          }
          const store = useBrowserStore.getState();
          if (data.kind === 'console') {
            const p = data.payload as { level?: string; text?: string };
            const lvl =
              p.level === 'error' || p.level === 'warn' || p.level === 'info'
                ? p.level
                : 'log';
            store.appendConsoleLog({ level: lvl, text: p.text ?? '' });
          } else if (data.kind === 'evalResult') {
            const p = data.payload as { ok?: boolean; result?: string };
            store.appendConsoleLog({
              level: p.ok ? 'output' : 'error',
              text: `< ${p.result ?? ''}`,
            });
          } else if (data.kind === 'network') {
            store.upsertNetworkRequest(data.payload as NetworkRequestEntry);
          } else if (data.kind === 'snapshot') {
            const p = data.payload as {
              html?: string;
              cookies?: Record<string, string>;
              localStorage?: Record<string, string>;
            };
            store.applyPageSnapshot({
              html: p.html ?? '',
              cookies: p.cookies ?? {},
              localStorage: p.localStorage ?? {},
            });
          }
        },
      ).then((unlisten) => {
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
