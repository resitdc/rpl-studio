import { useEffect, useRef } from 'react';
import { Code2, File as FileIcon, X } from 'lucide-react';
import { cn } from '@/utils/cn';
import { getFileIconSrc } from '@/utils/file-icon';
import { useEditorStore } from '../store/editor-store';
import styles from './EditorTabBar.module.scss';

export function EditorTabBar() {
  const tabs = useEditorStore((s) => s.tabs);
  const activePath = useEditorStore((s) => s.activePath);
  const isLowEndMode = useEditorStore((s) => s.isLowEndMode);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const requestCloseTab = useEditorStore((s) => s.requestCloseTab);

  const activeTabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeTabRef.current && typeof activeTabRef.current.scrollIntoView === 'function') {
      activeTabRef.current.scrollIntoView({
        behavior: isLowEndMode ? 'auto' : 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [activePath, isLowEndMode]);

  if (tabs.length === 0) return null;

  return (
    <div className={styles.tabBar} role="tablist" aria-label="Editor Tabs">
      {tabs.map((tab) => {
        const isActive = tab.path === activePath;
        const iconSrc = getFileIconSrc(tab.fileName);
        const isRpl = tab.fileName.toLowerCase().endsWith('.rpl');

        return (
          <div
            key={tab.path}
            ref={isActive ? activeTabRef : null}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            className={cn(styles.tab, isActive && styles.tabActive)}
            title={tab.path}
            onClick={() => void setActiveTab(tab.path)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void setActiveTab(tab.path);
              }
            }}
          >
            <span className={styles.icon}>
              {isRpl ? (
                <Code2 size={14} className={styles.rplIcon} />
              ) : iconSrc ? (
                <img src={iconSrc} alt="" className={styles.fileSvg} />
              ) : (
                <FileIcon size={14} className={styles.genericIcon} />
              )}
            </span>

            <span className={styles.title}>{tab.fileName}</span>

            <button
              type="button"
              className={cn(
                styles.closeBtn,
                tab.isModified && styles.modifiedBtn,
                !isActive && !tab.isModified && styles.closeBtnInactive,
              )}
              title={tab.isModified ? 'Belum disimpan (klik untuk tutup)' : 'Tutup tab'}
              aria-label={`Tutup ${tab.fileName}`}
              onClick={(e) => {
                e.stopPropagation();
                requestCloseTab(tab.path);
              }}
            >
              {tab.isModified ? <span className={styles.dirtyDot} /> : <X size={13} />}
            </button>
          </div>
        );
      })}
    </div>
  );
}
