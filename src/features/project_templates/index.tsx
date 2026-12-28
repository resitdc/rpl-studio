import type { FeatureModule } from '@/core/registry';
import { CreateProjectDialog } from './components/CreateProjectDialog';
import { useProjectTemplatesStore } from './store/templates-store';

export const projectTemplatesFeature: FeatureModule = {
  id: 'project_templates',
  name: 'Project Templates',
  overlays: [
    {
      id: 'project_templates.wizard',
      order: 150,
      component: CreateProjectDialog,
    },
  ],
  commands: [
    {
      id: 'project_templates.openWizard',
      title: 'Buat Project Baru',
      category: 'Project',
      handler: () => useProjectTemplatesStore.getState().openWizard(),
    },
  ],
};
