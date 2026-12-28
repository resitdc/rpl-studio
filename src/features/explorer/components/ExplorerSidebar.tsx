import { useEffect } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { FilePlus, FolderInput, FolderPlus, RefreshCw, Upload } from 'lucide-react';
import { Button } from '@/components/ui';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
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
  const isDragOver = useExplorerStore((s) => s.isDragOver);
  const errorMessage = useExplorerStore((s) => s.errorMessage);
  const toastMessage = useExplorerStore((s) => s.toastMessage);
  const dialog = useExplorerStore((s) => s.dialog);

  const openFolderDialog = useExplorerStore((s) => s.openFolderDialog);
  const refreshAll = useExplorerStore((s) => s.refreshAll);
  const getTargetParentPath = useExplorerStore((s) => s.getTargetParentPath);
  const importFilesViaDialog = useExplorerStore((s) => s.importFilesViaDialog);
  const importDroppedPaths = useExplorerStore((s) => s.importDroppedPaths);
  const setDragOver = useExplorerStore((s) => s.setDragOver);
  const openDialog = useExplorerStore((s) => s.openDialog);
  const clearError = useExplorerStore((s) => s.clearError);

  // Native Tauri v2 Drag-and-Drop file import (matching Flutter desktop_drop)
  useEffect(() => {
    if (!rootPath || !isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          setDragOver(true);
        } else if (payload.type === 'leave') {
          setDragOver(false);
        } else if (payload.type === 'drop') {
          setDragOver(false);
          void importDroppedPaths(payload.paths);
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore if drag-drop listener is unavailable on this platform.
      });

    return () => {
      disposed = true;
      setDragOver(false);
      unlisten?.();
    };
  }, [rootPath, importDroppedPaths, setDragOver]);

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
    <div className={cn(styles.container, isDragOver && styles.dragOver)}>
      <div className={styles.toolbar}>
        <span className={styles.projectName} title={rootPath}>
          {rootName}
        </span>
        <div className={styles.toolbarActions}>
          <button
            type="button"
            className={styles.toolBtn}
            title="New File"
            aria-label="File Baru"
            onClick={handleNewFile}
          >
            <FilePlus size={14} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="New Folder"
            aria-label="Folder Baru"
            onClick={handleNewFolder}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            className={styles.toolBtn}
            title="Import File"
            aria-label="Impor File"
            onClick={() => void importFilesViaDialog()}
          >
            <Upload size={14} />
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

      {toastMessage ? (
        <div className={styles.toastBanner} role="status">
          {toastMessage}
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

      {isDragOver ? (
        <div className={styles.dropHint}>Lepas file untuk mengimpor ke proyek</div>
      ) : null}

      <ExplorerDialog />
    </div>
  );
}
