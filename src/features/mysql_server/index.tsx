import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { MysqlHomeStrip } from './components/MysqlHomeStrip';
import { MysqlServerOverlay } from './components/MysqlServerScreen';
import { MysqlStatusBarItem } from './components/MysqlStatusBarItem';
import {
  listenMysqlQueryLogIpc,
  listenMysqlStatusChangedIpc,
} from './services/mysql-server-ipc';
import { useMysqlServerStore } from './store/mysql-server-store';

let disposers: Array<() => void> = [];

export const mysqlServerFeature: FeatureModule = {
  id: 'mysql_server',
  name: 'Embedded MySQL Server',
  welcomeServices: [
    {
      id: 'mysql.homeStrip',
      order: 10,
      component: MysqlHomeStrip,
    },
  ],
  statusBarItems: [
    {
      id: 'mysql.statusBar',
      alignment: 'right',
      order: 15,
      component: MysqlStatusBarItem,
    },
  ],
  overlays: [
    {
      id: 'mysql.managerOverlay',
      order: 130,
      component: MysqlServerOverlay,
    },
  ],
  commands: [
    {
      id: 'mysql.openManager',
      title: 'Kelola MySQL Server',
      category: 'Database',
      handler: () => useMysqlServerStore.getState().openManager(),
    },
    {
      id: 'mysql.toggleServer',
      title: 'Start / Stop MySQL Server',
      category: 'Database',
      handler: () => useMysqlServerStore.getState().toggleServer(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('mysql:stateChanged', ({ enabled, running, port }) => {
        const cur = useMysqlServerStore.getState().status;
        if (cur) {
          useMysqlServerStore.getState().applyStatusEvent({
            ...cur,
            enabled,
            running,
            port,
          });
        }
        void useMysqlServerStore.getState().loadStatus(true);
      }),
    ];

    void useMysqlServerStore.getState().loadStatus();

    void listenMysqlStatusChangedIpc((status) => {
      useMysqlServerStore.getState().applyStatusEvent(status);
    }).then((unlisten) => {
      disposers.push(unlisten);
    });

    void listenMysqlQueryLogIpc((entry) => {
      useMysqlServerStore.getState().appendQueryLog(entry);
    }).then((unlisten) => {
      disposers.push(unlisten);
    });
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
