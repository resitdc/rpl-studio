import { FileCode2 } from 'lucide-react';
import type { FeatureModule } from '@/core/registry';
import { ExplorerSidebar } from './components/ExplorerSidebar';
import { useExplorerStore } from './store/explorer-store';

export const explorerFeature: FeatureModule = {
  id: 'explorer',
  name: 'File Explorer',
  sidebarViews: [
    {
      id: 'explorer.tree',
      title: 'Explorer',
      icon: <FileCode2 size={20} />,
      order: 0,
      component: ExplorerSidebar,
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
      id: 'explorer.refresh',
      title: 'Refresh File Explorer',
      category: 'Explorer',
      handler: () => useExplorerStore.getState().refreshAll(),
    },
  ],
};
