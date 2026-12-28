import { memo } from 'react';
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
import { useExplorerStore } from '../store/explorer-store';
import type { FsEntry } from '../types/explorer.types';
import styles from './FileTreeItem.module.scss';

const MAX_VISUAL_DEPTH = 12;

function depthClassName(depth: number): string | undefined {
  const clamped = Math.min(MAX_VISUAL_DEPTH, Math.max(0, depth));
  return styles[`depth${clamped}`];
}

interface FileTreeItemProps {
  entry: FsEntry;
  depth?: number;
  isExpanded?: boolean;
}

export const FileTreeItem = memo(function FileTreeItem({
  entry,
  depth = 0,
  isExpanded = false,
}: FileTreeItemProps) {
  const isSelected = useExplorerStore((s) => s.selectedPath === entry.path);
  const toggleDir = useExplorerStore((s) => s.toggleDir);
  const selectEntry = useExplorerStore((s) => s.selectEntry);
  const openDialog = useExplorerStore((s) => s.openDialog);

  const iconSrc = entry.isDir ? null : getFileIconSrc(entry.extension);

  const handleRowClick = () => {
    if (entry.isDir) {
      void toggleDir(entry);
    } else {
      selectEntry(entry);
    }
  };

  return (
    <div
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={entry.isDir ? isExpanded : undefined}
      aria-level={depth + 1}
      tabIndex={0}
      className={cn(styles.row, depthClassName(depth), isSelected && styles.selected)}
      onClick={handleRowClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleRowClick();
        }
      }}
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

      <span className={styles.name}>{entry.name}</span>

      <span className={styles.actions} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={styles.actionBtn}
          title="Rename"
          aria-label={`Rename ${entry.name}`}
          onClick={() => openDialog({ kind: 'rename', entry })}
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
    </div>
  );
});

export function EmptyFolderRow({ depth }: { depth: number }) {
  return (
    <div className={cn(styles.emptyFolder, depthClassName(depth))}>
      Folder kosong
    </div>
  );
}
