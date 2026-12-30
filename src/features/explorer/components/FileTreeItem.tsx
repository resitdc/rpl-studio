import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ChevronDown,
  ChevronRight,
  File as FileIcon,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
} from 'lucide-react';
import { cn } from '@/utils/cn';
import { getFileIconSrc } from '@/utils/file-icon';
import { getParentPath, useExplorerStore } from '../store/explorer-store';
import type { FsEntry } from '../types/explorer.types';
import styles from './FileTreeItem.module.scss';

const MAX_VISUAL_DEPTH = 12;

function depthClassName(depth: number): string | undefined {
  const clamped = Math.min(MAX_VISUAL_DEPTH, Math.max(0, depth));
  return styles[`depth${clamped}`];
}

interface InlineRenameInputProps {
  entry: FsEntry;
  onCommit: (nextName: string) => void;
  onCancel: () => void;
}

function InlineRenameInput({ entry, onCommit, onCancel }: InlineRenameInputProps) {
  const [draft, setDraft] = useState(entry.name);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);
  const committedRef = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Like VS Code: select filename stem without extension for files
    if (!entry.isDir) {
      const dotIdx = entry.name.lastIndexOf('.');
      if (dotIdx > 0) {
        el.setSelectionRange(0, dotIdx);
        return;
      }
    }
    el.select();
  }, [entry.isDir, entry.name]);

  const finishCommit = () => {
    if (cancelledRef.current || committedRef.current) return;
    committedRef.current = true;
    onCommit(draft);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finishCommit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelledRef.current = true;
      onCancel();
    }
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className={styles.inlineRenameInput}
      aria-label={`Rename ${entry.name} inline`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={(e) => {
        // Only commit when genuinely blurred while mounted; scrolling VirtualList out of view should not save half-typed names
        if (e.currentTarget.isConnected) {
          finishCommit();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

interface FileTreeItemProps {
  entry: FsEntry;
  depth?: number;
  isExpanded?: boolean;
  onItemPointerDown?: (
    entry: FsEntry,
    e: ReactPointerEvent<HTMLDivElement>,
  ) => void;
  suppressClickUntilRef?: MutableRefObject<number>;
}

export const FileTreeItem = memo(function FileTreeItem({
  entry,
  depth = 0,
  isExpanded = false,
  onItemPointerDown,
  suppressClickUntilRef,
}: FileTreeItemProps) {
  const isSelected = useExplorerStore((s) => s.selectedPath === entry.path);
  const isRenaming = useExplorerStore((s) => s.renamingPath === entry.path);
  const isDraggingSource = useExplorerStore(
    (s) => s.draggingEntry?.path === entry.path,
  );
  const isDropTarget = useExplorerStore(
    (s) => entry.isDir && s.dropTargetDir === entry.path,
  );
  const isCut = useExplorerStore(
    (s) => s.clipboard?.mode === 'cut' && s.clipboard.entry.path === entry.path,
  );
  const rootPath = useExplorerStore((s) => s.rootPath);
  const toggleDir = useExplorerStore((s) => s.toggleDir);
  const selectEntry = useExplorerStore((s) => s.selectEntry);
  const openDialog = useExplorerStore((s) => s.openDialog);
  const openContextMenu = useExplorerStore((s) => s.openContextMenu);
  const startRename = useExplorerStore((s) => s.startRename);
  const submitRename = useExplorerStore((s) => s.submitRename);
  const cancelInlineRename = useExplorerStore((s) => s.cancelInlineRename);
  const cutEntry = useExplorerStore((s) => s.cutEntry);
  const copyEntry = useExplorerStore((s) => s.copyEntry);
  const pasteIntoEntry = useExplorerStore((s) => s.pasteIntoEntry);

  const iconSrc = entry.isDir ? null : getFileIconSrc(entry.extension);
  const dropDir = entry.isDir
    ? entry.path
    : (getParentPath(entry.path) ?? rootPath ?? '');

  const handleRowClick = () => {
    if (isRenaming) return;
    if (suppressClickUntilRef && Date.now() < suppressClickUntilRef.current) {
      return;
    }
    if (entry.isDir) {
      void toggleDir(entry);
    } else {
      selectEntry(entry);
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isRenaming) return;
    onItemPointerDown?.(entry, e);
  };

  const handleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenu(entry, e.clientX, e.clientY);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isRenaming) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleRowClick();
    } else if (e.key === 'F2') {
      e.preventDefault();
      startRename(entry);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      cutEntry(entry);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      copyEntry(entry);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      void pasteIntoEntry(entry);
    }
  };

  return (
    <div
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={entry.isDir ? isExpanded : undefined}
      aria-level={depth + 1}
      tabIndex={0}
      data-explorer-entry-path={entry.path}
      data-explorer-is-dir={entry.isDir ? 'true' : 'false'}
      data-explorer-drop-dir={dropDir}
      className={cn(
        styles.row,
        depthClassName(depth),
        isSelected && styles.selected,
        isCut && styles.cutPending,
        isDraggingSource && styles.draggingSource,
        isDropTarget && styles.dropTargetFolder,
      )}
      onClick={handleRowClick}
      onPointerDown={handlePointerDown}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
    >
      <span className={styles.chevron}>
        {entry.isDir ? (
          isExpanded ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )
        ) : null}
      </span>

      <span className={styles.icon}>
        {entry.isDir ? (
          isExpanded ? (
            <FolderOpen size={15} className={styles.folderIcon} />
          ) : (
            <Folder size={15} className={styles.folderIcon} />
          )
        ) : iconSrc ? (
          <img src={iconSrc} alt="" className={styles.fileSvg} />
        ) : (
          <FileIcon size={14} className={styles.genericFileIcon} />
        )}
      </span>

      {isRenaming ? (
        <InlineRenameInput
          key={entry.path}
          entry={entry}
          onCommit={(nextName) => void submitRename(entry.path, nextName)}
          onCancel={cancelInlineRename}
        />
      ) : (
        <>
          <span className={styles.name}>{entry.name}</span>

          <span className={styles.actions} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className={styles.actionBtn}
              title="Rename (F2)"
              aria-label={`Rename ${entry.name}`}
              onClick={() => startRename(entry)}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className={cn(styles.actionBtn, styles.dangerBtn)}
              title="Hapus"
              aria-label={`Hapus ${entry.name}`}
              onClick={() => openDialog({ kind: 'delete', entry })}
            >
              <Trash2 size={12} />
            </button>
          </span>
        </>
      )}
    </div>
  );
});

export function EmptyFolderRow({
  depth,
  parentPath,
}: {
  depth: number;
  parentPath: string;
}) {
  const isDropTarget = useExplorerStore((s) => s.dropTargetDir === parentPath);
  return (
    <div
      data-explorer-drop-dir={parentPath}
      className={cn(
        styles.emptyFolder,
        depthClassName(depth),
        isDropTarget && styles.dropTargetFolder,
      )}
    >
      Folder kosong
    </div>
  );
}
