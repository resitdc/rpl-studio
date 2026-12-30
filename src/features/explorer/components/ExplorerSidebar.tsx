import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  ClipboardPaste,
  Copy,
  File as FileIcon,
  FileCode2,
  FilePlus,
  Folder,
  FolderInput,
  FolderPlus,
  Link2,
  Pencil,
  RefreshCw,
  Scissors,
  Trash2,
  Upload,
} from 'lucide-react';
import { AntigravityIcon, Button, VirtualList } from '@/components/ui';
import { isTauriRuntime } from '@/core/ipc';
import { cn } from '@/utils/cn';
import {
  canDropEntryIntoDir,
  extractBaseName,
  useExplorerStore,
} from '../store/explorer-store';
import type { FsEntry } from '../types/explorer.types';
import {
  flattenExplorerTree,
  type FlattenedTreeNode,
} from '../utils/flatten-tree';
import { ExplorerDialog } from './ExplorerDialog';
import { EmptyFolderRow, FileTreeItem } from './FileTreeItem';
import styles from './ExplorerSidebar.module.scss';

const EXPLORER_ROW_HEIGHT = 26;
const DRAG_THRESHOLD_PX = 6;
const TOUCH_LONG_PRESS_MS = 220;
const AUTO_EXPAND_HOVER_MS = 550;
const EDGE_SCROLL_ZONE_PX = 28;

interface ActivePointerDrag {
  pointerId: number;
  pointerType: string;
  entry: FsEntry;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  isDragging: boolean;
  longPressTimer: ReturnType<typeof setTimeout> | null;
  autoExpandTimer: ReturnType<typeof setTimeout> | null;
  autoExpandDir: string | null;
  scrollRaf: number | null;
}

export function ExplorerSidebar() {
  const rootPath = useExplorerStore((s) => s.rootPath);
  const rootName = useExplorerStore((s) => s.rootName);
  const entriesByDir = useExplorerStore((s) => s.entriesByDir);
  const expandedPaths = useExplorerStore((s) => s.expandedPaths);
  const isLoading = useExplorerStore((s) => s.isLoading);
  const isDragOver = useExplorerStore((s) => s.isDragOver);
  const draggingEntry = useExplorerStore((s) => s.draggingEntry);
  const dropTargetDir = useExplorerStore((s) => s.dropTargetDir);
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
  const startInternalDrag = useExplorerStore((s) => s.startInternalDrag);
  const setDropTargetDir = useExplorerStore((s) => s.setDropTargetDir);
  const endInternalDrag = useExplorerStore((s) => s.endInternalDrag);
  const moveEntryByDrag = useExplorerStore((s) => s.moveEntryByDrag);
  const toggleDir = useExplorerStore((s) => s.toggleDir);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<ActivePointerDrag | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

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

  const updateGhostPosition = useCallback((x: number, y: number) => {
    const el = ghostRef.current;
    if (!el) return;
    el.style.setProperty('--drag-x', `${x + 12}px`);
    el.style.setProperty('--drag-y', `${y + 12}px`);
  }, []);

  const clearAutoExpand = useCallback((state: ActivePointerDrag) => {
    if (state.autoExpandTimer) {
      clearTimeout(state.autoExpandTimer);
      state.autoExpandTimer = null;
    }
    state.autoExpandDir = null;
  }, []);

  const resolveDropDirAtPoint = useCallback(
    (clientX: number, clientY: number, state: ActivePointerDrag): string | null => {
      const sidebar = sidebarRef.current;
      const currentRoot = useExplorerStore.getState().rootPath;
      if (!sidebar || !currentRoot) {
        clearAutoExpand(state);
        return null;
      }

      const rect = sidebar.getBoundingClientRect();
      const insideSidebar =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;

      if (!insideSidebar) {
        clearAutoExpand(state);
        return null;
      }

      const hit =
        typeof document.elementFromPoint === 'function'
          ? (document.elementFromPoint(clientX, clientY) as HTMLElement | null)
          : null;

      let candidateDir: string | null = null;
      const dropEl = hit?.closest<HTMLElement>('[data-explorer-drop-dir]');

      if (dropEl && sidebar.contains(dropEl)) {
        candidateDir = dropEl.getAttribute('data-explorer-drop-dir');
        const entryPath = dropEl.getAttribute('data-explorer-entry-path');
        const isDir = dropEl.getAttribute('data-explorer-is-dir') === 'true';
        const isExpanded = Boolean(
          entryPath && useExplorerStore.getState().expandedPaths[entryPath],
        );

        if (
          isDir &&
          entryPath &&
          !isExpanded &&
          canDropEntryIntoDir(state.entry, entryPath)
        ) {
          if (state.autoExpandDir !== entryPath) {
            clearAutoExpand(state);
            state.autoExpandDir = entryPath;
            state.autoExpandTimer = setTimeout(() => {
              const allEntries = Object.values(
                useExplorerStore.getState().entriesByDir,
              ).flat();
              const folderEntry = allEntries.find((e) => e.path === entryPath);
              if (folderEntry && folderEntry.isDir) {
                void toggleDir(folderEntry);
              }
            }, AUTO_EXPAND_HOVER_MS);
          }
        } else {
          clearAutoExpand(state);
        }
      } else {
        // Empty space inside tree or project header -> move to workspace root folder
        clearAutoExpand(state);
        candidateDir = currentRoot;
      }

      if (candidateDir && canDropEntryIntoDir(state.entry, candidateDir)) {
        return candidateDir;
      }
      return null;
    },
    [clearAutoExpand, toggleDir],
  );

  const cleanupDragSession = useCallback(
    (
      onMove: (ev: PointerEvent) => void,
      onUp: (ev: PointerEvent) => void,
      onCancel: (ev: PointerEvent) => void,
      onKey: (ev: KeyboardEvent) => void,
    ) => {
      const state = dragRef.current;
      if (state) {
        if (state.longPressTimer) clearTimeout(state.longPressTimer);
        clearAutoExpand(state);
        if (state.scrollRaf !== null) cancelAnimationFrame(state.scrollRaf);
      }
      dragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey);
    },
    [clearAutoExpand],
  );

  // Ensure drag state is cleared on unmount
  useEffect(() => {
    return () => {
      const state = dragRef.current;
      if (state) {
        if (state.longPressTimer) clearTimeout(state.longPressTimer);
        if (state.autoExpandTimer) clearTimeout(state.autoExpandTimer);
        if (state.scrollRaf !== null) cancelAnimationFrame(state.scrollRaf);
        dragRef.current = null;
      }
      endInternalDrag();
    };
  }, [endInternalDrag]);

  // Keep ghost positioned immediately on initial render of drag pill
  useLayoutEffect(() => {
    if (draggingEntry && dragRef.current) {
      updateGhostPosition(dragRef.current.lastX, dragRef.current.lastY);
    }
  }, [draggingEntry, updateGhostPosition]);

  const handleItemPointerDown = useCallback(
    (entry: FsEntry, e: ReactPointerEvent<HTMLDivElement>) => {
      if (typeof e.button === 'number' && e.button !== 0) return;
      if (useExplorerStore.getState().renamingPath) return;
      if (dragRef.current) return;

      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, input')) return;

      const pointerId = typeof e.pointerId === 'number' ? e.pointerId : 0;
      const pointerType = e.pointerType || 'mouse';

      const state: ActivePointerDrag = {
        pointerId,
        pointerType,
        entry,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        isDragging: false,
        longPressTimer: null,
        autoExpandTimer: null,
        autoExpandDir: null,
        scrollRaf: null,
      };
      dragRef.current = state;

      const startEdgeScrollLoop = () => {
        let lastFrameTime = performance.now();
        const tick = (now: number) => {
          const cur = dragRef.current;
          if (!cur || !cur.isDragging) return;
          const dt = Math.min(48, Math.max(0, now - lastFrameTime));
          lastFrameTime = now;

          const treeEl =
            sidebarRef.current?.querySelector<HTMLElement>('[role="tree"]');
          if (treeEl && treeEl.scrollHeight > treeEl.clientHeight) {
            const rect = treeEl.getBoundingClientRect();
            const topDist = cur.lastY - rect.top;
            const bottomDist = rect.bottom - cur.lastY;
            let delta = 0;
            if (topDist < EDGE_SCROLL_ZONE_PX && cur.lastY >= rect.top - 40) {
              const intensity = Math.min(
                1.5,
                (EDGE_SCROLL_ZONE_PX - topDist) / EDGE_SCROLL_ZONE_PX,
              );
              delta = -intensity * 0.35 * dt;
            } else if (
              bottomDist < EDGE_SCROLL_ZONE_PX &&
              cur.lastY <= rect.bottom + 40
            ) {
              const intensity = Math.min(
                1.5,
                (EDGE_SCROLL_ZONE_PX - bottomDist) / EDGE_SCROLL_ZONE_PX,
              );
              delta = intensity * 0.35 * dt;
            }
            if (delta !== 0) {
              treeEl.scrollTop += delta;
              const nextDir = resolveDropDirAtPoint(cur.lastX, cur.lastY, cur);
              setDropTargetDir(nextDir);
            }
          }
          cur.scrollRaf = requestAnimationFrame(tick);
        };
        state.scrollRaf = requestAnimationFrame(tick);
      };

      const activateDrag = () => {
        if (dragRef.current !== state || state.isDragging) return;
        state.isDragging = true;
        startInternalDrag(state.entry);
        updateGhostPosition(state.lastX, state.lastY);
        const dir = resolveDropDirAtPoint(state.lastX, state.lastY, state);
        setDropTargetDir(dir);
        startEdgeScrollLoop();
      };

      const onMove = (ev: PointerEvent) => {
        const evId = typeof ev.pointerId === 'number' ? ev.pointerId : 0;
        if (evId !== state.pointerId) return;
        state.lastX = ev.clientX;
        state.lastY = ev.clientY;

        if (!state.isDragging) {
          const dist = Math.hypot(
            ev.clientX - state.startX,
            ev.clientY - state.startY,
          );
          if (state.pointerType === 'touch') {
            if (dist > 8) {
              cleanupDragSession(onMove, onUp, onCancel, onKey);
            }
            return;
          }
          if (dist >= DRAG_THRESHOLD_PX) {
            activateDrag();
          }
          return;
        }

        ev.preventDefault();
        updateGhostPosition(ev.clientX, ev.clientY);
        const nextDir = resolveDropDirAtPoint(ev.clientX, ev.clientY, state);
        setDropTargetDir(nextDir);
      };

      const onUp = (ev: PointerEvent) => {
        const evId = typeof ev.pointerId === 'number' ? ev.pointerId : 0;
        if (evId !== state.pointerId) return;
        const wasDragging = state.isDragging;
        const finalTargetDir = wasDragging
          ? (resolveDropDirAtPoint(ev.clientX, ev.clientY, state) ??
            useExplorerStore.getState().dropTargetDir)
          : null;
        const draggedEntry = state.entry;

        cleanupDragSession(onMove, onUp, onCancel, onKey);
        if (wasDragging) {
          suppressClickUntilRef.current = Date.now() + 250;
          endInternalDrag();
          if (finalTargetDir && canDropEntryIntoDir(draggedEntry, finalTargetDir)) {
            void moveEntryByDrag(draggedEntry.path, finalTargetDir);
          }
        }
      };

      const onCancel = (ev: PointerEvent) => {
        const evId = typeof ev.pointerId === 'number' ? ev.pointerId : 0;
        if (evId !== state.pointerId) return;
        const wasDragging = state.isDragging;
        cleanupDragSession(onMove, onUp, onCancel, onKey);
        if (wasDragging) {
          endInternalDrag();
        }
      };

      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          const wasDragging = state.isDragging;
          cleanupDragSession(onMove, onUp, onCancel, onKey);
          if (wasDragging) {
            endInternalDrag();
          }
        }
      };

      if (state.pointerType === 'touch') {
        state.longPressTimer = setTimeout(activateDrag, TOUCH_LONG_PRESS_MS);
      }

      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);
    },
    [
      cleanupDragSession,
      endInternalDrag,
      moveEntryByDrag,
      resolveDropDirAtPoint,
      setDropTargetDir,
      startInternalDrag,
      updateGhostPosition,
    ],
  );

  const renderTreeRow = useCallback(
    (node: FlattenedTreeNode) => {
      if (node.kind === 'empty') {
        return <EmptyFolderRow depth={node.depth} parentPath={node.parentPath} />;
      }
      return (
        <FileTreeItem
          entry={node.entry}
          depth={node.depth}
          isExpanded={node.isExpanded}
          onItemPointerDown={handleItemPointerDown}
          suppressClickUntilRef={suppressClickUntilRef}
        />
      );
    },
    [handleItemPointerDown],
  );

  const getNodeKey = useCallback((node: FlattenedTreeNode) => node.key, []);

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

  const isRootDropTarget = Boolean(
    draggingEntry && dropTargetDir && rootPath && dropTargetDir === rootPath,
  );
  const dropTargetLabel = dropTargetDir
    ? dropTargetDir === rootPath
      ? (rootName ?? extractBaseName(dropTargetDir))
      : extractBaseName(dropTargetDir)
    : null;

  return (
    <div
      ref={sidebarRef}
      className={cn(
        styles.container,
        isDragOver && styles.dragOver,
        draggingEntry && styles.draggingActive,
        isRootDropTarget && styles.rootDropActive,
      )}
    >
      <div className={styles.toolbar} data-explorer-root-drop="true">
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
      ) : draggingEntry ? (
        <div className={styles.dropHint} role="status">
          {dropTargetLabel
            ? `Lepas untuk memindahkan "${draggingEntry.name}" ke ${dropTargetLabel}`
            : `Geser "${draggingEntry.name}" ke folder tujuan atau area kosong (root)`}
        </div>
      ) : null}

      {draggingEntry ? (
        <div
          ref={ghostRef}
          className={styles.dragGhost}
          aria-hidden="true"
        >
          {draggingEntry.isDir ? (
            <Folder size={13} className={styles.ghostFolderIcon} />
          ) : (
            <FileIcon size={13} className={styles.ghostFileIcon} />
          )}
          <span className={styles.ghostName}>{draggingEntry.name}</span>
          {dropTargetLabel ? (
            <span className={styles.ghostTarget}>→ {dropTargetLabel}</span>
          ) : null}
        </div>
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
            <AntigravityIcon size={13} />
            <span>Add to Antigravity Chat</span>
          </button>
        </div>
      ) : null}

      <ExplorerDialog />
    </div>
  );
}
