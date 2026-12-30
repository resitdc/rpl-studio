import { createElement, useEffect, useState } from 'react';
import {
  Archive,
  Clock,
  Cpu,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Inbox,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import rakodaBlueLogo from '@/assets/logos/rakoda-blue.svg';
import { commandRegistry } from '@/core/commands';
import { useFeatureRegistry } from '@/core/registry';
import { cn } from '@/utils/cn';
import {
  needsAndroidPersistentStoragePermission,
  requestAndroidPersistentStoragePermission,
} from '../services/welcome-ipc';
import { useWelcomeStore } from '../store/welcome-store';
import styles from './WelcomeView.module.scss';

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Baru saja';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m yang lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}j yang lalu`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}h yang lalu`;
  const weeks = Math.floor(days / 7);
  return `${weeks}mgg yang lalu`;
}

export function WelcomeView() {
  const welcomeServices = useFeatureRegistry((s) => s.welcomeServices);
  const recentProjects = useWelcomeStore((s) => s.recentProjects);
  const exportingPath = useWelcomeStore((s) => s.exportingPath);
  const noticeMessage = useWelcomeStore((s) => s.noticeMessage);
  const noticeTone = useWelcomeStore((s) => s.noticeTone);
  const loadAppInfo = useWelcomeStore((s) => s.loadAppInfo);
  const loadRecentProjects = useWelcomeStore((s) => s.loadRecentProjects);
  const removeRecentProject = useWelcomeStore((s) => s.removeRecentProject);
  const exportRecentProject = useWelcomeStore((s) => s.exportRecentProject);
  const setNotice = useWelcomeStore((s) => s.setNotice);

  const [showStorageBanner, setShowStorageBanner] = useState(() =>
    needsAndroidPersistentStoragePermission(),
  );

  useEffect(() => {
    void loadAppInfo();
    void loadRecentProjects();
  }, [loadAppInfo, loadRecentProjects]);

  useEffect(() => {
    const onStorageChanged = (event: Event) => {
      const granted = Boolean(
        (event as CustomEvent<{ granted?: boolean }>).detail?.granted,
      );
      setShowStorageBanner(!granted && needsAndroidPersistentStoragePermission());
      if (granted) {
        void loadRecentProjects();
        setNotice(
          'Akses penyimpanan aktif! Project & riwayat kini tersimpan permanen di Documents/RPLProjects.',
          'info',
        );
      }
    };
    window.addEventListener('rpl-android-storage-changed', onStorageChanged);
    return () => {
      window.removeEventListener('rpl-android-storage-changed', onStorageChanged);
    };
  }, [loadRecentProjects, setNotice]);

  const handleOpenFolder = async () => {
    setNotice(null);
    try {
      await commandRegistry.execute('explorer.openFolder');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenRecent = async (path: string) => {
    setNotice(null);
    try {
      await commandRegistry.execute('explorer.openPath', path);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <img src={rakodaBlueLogo} alt="Rakoda Logo" className={styles.logo} />
          <h1 className={styles.brandTitle}>RPL STUDIO</h1>
          <p className={styles.brandSubtitle}>
            IDE Resmi Rakoda Programming Language
          </p>
        </header>

        <section className={styles.actionGrid} aria-label="Aksi Utama">
          <button
            type="button"
            className={cn(styles.actionCard, styles.cardBlue)}
            onClick={() => void commandRegistry.execute('project_templates.openWizard')}
          >
            <span className={styles.cardIcon}>
              <FolderPlus size={24} />
            </span>
            <span className={styles.cardTitle}>Buat Project</span>
            <span className={styles.cardSubtitle}>Buat project baru</span>
          </button>

          <button
            type="button"
            className={cn(styles.actionCard, styles.cardTeal)}
            onClick={() => void handleOpenFolder()}
          >
            <span className={styles.cardIcon}>
              <FolderOpen size={24} />
            </span>
            <span className={styles.cardTitle}>Buka Project</span>
            <span className={styles.cardSubtitle}>Buka folder project</span>
          </button>

          <button
            type="button"
            className={cn(styles.actionCard, styles.cardYellow)}
            onClick={() => void commandRegistry.execute('runtime.openManager')}
          >
            <span className={styles.cardIcon}>
              <Cpu size={24} />
            </span>
            <span className={styles.cardTitle}>Pengelola Runtime</span>
            <span className={styles.cardSubtitle}>Kelola bahasa &amp; SDK</span>
          </button>

          <button
            type="button"
            className={cn(styles.actionCard, styles.cardSky)}
            onClick={() => void commandRegistry.execute('settings.open')}
          >
            <span className={styles.cardIcon}>
              <Settings size={24} />
            </span>
            <span className={styles.cardTitle}>Pengaturan</span>
            <span className={styles.cardSubtitle}>Pengaturan aplikasi</span>
          </button>
        </section>

        {welcomeServices.map((svc) =>
          createElement(svc.component, { key: svc.id }),
        )}

        {showStorageBanner ? (
          <div className={styles.storageBanner} role="region" aria-label="Akses Penyimpanan Permanen">
            <div className={styles.storageBannerInfo}>
              <HardDrive size={16} className={styles.storageBannerIcon} />
              <div className={styles.storageBannerText}>
                <strong>Simpan Project &amp; Riwayat Permanen</strong>
                <span>
                  Izinkan akses penyimpanan agar project &amp; riwayat terakhir di{' '}
                  <code>Documents/RPLProjects</code> tidak hilang meski aplikasi di-uninstall.
                </span>
              </div>
            </div>
            <div className={styles.storageBannerActions}>
              <button
                type="button"
                className={styles.storageGrantBtn}
                onClick={requestAndroidPersistentStoragePermission}
              >
                Izinkan
              </button>
              <button
                type="button"
                className={styles.noticeDismiss}
                aria-label="Tutup saran penyimpanan"
                onClick={() => setShowStorageBanner(false)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        ) : null}

        {noticeMessage ? (
          <div
            className={cn(
              styles.noticeBar,
              noticeTone === 'error' && styles.noticeBarError,
            )}
            role="status"
          >
            <span>{noticeMessage}</span>
            <button
              type="button"
              className={styles.noticeDismiss}
              aria-label="Tutup notifikasi"
              onClick={() => setNotice(null)}
            >
              <X size={14} />
            </button>
          </div>
        ) : null}

        <section className={styles.recentSection} aria-label="Project Terakhir">
          <div className={styles.recentHeader}>
            <Clock size={15} className={styles.recentHeaderIcon} />
            <h2 className={styles.recentHeading}>PROJECT TERAKHIR</h2>
          </div>

          {recentProjects.length === 0 ? (
            <div className={styles.emptyRecent}>
              <Inbox size={44} className={styles.emptyRecentIcon} />
              <p className={styles.emptyRecentTitle}>Belum ada project terbaru</p>
              <p className={styles.emptyRecentDesc}>
                Buat project baru atau buka folder untuk memulai
              </p>
            </div>
          ) : (
            <div className={styles.recentList}>
              {recentProjects.map((project) => (
                <div
                  key={project.path}
                  className={styles.recentTile}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleOpenRecent(project.path)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleOpenRecent(project.path);
                    }
                  }}
                >
                  <div className={styles.recentIconBox}>
                    <Terminal size={18} />
                  </div>
                  <div className={styles.recentInfo}>
                    <div className={styles.recentName}>{project.name}</div>
                    <div className={styles.recentMeta}>
                      {project.path} &nbsp;•&nbsp; {formatRelativeTime(project.lastOpened)}
                    </div>
                  </div>
                  <div className={styles.recentActions}>
                    <button
                      type="button"
                      className={styles.recentActionBtn}
                      title="Export ke ZIP"
                      aria-label={`Export ${project.name} ke ZIP`}
                      disabled={exportingPath === project.path}
                      onClick={(e) => {
                        e.stopPropagation();
                        void exportRecentProject(project.path);
                      }}
                    >
                      <Archive size={15} />
                    </button>
                    <button
                      type="button"
                      className={styles.recentActionBtn}
                      title="Hapus dari recent"
                      aria-label={`Hapus ${project.name} dari recent`}
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRecentProject(project.path);
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
