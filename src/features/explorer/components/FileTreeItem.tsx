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
import { useExplorerStore } from '../store/explorer-store';
import type { FsEntry } from '../types/explorer.types';
import { getFileIconSrc } from '../utils/file-icon';
import styles from './FileTreeItem.module.scss';

interface FileTreeItemProps {
  entry: FsEntry;
}

export function FileTreeItem({ entry }: FileTreeItemProps) {
  const isExpanded = useExplorerStore((s) => Boolean(s.expandedPaths[entry.path]));
  const isSelected = useExplorerStore((s) => s.selectedPath === entry.path);
  const children = useExplorerStore((s) => s.entriesByDir[entry.path]);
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
    <div className={styles.node}>
      <div
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={entry.isDir ? isExpanded : undefined}
        tabIndex={0}
        className={cn(styles.row, isSelected && styles.selected)}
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

      {entry.isDir && isExpanded ? (
        <div className={styles.children} role="group">
          {children && children.length > 0 ? (
            children.map((child) => <FileTreeItem key={child.path} entry={child} />)
          ) : (
            <div className={styles.emptyFolder}>Folder kosong</div>
          )}
        </div>
      ) : null}
    </div>
  );
}
