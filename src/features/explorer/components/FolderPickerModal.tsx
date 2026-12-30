import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUp,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { cn } from '@/utils/cn';
import {
  createDirectory,
  getDefaultProjectsDirIpc,
  hasAndroidExternalFolderBridge,
  pickAndroidExternalFolder,
  readDirectory,
} from '../services/explorer-ipc';
import {
  extractBaseName,
  getParentPath,
  useExplorerStore,
} from '../store/explorer-store';
import type { FsEntry } from '../types/explorer.types';
import styles from './FolderPickerModal.module.scss';

export function FolderPickerModal() {
  const folderPicker = useExplorerStore((s) => s.folderPicker);
  if (!folderPicker?.open) return null;
  return (
    <FolderPickerModalContent
      title={folderPicker.title || 'Buka Project'}
      isPickOnly={folderPicker.mode === 'pick-only'}
    />
  );
}

function FolderPickerModalContent({
  title,
  isPickOnly,
}: {
  title: string;
  isPickOnly: boolean;
}) {
  const rootPath = useExplorerStore((s) => s.rootPath);
  const resolveFolderPicker = useExplorerStore((s) => s.resolveFolderPicker);

  const [defaultDir, setDefaultDir] = useState<string>('');
  const [currentDir, setCurrentDir] = useState<string>('');
  const [folders, setFolders] = useState<FsEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isImportingExternal, setIsImportingExternal] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const canPickExternal = hasAndroidExternalFolderBridge();

  const loadDirectory = useCallback(async (dirPath: string) => {
    if (!dirPath) return;
    setIsLoading(true);
    setErrorText(null);
    try {
      const entries = await readDirectory(dirPath, false);
      const dirsOnly = entries
        .filter((e) => e.isDir)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      setCurrentDir(dirPath);
      setFolders(dirsOnly);
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Tidak bisa membaca isi folder ini.',
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const resolvedDir = await getDefaultProjectsDirIpc().catch(
        () => rootPath ?? '',
      );
      if (cancelled) return;
      const startDir = resolvedDir || rootPath || '';
      setDefaultDir(resolvedDir || '');
      if (startDir) {
        await loadDirectory(startDir);
      } else {
        setIsLoading(false);
        setErrorText('Folder penyimpanan proyek belum tersedia.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rootPath, loadDirectory]);

  const handleClose = () => {
    if (isImportingExternal) return;
    resolveFolderPicker(null);
  };

  const handleSelectDir = (dirPath: string) => {
    if (!dirPath || isImportingExternal) return;
    resolveFolderPicker(dirPath);
  };

  const handleGoUp = () => {
    const parent = getParentPath(currentDir);
    if (parent && parent !== currentDir) {
      void loadDirectory(parent);
    }
  };

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || !currentDir) return;
    setErrorText(null);
    try {
      await createDirectory(currentDir, trimmed);
      setCreatingFolder(false);
      setNewFolderName('');
      await loadDirectory(currentDir);
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Gagal membuat folder baru.',
      );
    }
  };

  const handlePickFromAndroidStorage = async () => {
    setErrorText(null);
    setIsImportingExternal(true);
    try {
      const picked = await pickAndroidExternalFolder();
      if (picked?.path) {
        resolveFolderPicker(picked.path);
      }
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Gagal membuka folder dari File Manager HP.',
      );
    } finally {
      setIsImportingExternal(false);
    }
  };

  const parentDir = currentDir ? getParentPath(currentDir) : null;
  const currentLabel = currentDir ? extractBaseName(currentDir) : 'Folder';

  return (
    <Modal
      open
      title={title}
      onClose={handleClose}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={isImportingExternal}
            onClick={handleClose}
          >
            Batal
          </Button>
          <Button
            size="sm"
            disabled={!currentDir || isLoading || isImportingExternal}
            leftIcon={<FolderOpen size={14} />}
            onClick={() => handleSelectDir(currentDir)}
          >
            {isPickOnly ? `Pilih "${currentLabel}"` : `Buka "${currentLabel}"`}
          </Button>
        </>
      }
    >
      <div className={styles.wrapper}>
        <div className={styles.shortcuts}>
          {defaultDir ? (
            <button
              type="button"
              className={cn(
                styles.shortcutBtn,
                currentDir === defaultDir && styles.shortcutBtnActive,
              )}
              disabled={isImportingExternal}
              onClick={() => void loadDirectory(defaultDir)}
            >
              <Folder size={13} />
              <span>RPLProjects</span>
            </button>
          ) : null}

          {canPickExternal ? (
            <button
              type="button"
              className={cn(styles.shortcutBtn, styles.shortcutExternal)}
              disabled={isImportingExternal}
              onClick={() => void handlePickFromAndroidStorage()}
            >
              <HardDrive size={13} />
              <span>
                {isImportingExternal
                  ? 'Menyiapkan folder...'
                  : 'File Manager HP'}
              </span>
            </button>
          ) : null}
        </div>

        <div className={styles.navBar}>
          <button
            type="button"
            className={styles.navIconBtn}
            title="Naik ke folder induk"
            aria-label="Naik ke folder induk"
            disabled={!parentDir || parentDir === currentDir || isLoading}
            onClick={handleGoUp}
          >
            <ArrowUp size={14} />
          </button>
          <span className={styles.pathText} title={currentDir}>
            {currentDir || 'Memuat...'}
          </span>
          <button
            type="button"
            className={styles.navIconBtn}
            title="Folder Baru"
            aria-label="Folder Baru"
            disabled={!currentDir || isLoading}
            onClick={() => setCreatingFolder((v) => !v)}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            className={styles.navIconBtn}
            title="Refresh"
            aria-label="Refresh Daftar Folder"
            disabled={!currentDir || isLoading}
            onClick={() => void loadDirectory(currentDir)}
          >
            <RefreshCw size={13} />
          </button>
        </div>

        {creatingFolder ? (
          <div className={styles.newFolderRow}>
            <input
              type="text"
              className={styles.newFolderInput}
              placeholder="Nama folder baru..."
              aria-label="Nama folder baru"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateFolder();
                } else if (e.key === 'Escape') {
                  setCreatingFolder(false);
                }
              }}
            />
            <Button
              size="sm"
              disabled={!newFolderName.trim()}
              onClick={() => void handleCreateFolder()}
            >
              Buat
            </Button>
          </div>
        ) : null}

        {errorText ? (
          <div className={styles.errorBox} role="alert">
            {errorText}
          </div>
        ) : null}

        <div className={styles.folderList} role="list" aria-label="Daftar Folder">
          {isLoading ? (
            <div className={styles.emptyState}>Memuat daftar folder...</div>
          ) : folders.length === 0 ? (
            <div className={styles.emptyState}>
              Belum ada subfolder di sini.
              {canPickExternal
                ? ' Gunakan "File Manager HP" untuk membuka folder dari penyimpanan perangkat, atau buat project baru terlebih dahulu.'
                : ' Buat project baru atau pilih folder lain.'}
            </div>
          ) : (
            folders.map((folder) => (
              <div key={folder.path} className={styles.folderRow} role="listitem">
                <button
                  type="button"
                  className={styles.folderNavBtn}
                  onClick={() => void loadDirectory(folder.path)}
                >
                  <Folder size={16} className={styles.folderIcon} />
                  <span className={styles.folderName}>{folder.name}</span>
                </button>
                <button
                  type="button"
                  className={styles.openBtn}
                  onClick={() => handleSelectDir(folder.path)}
                >
                  {isPickOnly ? 'Pilih' : 'Buka'}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
