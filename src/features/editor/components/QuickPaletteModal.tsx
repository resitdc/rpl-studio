import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Command, FileCode2, Search } from 'lucide-react';
import { commandRegistry } from '@/core/commands';
import { eventBus } from '@/core/events';
import { cn } from '@/utils/cn';
import {
  listWorkspaceFiles,
  type WorkspaceFileItem,
} from '../services/editor-ipc';
import { usePaletteStore } from '../store/palette-store';
import styles from './QuickPaletteModal.module.scss';

function fuzzyMatch(query: string, candidate: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const target = candidate.toLowerCase();
  if (target.includes(q)) return true;
  let qi = 0;
  for (let i = 0; i < target.length && qi < q.length; i += 1) {
    if (target[i] === q[qi]) qi += 1;
  }
  return qi === q.length;
}

export function QuickPaletteModal() {
  const isOpen = usePaletteStore((s) => s.isOpen);
  const mode = usePaletteStore((s) => s.mode);
  const workspaceRoot = usePaletteStore((s) => s.workspaceRoot);
  const openPalette = usePaletteStore((s) => s.openPalette);
  const closePalette = usePaletteStore((s) => s.closePalette);

  const [query, setQuery] = useState('');
  const [files, setFiles] = useState<WorkspaceFileItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Global shortcuts: Ctrl/Cmd+P (Quick Open) & Ctrl/Cmd+Shift+P (Command Palette)
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'p') {
        if (!usePaletteStore.getState().workspaceRoot) return;
        e.preventDefault();
        openPalette(e.shiftKey ? 'commands' : 'files');
      } else if (e.key === 'Escape' && usePaletteStore.getState().isOpen) {
        e.preventDefault();
        setQuery('');
        setSelectedIndex(0);
        closePalette();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openPalette, closePalette]);

  // Load workspace files whenever Quick Open opens
  useEffect(() => {
    eventBus.emit('ui:modalVisibilityChanged', { open: isOpen });
    if (!isOpen) return;
    let active = true;
    const load = async () => {
      if (workspaceRoot) {
        try {
          const list = await listWorkspaceFiles(workspaceRoot);
          if (active) setFiles(list);
        } catch {
          if (active) setFiles([]);
        }
      } else if (active) {
        setFiles([]);
      }
    };
    void load();
    setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      active = false;
    };
  }, [isOpen, workspaceRoot]);

  const effectiveMode =
    query.startsWith('>') ? 'commands' : mode;
  const cleanQuery = query.startsWith('>') ? query.slice(1).trim() : query.trim();

  const commandItems = useMemo(() => {
    if (!isOpen || effectiveMode !== 'commands') return [];
    return commandRegistry
      .list()
      .filter((cmd) =>
        fuzzyMatch(cleanQuery, `${cmd.category ?? ''} ${cmd.title} ${cmd.id}`),
      );
  }, [isOpen, effectiveMode, cleanQuery]);

  const fileItems = useMemo(() => {
    if (!isOpen || effectiveMode !== 'files') return [];
    return files
      .filter((f) => fuzzyMatch(cleanQuery, `${f.fileName} ${f.relativePath}`))
      .slice(0, 60);
  }, [isOpen, effectiveMode, files, cleanQuery]);

  const totalCount =
    effectiveMode === 'commands' ? commandItems.length : fileItems.length;
  const clampedIdx = totalCount > 0 ? Math.min(selectedIndex, totalCount - 1) : 0;

  if (!isOpen) return null;

  const handleClose = () => {
    setQuery('');
    setSelectedIndex(0);
    closePalette();
  };

  const executeSelection = (idx: number) => {
    if (effectiveMode === 'commands') {
      const cmd = commandItems[idx];
      if (!cmd) return;
      handleClose();
      void commandRegistry.execute(cmd.id);
    } else {
      const file = fileItems[idx];
      if (!file) return;
      handleClose();
      eventBus.emit('file:openRequested', { path: file.path });
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalCount > 0) setSelectedIndex((clampedIdx + 1) % totalCount);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalCount > 0) {
        setSelectedIndex((clampedIdx - 1 + totalCount) % totalCount);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeSelection(clampedIdx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleClose();
    }
  };

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={handleClose}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={
          effectiveMode === 'commands' ? 'Command Palette' : 'Quick Open File'
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.searchBar}>
          {effectiveMode === 'commands' ? (
            <Command size={15} className={styles.searchIcon} />
          ) : (
            <Search size={15} className={styles.searchIcon} />
          )}
          <input
            ref={inputRef}
            type="text"
            className={styles.searchInput}
            aria-label={
              effectiveMode === 'commands'
                ? 'Cari perintah...'
                : 'Cari file proyek...'
            }
            placeholder={
              effectiveMode === 'commands'
                ? 'Ketik perintah (mis. Simpan, Rapikan, Terminal)...'
                : 'Ketik nama file untuk dibuka (atau ketik > untuk perintah)...'
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <span className={styles.modeBadge}>
            {effectiveMode === 'commands' ? 'PERINTAH' : 'QUICK OPEN'}
          </span>
        </div>

        <div className={styles.list} role="listbox">
          {totalCount === 0 ? (
            <div className={styles.empty}>Tidak ada hasil yang cocok.</div>
          ) : effectiveMode === 'commands' ? (
            commandItems.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={idx === clampedIdx}
                className={cn(
                  styles.item,
                  idx === clampedIdx && styles.itemActive,
                )}
                onClick={() => executeSelection(idx)}
              >
                <div className={styles.itemMain}>
                  <Command size={13} className={styles.searchIcon} />
                  <span className={styles.itemTitle}>
                    {cmd.category ? `${cmd.category}: ${cmd.title}` : cmd.title}
                  </span>
                </div>
                {cmd.shortcut ? (
                  <span className={styles.shortcut}>{cmd.shortcut}</span>
                ) : null}
              </button>
            ))
          ) : (
            fileItems.map((file, idx) => (
              <button
                key={file.path}
                type="button"
                role="option"
                aria-selected={idx === clampedIdx}
                className={cn(
                  styles.item,
                  idx === clampedIdx && styles.itemActive,
                )}
                onClick={() => executeSelection(idx)}
              >
                <div className={styles.itemMain}>
                  <FileCode2 size={13} className={styles.searchIcon} />
                  <span className={styles.itemTitle}>{file.fileName}</span>
                  <span className={styles.itemSub}>{file.relativePath}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
