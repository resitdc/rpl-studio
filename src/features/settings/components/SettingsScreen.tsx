import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Code2,
  Cpu,
  Gauge,
  Info,
  Pencil,
  Terminal,
  UserCircle2,
} from 'lucide-react';
import { Select, ToggleSwitch } from '@/components/ui';
import { commandRegistry } from '@/core/commands';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import type { StudioEditorTheme } from '@/lib/monaco';
import {
  STUDIO_EDITOR_THEMES,
  useSettingsStore,
} from '../store/settings-store';
import styles from './SettingsScreen.module.scss';

interface SettingsScreenProps {
  onBack?: () => void;
}

function buildAvatarUrl(seed: string): string {
  return `https://api.dicebear.com/9.x/adventurer/png?seed=${encodeURIComponent(seed || '🐼')}`;
}

export function SettingsScreen({ onBack }: SettingsScreenProps) {
  const isLowEndMode = useSettingsStore((s) => s.isLowEndMode);
  const isAutoSave = useSettingsStore((s) => s.isAutoSave);
  const isAutoCloseHtmlTags = useSettingsStore((s) => s.isAutoCloseHtmlTags);
  const isWordWrap = useSettingsStore((s) => s.isWordWrap);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const editorTheme = useSettingsStore((s) => s.editorTheme);
  const terminalFontSize = useSettingsStore((s) => s.terminalFontSize);
  const terminalHeight = useSettingsStore((s) => s.terminalHeight);
  const profileName = useSettingsStore((s) => s.profileName);
  const profileAvatar = useSettingsStore((s) => s.profileAvatar);

  const setLowEndMode = useSettingsStore((s) => s.setLowEndMode);
  const setAutoSave = useSettingsStore((s) => s.setAutoSave);
  const setAutoCloseHtmlTags = useSettingsStore((s) => s.setAutoCloseHtmlTags);
  const setWordWrap = useSettingsStore((s) => s.setWordWrap);
  const setEditorFontSize = useSettingsStore((s) => s.setEditorFontSize);
  const setEditorTheme = useSettingsStore((s) => s.setEditorTheme);
  const setTerminalFontSize = useSettingsStore((s) => s.setTerminalFontSize);
  const setTerminalHeight = useSettingsStore((s) => s.setTerminalHeight);

  const handleEditProfile = () => {
    void commandRegistry.execute('identity.openDialog', true);
  };

  const [appVersion, setAppVersion] = useState<string>(() =>
    typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '',
  );

  useEffect(() => {
    try {
      const stored = localStorage.getItem('setting_terminal_height');
      if (stored) {
        const parsed = Number(stored);
        if (Number.isFinite(parsed)) {
          useSettingsStore.setState({
            terminalHeight: Math.min(500, Math.max(150, Math.round(parsed))),
          });
        }
      }
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void invokeCommand<{ version?: string }>('app_get_info')
      .then((info) => {
        if (active && info?.version) {
          setAppVersion(info.version);
        }
      })
      .catch(() => {
        // Keep build-time package.json version fallback
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!onBack) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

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
        <h1 className={styles.appBarTitle}>Pengaturan</h1>
      </header>

      <div className={styles.content}>
        <div className={styles.inner}>
          {/* 1. Profil Anda */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <UserCircle2 size={18} />
              <h2>Profil Anda</h2>
            </div>
            <button
              type="button"
              className={styles.profileCard}
              onClick={handleEditProfile}
            >
              <img
                src={buildAvatarUrl(profileAvatar)}
                alt="Avatar profil"
                className={styles.avatar}
              />
              <div className={styles.profileInfo}>
                <span className={styles.profileName}>
                  {profileName || 'Belum ada nama'}
                </span>
                <span className={styles.profileSubtitle}>
                  Ketuk untuk mengubah avatar dan nama
                </span>
              </div>
              <Pencil size={18} className={styles.editIcon} />
            </button>
          </section>

          {/* 2. Performa */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Gauge size={18} />
              <h2>Performa</h2>
            </div>
            <div className={styles.card}>
              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <div className={styles.settingTitleRow}>
                    <Cpu size={15} className={styles.rowIcon} />
                    <span className={styles.settingTitle}>
                      Mode Ringan (Low-End Mode)
                    </span>
                  </div>
                  <p className={styles.settingDesc}>
                    Mengoptimalkan RPL Studio untuk PC RAM 4GB / Android lawas:
                    menonaktifkan animasi CSS &amp; worker diagnostik berat,
                    menghibernasi tab bersih otomatis (bisa buka banyak tab tanpa
                    boros RAM), menonaktifkan file watcher otomatis, serta membatasi
                    log terminal (70 baris) dan query database (20 baris).
                  </p>
                </div>
                <ToggleSwitch
                  checked={isLowEndMode}
                  onChange={setLowEndMode}
                  label="Mode Ringan (Low-End Mode)"
                />
              </div>
            </div>
          </section>

          {/* 3. Editor */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Code2 size={18} />
              <h2>Editor</h2>
            </div>
            <div className={styles.card}>
              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <span className={styles.settingTitle}>Auto Save</span>
                  <p className={styles.settingDesc}>
                    Menyimpan file secara otomatis setiap kali Anda berhenti mengetik
                    (debounce 500 ms).
                  </p>
                </div>
                <ToggleSwitch
                  checked={isAutoSave}
                  onChange={setAutoSave}
                  label="Auto Save"
                />
              </div>

              <div className={styles.divider} />

              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <span className={styles.settingTitle}>Auto Close HTML Tags</span>
                  <p className={styles.settingDesc}>
                    Otomatis menutup tag HTML/XML saat Anda mengetik tag baru.
                  </p>
                </div>
                <ToggleSwitch
                  checked={isAutoCloseHtmlTags}
                  onChange={setAutoCloseHtmlTags}
                  label="Auto Close HTML Tags"
                />
              </div>

              <div className={styles.divider} />

              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <span className={styles.settingTitle}>Bungkus Teks (Word Wrap)</span>
                  <p className={styles.settingDesc}>
                    Membungkus baris kode panjang agar tidak perlu scroll horizontal.
                  </p>
                </div>
                <ToggleSwitch
                  checked={isWordWrap}
                  onChange={setWordWrap}
                  label="Bungkus Teks (Word Wrap)"
                />
              </div>

              <div className={styles.divider} />

              <div className={styles.sliderBlock}>
                <div className={styles.sliderTop}>
                  <span className={styles.settingTitle}>Ukuran Font</span>
                  <span className={styles.valueBadge}>{editorFontSize} px</span>
                </div>
                <p className={styles.settingDesc}>
                  Mengatur besarnya teks di dalam Code Editor.
                </p>
                <input
                  type="range"
                  min={10}
                  max={30}
                  step={1}
                  aria-label="Ukuran Font Editor"
                  value={editorFontSize}
                  className={styles.slider}
                  onChange={(e) => setEditorFontSize(Number(e.target.value))}
                />
              </div>

              <div className={styles.divider} />

              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <span className={styles.settingTitle}>Tema Editor</span>
                  <p className={styles.settingDesc}>
                    Pilih tema pewarnaan sintaks (Syntax Highlighting) favorit Anda.
                  </p>
                </div>
                <Select
                  aria-label="Tema Editor"
                  wrapperClassName={styles.selectWrap}
                  value={editorTheme}
                  onChange={(e) =>
                    setEditorTheme(e.target.value as StudioEditorTheme)
                  }
                >
                  {STUDIO_EDITOR_THEMES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          </section>

          {/* 4. Terminal */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Terminal size={18} />
              <h2>Terminal</h2>
            </div>
            <div className={styles.card}>
              <div className={styles.sliderBlock}>
                <div className={styles.sliderTop}>
                  <span className={styles.settingTitle}>Ukuran Font Terminal</span>
                  <span className={styles.valueBadge}>{terminalFontSize} px</span>
                </div>
                <p className={styles.settingDesc}>
                  Mengatur besarnya teks di panel terminal.
                </p>
                <input
                  type="range"
                  min={10}
                  max={24}
                  step={1}
                  aria-label="Ukuran Font Terminal"
                  value={terminalFontSize}
                  className={styles.slider}
                  onChange={(e) => setTerminalFontSize(Number(e.target.value))}
                />
              </div>

              <div className={styles.divider} />

              <div className={styles.sliderBlock}>
                <div className={styles.sliderTop}>
                  <span className={styles.settingTitle}>Tinggi Terminal</span>
                  <span className={styles.valueBadge}>{terminalHeight} px</span>
                </div>
                <p className={styles.settingDesc}>
                  Mengatur tinggi panel terminal (dalam piksel).
                </p>
                <input
                  type="range"
                  min={150}
                  max={500}
                  step={10}
                  aria-label="Tinggi Terminal"
                  value={terminalHeight}
                  className={styles.slider}
                  onChange={(e) => setTerminalHeight(Number(e.target.value))}
                />
              </div>
            </div>
          </section>

          {/* 5. Tentang Aplikasi */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <Info size={18} />
              <h2>Tentang Aplikasi</h2>
            </div>
            <div className={styles.card}>
              <div className={styles.settingRow}>
                <div className={styles.settingMeta}>
                  <span className={styles.settingTitle}>RPL Studio</span>
                  <p className={styles.settingDesc}>
                    IDE Resmi Rakoda Programming Language
                  </p>
                </div>
                <span className={styles.versionBadge} aria-label="Versi aplikasi">
                  v{appVersion}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function SettingsOverlay() {
  const isOverlayOpen = useSettingsStore((s) => s.isOverlayOpen);
  const closeOverlay = useSettingsStore((s) => s.closeOverlay);

  if (!isOverlayOpen) return null;

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Pengaturan">
      <SettingsScreen onBack={closeOverlay} />
    </div>
  );
}
