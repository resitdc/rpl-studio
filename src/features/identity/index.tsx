import type { FeatureModule } from '@/core/registry';
import { IdentityDialog } from './components/IdentityDialog';
import { useIdentityStore } from './store/identity-store';

export const identityFeature: FeatureModule = {
  id: 'identity',
  name: 'User Identity',
  overlays: [
    {
      id: 'identity.dialog',
      order: 200,
      component: IdentityDialog,
    },
  ],
  commands: [
    {
      id: 'identity.openDialog',
      title: 'Ubah Profil',
      category: 'Identity',
      handler: (cancellable) => {
        useIdentityStore
          .getState()
          .openDialog(typeof cancellable === 'boolean' ? cancellable : true);
      },
    },
  ],
  onInit: () => {
    useIdentityStore.getState().initIdentity();
  },
};
