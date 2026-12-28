import { Sparkles } from 'lucide-react';
import type { FeatureModule } from '@core/registry';
import { WelcomeView } from './components/WelcomeView';
import { useWelcomeStore } from './store/welcomeStore';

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
      component: () => (
        <div style={{ padding: '12px', color: 'var(--color-text-secondary)' }}>
          Selamat datang di RPL Studio v2. Tambahkan fitur baru secara terisolasi di{' '}
          <code>src/features/</code>.
        </div>
      ),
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
