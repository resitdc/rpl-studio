import { listen } from '@tauri-apps/api/event';
import { ActivityFileIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { ExplorerSidebar } from './components/ExplorerSidebar';
import { FolderPickerModal } from './components/FolderPickerModal';
import { useExplorerStore } from './store/explorer-store';

let disposers: Array<() => void> = [];

export const explorerFeature: FeatureModule = {
  id: 'explorer',
  name: 'File Explorer',
  sidebarViews: [
    {
      id: 'explorer.tree',
      title: 'Explorer',
      icon: <ActivityFileIcon size={20} />,
      order: 0,
      component: ExplorerSidebar,
    },
  ],
  overlays: [
    {
      id: 'explorer.folderPicker',
      order: 160,
      component: FolderPickerModal,
    },
  ],
  commands: [
    {
      id: 'explorer.openFolder',
      title: 'Buka Folder Proyek',
      category: 'Explorer',
      handler: () => useExplorerStore.getState().openFolderDialog(),
    },
    {
      id: 'explorer.pickFolder',
      title: 'Pilih Folder',
      category: 'Explorer',
      handler: (title) =>
        useExplorerStore.getState().openFolderPicker({
          title: typeof title === 'string' ? title : 'Pilih Folder',
          mode: 'pick-only',
        }),
    },
    {
      id: 'explorer.openPath',
      title: 'Buka Path Proyek',
      category: 'Explorer',
      handler: (path) => {
        if (typeof path === 'string' && path.trim().length > 0) {
          return useExplorerStore.getState().setRootPath(path);
        }
      },
    },
    {
      id: 'explorer.importFiles',
      title: 'Impor File ke Proyek',
      category: 'Explorer',
      handler: () => useExplorerStore.getState().importFilesViaDialog(),
    },
    {
      id: 'explorer.refresh',
      title: 'Refresh File Explorer',
      category: 'Explorer',
      handler: () => useExplorerStore.getState().refreshAll(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        void useExplorerStore.getState().syncWorkspaceOpened(path);
      }),
      eventBus.on('workspace:closed', () => {
        useExplorerStore.getState().resetWorkspace();
        void useExplorerStore.getState().stopWatching();
      }),
      eventBus.on('settings:changed', ({ isLowEndMode }) => {
        const rootPath = useExplorerStore.getState().rootPath;
        if (isLowEndMode) {
          void useExplorerStore.getState().stopWatching();
        } else if (rootPath && isTauriRuntime()) {
          void useExplorerStore.getState().startWatching();
          void useExplorerStore.getState().refreshAll(true);
        }
      }),
    ];

    if (isTauriRuntime()) {
      void listen('fs:changed', () => {
        void useExplorerStore.getState().refreshAll(true);
      })
        .then((unlisten) => {
          disposers.push(unlisten);
        })
        .catch(() => {
          // Ignore if Tauri event API is unavailable.
        });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    void useExplorerStore.getState().stopWatching();
  },
};
