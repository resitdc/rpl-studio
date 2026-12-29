import { listen } from '@tauri-apps/api/event';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { RunCodeAction } from './components/RunCodeAction';
import { RuntimeDialogs } from './components/RuntimeDialogs';
import { RuntimeManagerOverlay } from './components/RuntimeManagerScreen';
import { useRuntimeStore } from './store/runtime-store';
import type { RuntimeProgressPayload } from './types/runtime.types';

let disposers: Array<() => void> = [];

export const runtimeFeature: FeatureModule = {
  id: 'runtime',
  name: 'Runtime Manager & Code Executor',
  titleBarActions: [
    {
      id: 'runtime.runAction',
      order: 20,
      component: RunCodeAction,
    },
  ],
  overlays: [
    {
      id: 'runtime.managerOverlay',
      order: 120,
      component: RuntimeManagerOverlay,
    },
    {
      id: 'runtime.dialogs',
      order: 160,
      component: RuntimeDialogs,
    },
  ],
  commands: [
    {
      id: 'runtime.openManager',
      title: 'Buka Pengelola Runtime',
      category: 'Runtime',
      handler: () => useRuntimeStore.getState().openManager(),
    },
    {
      id: 'runtime.runActiveFile',
      title: 'Jalankan File Aktif',
      category: 'Runtime',
      handler: () => useRuntimeStore.getState().runActiveFile(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('editor:activeFileChanged', ({ path, fileName }) => {
        useRuntimeStore.getState().setActiveFile(path, fileName);
      }),
      eventBus.on(
        'browser:serverStateChanged',
        ({ isRunning, port, detectedProjectType }) => {
          useRuntimeStore
            .getState()
            .setServerState(isRunning, port, detectedProjectType);
        },
      ),
      eventBus.on('workspace:closed', () => {
        useRuntimeStore.getState().setActiveFile(null, null);
        useRuntimeStore.getState().setServerState(false, null, 'none');
      }),
    ];

    if (isTauriRuntime()) {
      void listen<RuntimeProgressPayload>('runtime:progress', (ev) => {
        useRuntimeStore.getState().applyProgressEvent(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
