import { FolderTree } from 'lucide-react';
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
      icon: <FolderTree size={18} />,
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
      id: 'explorer.refresh',
      title: 'Refresh File Explorer',
      category: 'Explorer',
      handler: () => useExplorerStore.getState().refreshAll(),
    },
  ],
  onInit: () => {
    void useExplorerStore.getState().restoreLastWorkspace();
  },
};
