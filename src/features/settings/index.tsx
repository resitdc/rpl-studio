import { ActivitySettingsIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { SettingsOverlay, SettingsScreen } from './components/SettingsScreen';
import { useSettingsStore } from './store/settings-store';

let disposers: Array<() => void> = [];

export const settingsFeature: FeatureModule = {
  id: 'settings',
  name: 'Settings',
  workspaces: [
    {
      id: 'settings.workspace',
      title: 'Pengaturan',
      icon: <ActivitySettingsIcon size={20} />,
      order: 99,
      component: SettingsScreen,
    },
  ],
  overlays: [
    {
      id: 'settings.overlay',
      order: 100,
      component: SettingsOverlay,
    },
  ],
  commands: [
    {
      id: 'settings.open',
      title: 'Buka Pengaturan',
      category: 'Settings',
      handler: () => useSettingsStore.getState().openOverlay(),
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    useSettingsStore.getState().initSettings();
    disposers = [
      eventBus.on('identity:updated', ({ name, avatar }) => {
        useSettingsStore.getState().syncProfile(name, avatar);
      }),
      eventBus.on('settings:toggleWordWrap', () => {
        const store = useSettingsStore.getState();
        store.setWordWrap(!store.isWordWrap);
      }),
    ];
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
