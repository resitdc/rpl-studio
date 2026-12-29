import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  ClipboardPaste,
  Copy,
  FileCode2,
  FilePlus,
  FolderInput,
  FolderPlus,
  Link2,
  Pencil,
  RefreshCw,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button, VirtualList } from '@/components/ui';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
import { useExplorerStore } from '../store/explorer-store';
import {
  flattenExplorerTree,
  type FlattenedTreeNode,
} from '../utils/flatten-tree';
import { ExplorerDialog } from './ExplorerDialog';
import { EmptyFolderRow, FileTreeItem } from './FileTreeItem';
import styles from './ExplorerSidebar.module.scss';

const EXPLORER_ROW_HEIGHT = 26;

export function ExplorerSidebar() {
  const rootPath = useExplorerStore((s) => s.rootPath);
  const rootName = useExplorerStore((s) => s.rootName);
  const entriesByDir = useExplorerStore((s) => s.entriesByDir);
  const expandedPaths = useExplorerStore((s) => s.expandedPaths);
  const isLoading = useExplorerStore((s) => s.isLoading);
  const isDragOver = useExplorerStore((s) => s.isDragOver);
  const errorMessage = useExplorerStore((s) => s.errorMessage);
  const toastMessage = useExplorerStore((s) => s.toastMessage);
  const dialog = useExplorerStore((s) => s.dialog);
  const clipboard = useExplorerStore((s) => s.clipboard);
  const contextMenu = useExplorerStore((s) => s.contextMenu);

  const openFolderDialog = useExplorerStore((s) => s.openFolderDialog);
  const refreshAll = useExplorerStore((s) => s.refreshAll);
  const getTargetParentPath = useExplorerStore((s) => s.getTargetParentPath);
  const importFilesViaDialog = useExplorerStore((s) => s.importFilesViaDialog);
  const importDroppedPaths = useExplorerStore((s) => s.importDroppedPaths);
  const setDragOver = useExplorerStore((s) => s.setDragOver);
  const openDialog = useExplorerStore((s) => s.openDialog);
  const clearError = useExplorerStore((s) => s.clearError);
  const closeContextMenu = useExplorerStore((s) => s.closeContextMenu);
  const cutEntry = useExplorerStore((s) => s.cutEntry);
  const copyEntry = useExplorerStore((s) => s.copyEntry);
  const pasteIntoEntry = useExplorerStore((s) => s.pasteIntoEntry);
  const copyPath = useExplorerStore((s) => s.copyPath);
  const startRename = useExplorerStore((s) => s.startRename);
  const addToAntigravityChat = useExplorerStore((s) => s.addToAntigravityChat);

  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) return;
    const maxX = Math.max(8, window.innerWidth - 230);
    const maxY = Math.max(8, window.innerHeight - 310);
    menuRef.current.style.setProperty(
      '--ctx-x',
      `${Math.min(contextMenu.x, maxX)}px`,
    );
    menuRef.current.style.setProperty(
      '--ctx-y',
      `${Math.min(contextMenu.y, maxY)}px`,
    );
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const onClose = () => closeContextMenu();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeContextMenu();
    };
    window.addEventListener('click', onClose);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('click', onClose);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onClose);
    };
  }, [contextMenu, closeContextMenu]);

  const flatNodes = useMemo(
    () =>
      rootPath
        ? flattenExplorerTree(rootPath, entriesByDir, expandedPaths)
        : [],
    [rootPath, entriesByDir, expandedPaths],
  );

  const renderTreeRow = useCallback((node: FlattenedTreeNode) => {
    if (node.kind === 'empty') {
      return <EmptyFolderRow depth={node.depth} />;
    }
    return (
      <FileTreeItem
        entry={node.entry}
        depth={node.depth}
        isExpanded={node.isExpanded}
      />
    );
  }, []);

  const getNodeKey = useCallback((node: FlattenedTreeNode) => node.key, []);
  const sidebarRef = useRef<HTMLDivElement | null>(null);

  // Native Tauri v2 Drag-and-Drop file import scoped strictly to the Explorer sidebar
  useEffect(() => {
    if (!rootPath || !isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const isInsideSidebar = (pos?: { x: number; y: number }): boolean => {
      const el = sidebarRef.current;
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      if (!pos) return true;
      const dpr = window.devicePixelRatio || 1;
      const x = pos.x / dpr;
      const y = pos.y / dpr;
      return (
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top &&
        y <= rect.bottom
      );
    };

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          setDragOver(isInsideSidebar(payload.position));
        } else if (payload.type === 'leave') {
          setDragOver(false);
        } else if (payload.type === 'drop') {
          setDragOver(false);
          if (isInsideSidebar(payload.position)) {
            void importDroppedPaths(payload.paths);
          }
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
    <div
      ref={sidebarRef}
      className={cn(styles.container, isDragOver && styles.dragOver)}
    >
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

      {isLoading && flatNodes.length === 0 ? (
        <div className={styles.tree}>
          <div className={styles.statusText}>Memuat folder...</div>
        </div>
      ) : flatNodes.length > 0 ? (
        <VirtualList
          items={flatNodes}
          rowHeight={EXPLORER_ROW_HEIGHT}
          overscan={10}
          getKey={getNodeKey}
          renderRow={renderTreeRow}
          className={styles.tree}
          role="tree"
          ariaLabel="File Explorer"
        />
      ) : (
        <div className={styles.tree} role="tree" aria-label="File Explorer">
          <div className={styles.statusText}>Folder kosong</div>
        </div>
      )}

      {isDragOver ? (
        <div className={styles.dropHint}>Lepas file untuk mengimpor ke proyek</div>
      ) : null}

      {contextMenu ? (
        <div
          ref={menuRef}
          className={styles.contextMenu}
          role="menu"
          aria-label="Explorer Context Menu"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => cutEntry(contextMenu.entry)}
          >
            <Scissors size={13} />
            <span>Cut</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => copyEntry(contextMenu.entry)}
          >
            <Copy size={13} />
            <span>Copy</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            disabled={!clipboard}
            onClick={() => void pasteIntoEntry(contextMenu.entry)}
          >
            <ClipboardPaste size={13} />
            <span>Paste</span>
          </button>

          <div className={styles.ctxDivider} role="separator" />

          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => void copyPath(contextMenu.entry, false)}
          >
            <Link2 size={13} />
            <span>Copy Path</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => void copyPath(contextMenu.entry, true)}
          >
            <FileCode2 size={13} />
            <span>Copy Relative Path</span>
          </button>

          <div className={styles.ctxDivider} role="separator" />

          <button
            type="button"
            role="menuitem"
            className={styles.ctxItem}
            onClick={() => startRename(contextMenu.entry)}
          >
            <Pencil size={13} />
            <span>Rename</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={cn(styles.ctxItem, styles.ctxItemDanger)}
            onClick={() => {
              closeContextMenu();
              openDialog({ kind: 'delete', entry: contextMenu.entry });
            }}
          >
            <Trash2 size={13} />
            <span>Delete</span>
          </button>

          <div className={styles.ctxDivider} role="separator" />

          <button
            type="button"
            role="menuitem"
            className={cn(styles.ctxItem, styles.ctxItemAccent)}
            onClick={() => addToAntigravityChat(contextMenu.entry)}
          >
            <Sparkles size={13} />
            <span>Add to Antigravity Chat</span>
          </button>
        </div>
      ) : null}

      <ExplorerDialog />
    </div>
  );
}
