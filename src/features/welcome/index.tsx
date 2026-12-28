import { Sparkles } from 'lucide-react';
import type { FeatureModule } from '@/core/registry';
import { WelcomeSidebar } from './components/WelcomeSidebar';
import { WelcomeView } from './components/WelcomeView';
import { useWelcomeStore } from './store/welcome-store';

function WelcomeStatusItem() {
  const version = useWelcomeStore((s) => s.appInfo?.version);
  return <span>{version ? `v${version}` : 'Ready'}</span>;
}

export const welcomeFeature: FeatureModule = {
  id: 'welcome',
  name: 'Welcome',
  sidebarViews: [
    {
      id: 'welcome.home',
      title: 'Beranda',
      icon: <Sparkles size={18} />,
      order: 1,
      component: WelcomeSidebar,
    },
  ],
  mainViews: [
    {
      id: 'welcome.main',
      title: 'Selamat Datang',
      order: 1,
      component: WelcomeView,
    },
  ],
  statusBarItems: [
    {
      id: 'welcome.version',
      alignment: 'right',
      order: 100,
      component: WelcomeStatusItem,
    },
  ],
  commands: [
    {
      id: 'welcome.runSample',
      title: 'Jalankan Contoh Kode Rakoda',
      category: 'Rakoda',
      handler: () => useWelcomeStore.getState().runSampleCode(),
    },
  ],
};
