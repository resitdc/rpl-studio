import { ActivityDatabaseIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { DatabaseWorkspace } from './components/DatabaseWorkspace';
import { useDatabaseStore } from './store/database-store';

let disposers: Array<() => void> = [];

export const databaseFeature: FeatureModule = {
  id: 'database',
  name: 'Database Explorer & SQL Editor',
  workspaces: [
    {
      id: 'database.workspace',
      title: 'Database',
      icon: <ActivityDatabaseIcon size={20} />,
      order: 40,
      component: DatabaseWorkspace,
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        void useDatabaseStore.getState().setProjectPath(path);
      }),
      eventBus.on('workspace:closed', () => {
        void useDatabaseStore.getState().setProjectPath('');
      }),
      eventBus.on('settings:changed', ({ isLowEndMode }) => {
        useDatabaseStore.getState().setLowEndMode(isLowEndMode);
      }),
      eventBus.on('database:openSqliteFile', ({ path }) => {
        void useDatabaseStore.getState().registerAndOpenSqliteFile(path);
      }),
    ];
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
