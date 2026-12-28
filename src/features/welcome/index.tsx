import type { FeatureModule } from '@/core/registry';
import { WelcomeView } from './components/WelcomeView';

export const welcomeFeature: FeatureModule = {
  id: 'welcome',
  name: 'Welcome',
  welcomeScreen: WelcomeView,
};
