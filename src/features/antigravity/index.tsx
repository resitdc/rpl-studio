import { AntigravityIcon } from '@/components/ui';
import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import { AntigravityPanel } from './components/AntigravityPanel';

export const antigravityFeature: FeatureModule = {
  id: 'antigravity',
  name: 'Antigravity AI Panel',
  rightPanels: [
    {
      id: 'antigravity.panel',
      title: 'Antigravity',
      icon: <AntigravityIcon size={14} />,
      order: 10,
      component: AntigravityPanel,
    },
  ],
  commands: [
    {
      id: 'antigravity.togglePanel',
      title: 'Antigravity: Toggle AI Panel',
      category: 'Antigravity',
      shortcut: 'Ctrl+L',
      handler: () => {
        eventBus.emit('rightPanel:toggle', { id: 'antigravity.panel' });
      },
    },
  ],
};
