import { ActivitySearchIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { SearchPanel } from './components/SearchPanel';
import { useSearchStore } from './store/search-store';

let disposers: Array<() => void> = [];

export const searchFeature: FeatureModule = {
  id: 'search',
  name: 'Global Search',
  sidebarViews: [
    {
      id: 'search.panel',
      title: 'Search',
      icon: <ActivitySearchIcon size={20} />,
      order: 1,
      component: SearchPanel,
    },
  ],
  commands: [
    {
      id: 'search.run',
      title: 'Cari di Workspace',
      category: 'Search',
      handler: () => useSearchStore.getState().runSearch(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        useSearchStore.getState().setRootPath(path);
      }),
      eventBus.on('workspace:closed', () => {
        useSearchStore.getState().resetAll();
      }),
    ];
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
