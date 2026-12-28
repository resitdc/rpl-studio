import { Webhook } from 'lucide-react';
import type { FeatureModule } from '@/core/registry';
import { HttpWorkspace } from './components/HttpWorkspace';

export const httpFeature: FeatureModule = {
  id: 'http',
  name: 'HTTP Client',
  workspaces: [
    {
      id: 'http.workspace',
      title: 'HTTP Client',
      icon: <Webhook size={20} />,
      order: 30,
      component: HttpWorkspace,
    },
  ],
};
