import { useEffect, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  Code2,
  Database,
  Folder,
  FolderPlus,
  HardDrive,
  Info,
  Pencil,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import htmlIcon from '@/assets/icons/html.svg';
import javaIcon from '@/assets/icons/java.svg';
import jsIcon from '@/assets/icons/javascript.svg';
import phpIcon from '@/assets/icons/php.svg';
import pyIcon from '@/assets/icons/python.svg';
import tsIcon from '@/assets/icons/typescript.svg';
import rakodaBlueLogo from '@/assets/logos/rakoda-blue.svg';
import { cn } from '@/utils/cn';
import {
  ALL_PROJECT_TEMPLATES,
  isCategoryAvailable,
  TEMPLATE_CATEGORIES,
} from '../data/templates-catalog';
import { useProjectTemplatesStore } from '../store/templates-store';
import type { TemplateIconKey } from '../types/templates.types';
import styles from './CreateProjectDialog.module.scss';

const ICON_MAP: Record<TemplateIconKey, string> = {
  rpl: rakodaBlueLogo,
  html: htmlIcon,
  php: phpIcon,
  js: jsIcon,
  ts: tsIcon,
  py: pyIcon,
  java: javaIcon,
};

export function CreateProjectDialog() {
  const isOpen = useProjectTemplatesStore((s) => s.isOpen);
  const step = useProjectTemplatesStore((s) => s.step);
  const selectedCategory = useProjectTemplatesStore((s) => s.selectedCategory);
  const selectedTemplate = useProjectTemplatesStore((s) => s.selectedTemplate);
  const searchQuery = useProjectTemplatesStore((s) => s.searchQuery);
  const installedRuntimes = useProjectTemplatesStore((s) => s.installedRuntimes);
  const isLoadingRuntimes = useProjectTemplatesStore((s) => s.isLoadingRuntimes);
  const projectName = useProjectTemplatesStore((s) => s.projectName);
  const parentPath = useProjectTemplatesStore((s) => s.parentPath);
  const useTypeScript = useProjectTemplatesStore((s) => s.useTypeScript);
  const useSqlite = useProjectTemplatesStore((s) => s.useSqlite);
  const isCreating = useProjectTemplatesStore((s) => s.isCreating);
  const errorMessage = useProjectTemplatesStore((s) => s.errorMessage);

  const closeWizard = useProjectTemplatesStore((s) => s.closeWizard);
  const setSearchQuery = useProjectTemplatesStore((s) => s.setSearchQuery);
  const setSelectedCategory = useProjectTemplatesStore(
    (s) => s.setSelectedCategory,
  );
  const selectTemplate = useProjectTemplatesStore((s) => s.selectTemplate);
  const goBackToStep1 = useProjectTemplatesStore((s) => s.goBackToStep1);
  const setProjectName = useProjectTemplatesStore((s) => s.setProjectName);
  const browseParentPath = useProjectTemplatesStore((s) => s.browseParentPath);
  const setUseTypeScript = useProjectTemplatesStore((s) => s.setUseTypeScript);
  const setUseSqlite = useProjectTemplatesStore((s) => s.setUseSqlite);
  const createProject = useProjectTemplatesStore((s) => s.createProject);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isCreating) {
        closeWizard();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, isCreating, closeWizard]);

  if (!isOpen) return null;

  const availableCategories = TEMPLATE_CATEGORIES.filter((cat) =>
    isCategoryAvailable(cat.id, installedRuntimes),
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredTemplates = ALL_PROJECT_TEMPLATES.filter((tpl) => {
    if (!isCategoryAvailable(tpl.category, installedRuntimes)) {
      return false;
    }
    if (selectedCategory !== 'semua' && tpl.category !== selectedCategory) {
      return false;
    }
    if (normalizedQuery) {
      return (
        tpl.name.toLowerCase().includes(normalizedQuery) ||
        tpl.description.toLowerCase().includes(normalizedQuery) ||
        tpl.tag.toLowerCase().includes(normalizedQuery)
      );
    }
    return true;
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void createProject();
  };

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={closeWizard}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Buat Project Baru"
        onClick={(e) => e.stopPropagation()}
      >
        {step === 0 ? (
          <div className={styles.stepContainer}>
            <header className={styles.header}>
              <div className={styles.headerLeft}>
                <span className={styles.headerIconBox}>
                  <FolderPlus size={18} />
                </span>
                <h2 className={styles.headerTitle}>Buat Project Baru</h2>
              </div>
              <button
                type="button"
                className={styles.closeBtn}
                aria-label="Tutup"
                onClick={closeWizard}
              >
                <X size={16} />
              </button>
            </header>

            <div className={styles.searchWrap}>
              <div className={styles.searchBox}>
                <Search size={16} className={styles.searchIcon} />
                <input
                  type="text"
                  className={styles.searchInput}
                  placeholder="Cari template..."
                  aria-label="Cari template"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className={styles.searchClearBtn}
                    aria-label="Hapus pencarian"
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>
            </div>

            <div className={styles.chipBar} role="tablist" aria-label="Kategori template">
              {availableCategories.map((cat) => {
                const isSelected = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={cn(styles.chip, isSelected && styles.chipActive)}
                    onClick={() => setSelectedCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <div className={styles.templateList}>
              {isLoadingRuntimes ? (
                <div className={styles.centerState}>
                  <span className={styles.spinner} aria-label="Memuat template" />
                </div>
              ) : filteredTemplates.length === 0 ? (
                <div className={styles.centerState}>
                  <SearchX size={40} className={styles.emptyIcon} />
                  <p className={styles.emptyText}>
                    {searchQuery
                      ? 'Tidak ada template yang cocok'
                      : 'Tidak ada template untuk kategori ini'}
                  </p>
                </div>
              ) : (
                filteredTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className={styles.templateCard}
                    onClick={() => selectTemplate(tpl)}
                  >
                    <img
                      src={ICON_MAP[tpl.iconKey]}
                      alt=""
                      className={styles.templateIcon}
                    />
                    <div className={styles.templateMeta}>
                      <span className={styles.templateName}>{tpl.name}</span>
                      <span className={styles.templateDesc}>
                        {tpl.description}
                      </span>
                    </div>
                    <span className={styles.tagBadge}>{tpl.tag}</span>
                    <ChevronRight size={16} className={styles.chevron} />
                  </button>
                ))
              )}
            </div>
          </div>
        ) : selectedTemplate ? (
          <form className={styles.stepContainer} onSubmit={handleSubmit}>
            <header className={styles.step2Header}>
              <button
                type="button"
                className={styles.backBtn}
                aria-label="Kembali ke pilih template"
                disabled={isCreating}
                onClick={goBackToStep1}
              >
                <ArrowLeft size={16} />
              </button>
              <span className={styles.selectedIconBox}>
                <img
                  src={ICON_MAP[selectedTemplate.iconKey]}
                  alt=""
                  className={styles.selectedIcon}
                />
              </span>
              <div className={styles.step2TitleGroup}>
                <h2 className={styles.step2Title}>{selectedTemplate.name}</h2>
                <p className={styles.step2Subtitle}>
                  {selectedTemplate.description}
                </p>
              </div>
              <span className={styles.tagBadge}>{selectedTemplate.tag}</span>
            </header>

            <div className={styles.formBody}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="wizard-project-name">
                  Nama Project
                </label>
                <div className={styles.inputWrap}>
                  <Pencil size={15} className={styles.fieldIcon} />
                  <input
                    id="wizard-project-name"
                    type="text"
                    autoFocus
                    className={styles.textInput}
                    placeholder="contoh: aplikasi_toko"
                    value={projectName}
                    disabled={isCreating}
                    onChange={(e) => setProjectName(e.target.value)}
                  />
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>Lokasi</span>
                <div className={styles.locationRow}>
                  <Folder size={15} className={styles.fieldIcon} />
                  <span className={styles.locationPath} title={parentPath}>
                    {parentPath || 'Memilih folder...'}
                  </span>
                  <button
                    type="button"
                    className={styles.browseBtn}
                    disabled={isCreating}
                    onClick={() => void browseParentPath()}
                  >
                    Browse
                  </button>
                </div>
              </div>

              {selectedTemplate.hasJsTsToggle ? (
                <div className={styles.fieldGroup}>
                  <span className={styles.fieldLabel}>Bahasa</span>
                  <div className={styles.segmented}>
                    <button
                      type="button"
                      className={cn(
                        styles.segmentBtn,
                        !useTypeScript && styles.segmentJsActive,
                      )}
                      aria-pressed={!useTypeScript}
                      disabled={isCreating}
                      onClick={() => setUseTypeScript(false)}
                    >
                      <img src={jsIcon} alt="" className={styles.segmentIcon} />
                      <span>JavaScript</span>
                    </button>
                    <span className={styles.segmentDivider} />
                    <button
                      type="button"
                      className={cn(
                        styles.segmentBtn,
                        useTypeScript && styles.segmentTsActive,
                      )}
                      aria-pressed={useTypeScript}
                      disabled={isCreating}
                      onClick={() => setUseTypeScript(true)}
                    >
                      <Code2 size={15} />
                      <span>TypeScript</span>
                    </button>
                  </div>
                </div>
              ) : null}

              {selectedTemplate.hasSqliteOption ? (
                <div className={styles.fieldGroup}>
                  <span className={styles.fieldLabel}>Database</span>
                  <div className={styles.segmented}>
                    <button
                      type="button"
                      className={cn(
                        styles.segmentBtn,
                        !useSqlite && styles.segmentMysqlActive,
                      )}
                      aria-pressed={!useSqlite}
                      disabled={isCreating}
                      onClick={() => setUseSqlite(false)}
                    >
                      <Database size={15} />
                      <span>MySQL</span>
                    </button>
                    <span className={styles.segmentDivider} />
                    <button
                      type="button"
                      className={cn(
                        styles.segmentBtn,
                        useSqlite && styles.segmentSqliteActive,
                      )}
                      aria-pressed={useSqlite}
                      disabled={isCreating}
                      onClick={() => setUseSqlite(true)}
                    >
                      <HardDrive size={15} />
                      <span>SQLite</span>
                    </button>
                  </div>
                  {useSqlite ? (
                    <p className={styles.sqliteHint}>
                      <Info size={12} />
                      <span>Tidak membutuhkan konfigurasi MySQL Server.</span>
                    </p>
                  ) : null}
                </div>
              ) : null}

              {selectedTemplate.downloadUrl || selectedTemplate.cliCommand ? (
                <div className={styles.infoBanner}>
                  <Info size={14} className={styles.infoBannerIcon} />
                  <span>
                    {selectedTemplate.downloadUrl
                      ? 'Template ini akan diunduh dari internet secara otomatis (butuh koneksi stabil).'
                      : 'Template ini akan menghasilkan instruksi CLI (harus dijalankan manual).'}
                  </span>
                </div>
              ) : null}

              {errorMessage ? (
                <div className={styles.errorBanner} role="alert">
                  <AlertCircle size={14} className={styles.errorBannerIcon} />
                  <span>{errorMessage}</span>
                </div>
              ) : null}
            </div>

            <footer className={styles.footer}>
              <button
                type="button"
                className={styles.cancelBtn}
                disabled={isCreating}
                onClick={closeWizard}
              >
                Batal
              </button>
              <button
                type="submit"
                className={styles.submitBtn}
                disabled={isCreating}
              >
                {isCreating
                  ? selectedTemplate.downloadUrl
                    ? 'Mengunduh...'
                    : 'Membuat...'
                  : 'Buat Project'}
              </button>
            </footer>
          </form>
        ) : null}
      </div>
    </div>
  );
}
