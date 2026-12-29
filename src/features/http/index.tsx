import { listen } from '@tauri-apps/api/event';
import { ActivityApiIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { HttpWorkspace } from './components/HttpWorkspace';
import { useHttpStore } from './store/http-store';
import type { WsConnectionStatus } from './types/http.types';

let disposers: Array<() => void> = [];

export const httpFeature: FeatureModule = {
  id: 'http',
  name: 'HTTP Client',
  workspaces: [
    {
      id: 'http.workspace',
      title: 'HTTP Client',
      icon: <ActivityApiIcon size={20} />,
      order: 30,
      component: HttpWorkspace,
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        void useHttpStore.getState().setProjectPath(path);
      }),
      eventBus.on('workspace:closed', () => {
        void useHttpStore.getState().setProjectPath('');
      }),
    ];

    if (isTauriRuntime()) {
      void listen<{ status: WsConnectionStatus; message?: string | null }>(
        'http:ws:status',
        (ev) => {
          useHttpStore
            .getState()
            .handleWsStatusEvent(ev.payload.status, ev.payload.message);
        },
      ).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<{ direction: 'in' | 'out'; text: string; timestamp: number }>(
        'http:ws:message',
        (ev) => {
          useHttpStore
            .getState()
            .handleWsMessageEvent(
              ev.payload.direction,
              ev.payload.text,
              ev.payload.timestamp,
            );
        },
      ).then((unlisten) => {
        disposers.push(unlisten);
      });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    void useHttpStore.getState().disconnectWs();
  },
};
