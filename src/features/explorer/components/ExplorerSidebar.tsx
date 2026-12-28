import { FilePlus, FolderInput, FolderPlus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui';
import { useExplorerStore } from '../store/explorer-store';
import { ExplorerDialog } from './ExplorerDialog';
import { FileTreeItem } from './FileTreeItem';
import styles from './ExplorerSidebar.module.scss';

export function ExplorerSidebar() {
  const rootPath = useExplorerStore((s) => s.rootPath);
  const rootName = useExplorerStore((s) => s.rootName);
  const rootEntries = useExplorerStore((s) =>
    s.rootPath ? s.entriesByDir[s.rootPath] : undefined,
  );
  const isLoading = useExplorerStore((s) => s.isLoading);
  const errorMessage = useExplorerStore((s) => s.errorMessage);
  const dialog = useExplorerStore((s) => s.dialog);

  const openFolderDialog = useExplorerStore((s) => s.openFolderDialog);
  const refreshAll = useExplorerStore((s) => s.refreshAll);
  const getTargetParentPath = useExplorerStore((s) => s.getTargetParentPath);
  const openDialog = useExplorerStore((s) => s.openDialog);
  const clearError = useExplorerStore((s) => s.clearError);

  if (!rootPath) {
    return (
      <div className={styles.emptyWrapper}>
        <p className={styles.emptyDesc}>
          Belum ada folder proyek yang dibuka.
        </p>
        <Button
          size="sm"
          leftIcon={<FolderInput size={14} />}
          onClick={() => void openFolderDialog()}
        >
          Buka Folder
        </Button>
        {errorMessage ? (
          <p className={styles.inlineError} onClick={clearError}>
            {errorMessage}
          </p>
        ) : null}
      </div>
    );
  }

  const handleNewFile = () => {
    const parentPath = getTargetParentPath();
    if (parentPath) {
      openDialog({ kind: 'create-file', parentPath });
    }
  };

  const handleNewFolder = () => {
    const parentPath = getTargetParentPath();
    if (parentPath) {
      openDialog({ kind: 'create-dir', parentPath });
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.toolbar}>
        <span className={styles.projectName} title={rootPath}>
          {rootName}
        </span>
        <div className={styles.toolbarActions}>
          <button
            type="button"
            className={styles.toolBtn}
            title="File Baru"
            aria-label="File Baru"
            onClick={handleNewFile}
          >
            <FilePlus size={14} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Folder Baru"
            aria-label="Folder Baru"
            onClick={handleNewFolder}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Refresh"
            aria-label="Refresh"
            onClick={() => void refreshAll()}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Buka Folder Lain"
            aria-label="Buka Folder Lain"
            onClick={() => void openFolderDialog()}
          >
            <FolderInput size={14} />
          </button>
        </div>
      </div>

      {errorMessage && !dialog ? (
        <div className={styles.errorBanner} role="alert">
          <span>{errorMessage}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            ×
          </button>
        </div>
      ) : null}

      <div className={styles.tree} role="tree" aria-label="File Explorer">
        {isLoading && (!rootEntries || rootEntries.length === 0) ? (
          <div className={styles.statusText}>Memuat folder...</div>
        ) : rootEntries && rootEntries.length > 0 ? (
          rootEntries.map((entry) => <FileTreeItem key={entry.path} entry={entry} />)
        ) : (
          <div className={styles.statusText}>Folder kosong</div>
        )}
      </div>

      <ExplorerDialog />
    </div>
  );
}
