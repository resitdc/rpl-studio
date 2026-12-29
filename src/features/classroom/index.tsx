import { listen } from '@tauri-apps/api/event';
import { ActivityRoomIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import type { FeatureModule } from '@/core/registry';
import { ClassroomPanel } from './components/ClassroomPanel';
import { LiveCodeSplitPane } from './components/LiveCodeSplitPane';
import { useClassroomStore } from './store/classroom-store';
import type { ClassroomPacket, ConnectedStudent } from './types/classroom.types';

let disposers: Array<() => void> = [];

export const classroomFeature: FeatureModule = {
  id: 'classroom',
  name: 'Classroom & Live Share',
  sidebarViews: [
    {
      id: 'classroom.panel',
      title: 'Room',
      icon: <ActivityRoomIcon size={20} />,
      order: 60,
      component: ClassroomPanel,
    },
  ],
  mainSplitViews: [
    {
      id: 'classroom.liveCode',
      order: 10,
      component: LiveCodeSplitPane,
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    disposers = [
      eventBus.on('workspace:opened', ({ path }) => {
        useClassroomStore.getState().setProjectPath(path);
      }),
      eventBus.on('workspace:closed', () => {
        void useClassroomStore.getState().disconnect();
        useClassroomStore.getState().setProjectPath('');
      }),
      eventBus.on('identity:updated', (identity) => {
        useClassroomStore.getState().setIdentity(identity);
      }),
      eventBus.on('terminal:write', ({ text }) => {
        const state = useClassroomStore.getState();
        if (state.status === 'connected' && state.isHost) {
          state.broadcastTerminalOutput(text);
        }
      }),
    ];

    if (isTauriRuntime()) {
      void listen<ClassroomPacket>('classroom:event', (ev) => {
        useClassroomStore.getState().handleIncomingPacket(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<ConnectedStudent[]>('classroom:students', (ev) => {
        useClassroomStore.getState().handleStudentsUpdated(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<void>('classroom:disconnected', () => {
        useClassroomStore.getState().handleDisconnectedEvent();
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<number>('classroom:reconnecting', (ev) => {
        useClassroomStore.getState().handleReconnectingEvent(ev.payload);
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<void>('classroom:reconnected', () => {
        useClassroomStore.getState().handleReconnectedEvent();
      }).then((unlisten) => {
        disposers.push(unlisten);
      });

      void listen<{ stage: string; message: string }>(
        'classroom:tunnel-status',
        (ev) => {
          useClassroomStore
            .getState()
            .handleTunnelStatusEvent(ev.payload.stage, ev.payload.message);
        },
      ).then((unlisten) => {
        disposers.push(unlisten);
      });
    }
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
    void useClassroomStore.getState().disconnect();
  },
};
