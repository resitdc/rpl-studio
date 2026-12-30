import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import htmlIcon from '@/assets/icons/html.svg';
import javaIcon from '@/assets/icons/java.svg';
import jsIcon from '@/assets/icons/javascript.svg';
import phpIcon from '@/assets/icons/php.svg';
import pyIcon from '@/assets/icons/python.svg';
import rustIcon from '@/assets/icons/rust.svg';
import rakodaBlueLogo from '@/assets/logos/rakoda-blue.svg';
import { Button, Modal, ToggleSwitch } from '@/components/ui';
import { commandRegistry } from '@/core/commands';
import { cn } from '@/utils/cn';
import { useRuntimeStore } from '../store/runtime-store';
import type { RuntimeVersionEntry } from '../types/runtime.types';
import styles from './RuntimeManagerScreen.module.scss';

interface RuntimeManagerScreenProps {
  onBack?: () => void;
}

const RUNTIME_META: Record<
  string,
  { description: string; accentClass: string; icon?: string }
> = {
  node: {
    description: 'JavaScript runtime untuk membangun aplikasi web dan server',
    accentClass: 'accentNode',
    icon: jsIcon,
  },
  php: {
    description: 'Bahasa pemrograman server-side untuk web development',
    accentClass: 'accentPhp',
    icon: phpIcon,
  },
  python: {
    description: 'Bahasa pemrograman serbaguna untuk AI, web, dan data science',
    accentClass: 'accentPython',
    icon: pyIcon,
  },
  ruby: {
    description: 'Bahasa pemrograman dinamis untuk web development',
    accentClass: 'accentRuby',
  },
  go: {
    description: 'Bahasa pemrograman efisien dari Google',
    accentClass: 'accentGo',
  },
  rust: {
    description: 'Bahasa pemrograman sistem yang aman dan cepat',
    accentClass: 'accentRust',
    icon: rustIcon,
  },
  java: {
    description: 'Bahasa pemrograman populer untuk enterprise',
    accentClass: 'accentJava',
    icon: javaIcon,
  },
  rpl: {
    description: 'Engine native Rakoda (Rust in-process)',
    accentClass: 'accentDefault',
    icon: rakodaBlueLogo,
  },
  html: {
    description: 'Aset framework HTML/CSS/JS offline bawaan',
    accentClass: 'accentNode',
    icon: htmlIcon,
  },
  mysql: {
    description: 'Server MySQL lokal bawaan (Pure Rust, jalan di Desktop & Android)',
    accentClass: 'accentMysql',
  },
};

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stageLabel(stage: string, progress: number): string {
  if (stage === 'downloading') {
    return `Mengunduh... ${Math.round(progress * 100)}%`;
  }
  if (stage === 'verifying') return 'Memverifikasi SHA-256...';
  if (stage === 'extracting') return 'Mengekstrak arsip...';
  if (stage === 'configuring') return 'Mengonfigurasi runtime...';
  return 'Memproses...';
}

export function RuntimeManagerScreen({ onBack }: RuntimeManagerScreenProps) {
  const manifest = useRuntimeStore((s) => s.manifest);
  const isLoadingManifest = useRuntimeStore((s) => s.isLoadingManifest);
  const manifestError = useRuntimeStore((s) => s.manifestError);
  const progressById = useRuntimeStore((s) => s.progressById);
  const pendingDeleteEntry = useRuntimeStore((s) => s.pendingDeleteEntry);
  const togglingBuiltInId = useRuntimeStore((s) => s.togglingBuiltInId);

  const loadManifest = useRuntimeStore((s) => s.loadManifest);
  const downloadRuntime = useRuntimeStore((s) => s.downloadRuntime);
  const requestDeleteRuntime = useRuntimeStore((s) => s.requestDeleteRuntime);
  const cancelDeleteRuntime = useRuntimeStore((s) => s.cancelDeleteRuntime);
  const confirmDeleteRuntime = useRuntimeStore((s) => s.confirmDeleteRuntime);
  const toggleBuiltInRuntime = useRuntimeStore((s) => s.toggleBuiltInRuntime);

  const renderCard = (entry: RuntimeVersionEntry) => {
    const meta = RUNTIME_META[entry.runtimeKey.toLowerCase()] ?? {
      description: 'Runtime environment',
      accentClass: 'accentDefault',
    };
    const accentCls = styles[meta.accentClass];
    const progressState = progressById[entry.id];
    const isBusy =
      progressState?.stage === 'downloading' ||
      progressState?.stage === 'verifying' ||
      progressState?.stage === 'extracting' ||
      progressState?.stage === 'configuring';
    const isInstalled =
      entry.isInstalled || progressState?.stage === 'installed';

    return (
      <article key={entry.id} className={cn(styles.card, accentCls)}>
        <div className={styles.cardTop}>
          <div className={styles.iconBox}>
            {meta.icon ? (
              <img src={meta.icon} alt="" className={styles.runtimeIcon} />
            ) : (
              <Cpu size={24} className={styles.fallbackIcon} />
            )}
          </div>

          <div className={styles.cardMeta}>
            <div className={styles.titleRow}>
              <h3 className={styles.runtimeName}>
                {entry.runtimeKey.toUpperCase()}
              </h3>
              <span className={styles.versionBadge}>v{entry.version}</span>
              {entry.target?.size ? (
                <span className={styles.sizeBadge}>
                  {formatBytes(entry.target.size)}
                </span>
              ) : null}
            </div>
            <p className={styles.runtimeDesc}>{meta.description}</p>
          </div>
        </div>

        {isBusy && progressState ? (
          <div className={styles.progressWrap}>
            <div className={styles.progressRow}>
              <span className={styles.progressLabel}>
                {stageLabel(progressState.stage, progressState.progress)}
              </span>
            </div>
            <progress
              className={styles.progressBar}
              value={progressState.progress}
              max={1}
            />
          </div>
        ) : null}

        {progressState?.stage === 'error' && progressState.message ? (
          <div className={styles.cardError} role="alert">
            {progressState.message}
          </div>
        ) : null}

        <div className={styles.cardFooter}>
          <span className={styles.compatLabel}>
            {entry.isCompatible
              ? `Kompatibel (${manifest?.systemInfo.os}/${manifest?.systemInfo.arch})`
              : `Tidak tersedia untuk ${manifest?.systemInfo.os}/${manifest?.systemInfo.arch}`}
          </span>

          <div className={styles.cardActions}>
            {isInstalled ? (
              <>
                <span className={styles.installedBadge}>
                  <CheckCircle2 size={13} />
                  <span>Terpasang</span>
                </span>
                <button
                  type="button"
                  className={styles.deleteBtn}
                  aria-label={`Hapus ${entry.runtimeKey.toUpperCase()} v${entry.version}`}
                  disabled={isBusy}
                  onClick={() => requestDeleteRuntime(entry)}
                >
                  <Trash2 size={14} />
                  <span>Hapus</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.downloadBtn}
                disabled={!entry.isCompatible || isBusy || !entry.target}
                onClick={() => void downloadRuntime(entry)}
              >
                <Download size={14} />
                <span>{isBusy ? 'Mengunduh...' : 'Unduh'}</span>
              </button>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className={styles.page}>
      <header className={styles.appBar}>
        {onBack ? (
          <button
            type="button"
            className={styles.backBtn}
            aria-label="Kembali"
            title="Kembali"
            onClick={onBack}
          >
            <ArrowLeft size={20} />
          </button>
        ) : null}
        <h1 className={styles.appBarTitle}>Pengelola Runtime</h1>
        <button
          type="button"
          className={styles.refreshBtn}
          aria-label="Muat ulang daftar runtime"
          title="Muat ulang"
          disabled={isLoadingManifest}
          onClick={() => void loadManifest()}
        >
          <RefreshCw size={16} />
        </button>
      </header>

      <div className={styles.content}>
        <div className={styles.inner}>
          {isLoadingManifest && !manifest ? (
            <div className={styles.centerState}>
              <span className={styles.spinner} />
              <p className={styles.mutedText}>Memuat runtime...</p>
            </div>
          ) : manifestError && !manifest ? (
            <div className={styles.centerState}>
              <div className={styles.errorIconBox}>
                <AlertTriangle size={28} />
              </div>
              <h2 className={styles.errorTitle}>Gagal Memuat</h2>
              <p className={styles.mutedText}>
                Pastikan koneksi internet Anda stabil
                <br />
                {manifestError}
              </p>
              <Button variant="secondary" size="sm" onClick={() => void loadManifest()}>
                Coba Lagi
              </Button>
            </div>
          ) : manifest ? (
            <>
              {/* Play Store / Distribution notice */}
              {!manifest.systemInfo.allowExternalDownloads ? (
                <div className={styles.playStoreNotice} role="status">
                  <ShieldCheck size={18} className={styles.noticeIcon} />
                  <div>
                    <strong>Mode Google Play Store Aktif</strong>
                    <p>
                      Engine bawaan (Rakoda native &amp; HTML/CSS/JS offline) siap
                      digunakan langsung tanpa mengunduh binary eksternal.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Built-in Engines (always ready on Desktop & Android Play Store) */}
              <section className={styles.section}>
                <h2 className={styles.sectionHeading}>ENGINE BAWAAN (OFFLINE)</h2>
                <div className={styles.list}>
                  {manifest.builtInRuntimes.map((builtIn) => {
                    const meta = RUNTIME_META[builtIn.languageKey] ?? {
                      description: builtIn.description,
                      accentClass: 'accentDefault',
                    };
                    const isToggleable = Boolean(builtIn.toggleable);
                    const isEnabled = builtIn.enabled ?? true;
                    const isToggling = togglingBuiltInId === builtIn.id;
                    return (
                      <article
                        key={builtIn.id}
                        className={cn(styles.card, styles[meta.accentClass])}
                      >
                        <div className={styles.cardTop}>
                          <div className={styles.iconBox}>
                            {meta.icon ? (
                              <img
                                src={meta.icon}
                                alt=""
                                className={styles.runtimeIcon}
                              />
                            ) : builtIn.languageKey === 'mysql' ? (
                              <Database size={24} className={styles.fallbackIcon} />
                            ) : (
                              <Cpu size={24} className={styles.fallbackIcon} />
                            )}
                          </div>
                          <div className={styles.cardMeta}>
                            <div className={styles.titleRow}>
                              <h3 className={styles.runtimeName}>{builtIn.name}</h3>
                              <span className={styles.versionBadge}>
                                {builtIn.version}
                              </span>
                            </div>
                            <p className={styles.runtimeDesc}>
                              {builtIn.description}
                            </p>
                          </div>
                          {isToggleable ? (
                            <div className={styles.builtInToggleWrap}>
                              <ToggleSwitch
                                checked={isEnabled}
                                disabled={isToggling}
                                label={`Aktifkan ${builtIn.name}`}
                                onChange={(checked) =>
                                  void toggleBuiltInRuntime(builtIn, checked)
                                }
                              />
                            </div>
                          ) : (
                            <span className={styles.installedBadge}>
                              <CheckCircle2 size={13} />
                              <span>Terpasang</span>
                            </span>
                          )}
                        </div>
                        {isToggleable ? (
                          <div className={styles.cardFooter}>
                            <span className={styles.compatLabel}>
                              {isEnabled
                                ? 'Aktif — menu kelola MySQL Server tampil di halaman Home'
                                : 'Nonaktif — aktifkan untuk menyalakan MySQL Server lokal'}
                            </span>
                            {isEnabled ? (
                              <button
                                type="button"
                                className={styles.manageBuiltInBtn}
                                onClick={() => {
                                  onBack?.();
                                  void commandRegistry.execute('mysql.openManager');
                                }}
                              >
                                <Settings2 size={13} />
                                <span>Kelola Server</span>
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              </section>

              {/* Downloadable Runtimes (Desktop via rpl-studio-runtime) */}
              {manifest.systemInfo.allowExternalDownloads ? (
                <section className={styles.section}>
                  <h2 className={styles.sectionHeading}>
                    RUNTIME TERSEDIA ({manifest.systemInfo.os.toUpperCase()} /{' '}
                    {manifest.systemInfo.arch.toUpperCase()})
                  </h2>
                  {manifest.entries.length === 0 ? (
                    <p className={styles.mutedText}>Tidak ada runtime tersedia</p>
                  ) : (
                    <div className={styles.list}>
                      {manifest.entries.map(renderCard)}
                    </div>
                  )}
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <Modal
        open={Boolean(pendingDeleteEntry)}
        title="Hapus Runtime?"
        onClose={cancelDeleteRuntime}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={cancelDeleteRuntime}>
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmDeleteRuntime()}
            >
              Hapus
            </Button>
          </>
        }
      >
        <p className={styles.modalText}>
          Apakah Anda yakin ingin menghapus{' '}
          <strong>
            {pendingDeleteEntry?.runtimeKey.toUpperCase()} v
            {pendingDeleteEntry?.version}
          </strong>
          ?
        </p>
      </Modal>
    </div>
  );
}

export function RuntimeManagerOverlay() {
  const isManagerOpen = useRuntimeStore((s) => s.isManagerOpen);
  const closeManager = useRuntimeStore((s) => s.closeManager);

  if (!isManagerOpen) return null;

  return (
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Pengelola Runtime"
    >
      <RuntimeManagerScreen onBack={closeManager} />
    </div>
  );
}
