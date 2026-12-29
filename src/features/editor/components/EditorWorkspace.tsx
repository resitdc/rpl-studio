import { createElement, lazy, Suspense, useEffect } from 'react';
import { Code2 } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { eventBus } from '@/core/events';
import { useFeatureRegistry } from '@/core/registry';
import { triggerMonacoSelectAll } from '../services/monaco-bridge';
import { useEditorStore } from '../store/editor-store';
import { EditorTabBar } from './EditorTabBar';
import styles from './EditorWorkspace.module.scss';

// Lazy-load Monaco so the Welcome Screen pays zero Monaco parse/RAM cost.
const MonacoPane = lazy(() => import('./MonacoPane'));

export function EditorWorkspace() {
  const fileViewers = useFeatureRegistry((s) => s.fileViewers);
  const tabs = useEditorStore((s) => s.tabs);
  const activePath = useEditorStore((s) => s.activePath);
  const isLoadingActiveTab = useEditorStore((s) => s.isLoadingActiveTab);
  const fontSize = useEditorStore((s) => s.fontSize);
  const theme = useEditorStore((s) => s.theme);
  const wordWrap = useEditorStore((s) => s.wordWrap);
  const isLowEndMode = useEditorStore((s) => s.isLowEndMode);
  const pendingClosePath = useEditorStore((s) => s.pendingClosePath);
  const toastMessage = useEditorStore((s) => s.toastMessage);
  const errorMessage = useEditorStore((s) => s.errorMessage);

  const saveActiveTab = useEditorStore((s) => s.saveActiveTab);
  const requestCloseActiveTab = useEditorStore((s) => s.requestCloseActiveTab);
  const confirmCloseWithoutSave = useEditorStore((s) => s.confirmCloseWithoutSave);
  const confirmSaveAndClose = useEditorStore((s) => s.confirmSaveAndClose);
  const cancelClose = useEditorStore((s) => s.cancelClose);
  const zoomIn = useEditorStore((s) => s.zoomIn);
  const zoomOut = useEditorStore((s) => s.zoomOut);
  const clearError = useEditorStore((s) => s.clearError);

  const activeTab = activePath ? tabs.find((t) => t.path === activePath) ?? null : null;
  const activeViewer = activeTab?.viewerId
    ? fileViewers.find((v) => v.id === activeTab.viewerId) ?? null
    : null;
  const pendingCloseTab = pendingClosePath
    ? tabs.find((t) => t.path === pendingClosePath) ?? null
    : null;

  // Cross-OS Editor keyboard shortcuts (macOS Cmd/Option & Windows/Linux Ctrl/Alt):
  // - Cmd/Ctrl+S: Save, Cmd/Ctrl+W: Close tab, Cmd/Ctrl+ +/-: Zoom
  // - Cmd/Ctrl+A: Select All in editor
  // - Option+Z (macOS) / Alt+Z (Windows/Linux): Toggle Word Wrap (VS Code parity)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;

      // Option+Z (macOS produces key='Ω', code='KeyZ') / Alt+Z (Windows & Linux)
      if (
        event.altKey &&
        !mod &&
        !event.shiftKey &&
        (event.code === 'KeyZ' || event.key.toLowerCase() === 'z')
      ) {
        event.preventDefault();
        eventBus.emit('settings:toggleWordWrap');
        return;
      }

      if (!mod) return;

      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        void saveActiveTab();
      } else if (key === 'w') {
        if (useEditorStore.getState().activePath) {
          event.preventDefault();
          requestCloseActiveTab();
        }
      } else if (!event.altKey && !event.shiftKey && (event.code === 'KeyA' || key === 'a')) {
        const target = event.target instanceof Element ? event.target : null;
        const isMonacoCodeArea =
          target instanceof HTMLTextAreaElement &&
          target.classList.contains('inputarea') &&
          Boolean(target.closest('.monaco-editor'));
        const isOtherEditable =
          !isMonacoCodeArea &&
          Boolean(
            target &&
              (target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                (target instanceof HTMLElement && target.isContentEditable)),
          );
        if (isOtherEditable) return;

        const state = useEditorStore.getState();
        const currentTab = state.activePath
          ? state.tabs.find((t) => t.path === state.activePath)
          : null;
        if (currentTab && !currentTab.viewerId) {
          event.preventDefault();
          triggerMonacoSelectAll();
        }
      } else if (event.key === '=' || event.key === '+') {
        event.preventDefault();
        zoomIn();
      } else if (event.key === '-') {
        event.preventDefault();
        zoomOut();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    const unsubSelectAll = eventBus.on('editor:selectAll', () => {
      const state = useEditorStore.getState();
      const currentTab = state.activePath
        ? state.tabs.find((t) => t.path === state.activePath)
        : null;
      if (currentTab && !currentTab.viewerId) {
        triggerMonacoSelectAll();
      }
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubSelectAll();
    };
  }, [requestCloseActiveTab, saveActiveTab, zoomIn, zoomOut]);

  return (
    <div className={styles.container}>
      <EditorTabBar />

      {errorMessage ? (
        <div className={styles.errorBanner} role="alert">
          <span>{errorMessage}</span>
          <button type="button" className={styles.dismissBtn} onClick={clearError}>
            ×
          </button>
        </div>
      ) : null}

      <div className={styles.editorArea}>
        {activeTab ? (
          activeViewer ? (
            createElement(activeViewer.component, {
              key: activeTab.path,
              path: activeTab.path,
              fileName: activeTab.fileName,
            })
          ) : isLoadingActiveTab || !activeTab.isLoaded ? (
            <div className={styles.loadingState}>Memuat file...</div>
          ) : (
            <Suspense
              fallback={<div className={styles.loadingState}>Memuat editor...</div>}
            >
              <MonacoPane
                activeTab={activeTab}
                fontSize={fontSize}
                theme={theme}
                wordWrap={wordWrap}
                isLowEndMode={isLowEndMode}
              />
            </Suspense>
          )
        ) : (
          <div className={styles.emptyState}>
            <Code2 size={48} className={styles.emptyIcon} />
            <span>Tidak ada file yang dibuka</span>
          </div>
        )}

        {toastMessage ? (
          <div className={styles.toast} role="status">
            {toastMessage}
          </div>
        ) : null}
      </div>

      <Modal
        open={Boolean(pendingCloseTab)}
        title="Simpan Perubahan?"
        onClose={cancelClose}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={cancelClose}>
              Batal
            </Button>
            <Button variant="secondary" size="sm" onClick={confirmCloseWithoutSave}>
              Jangan Simpan
            </Button>
            <Button variant="primary" size="sm" onClick={() => void confirmSaveAndClose()}>
              Simpan
            </Button>
          </>
        }
      >
        <p className={styles.modalText}>
          File <strong>{pendingCloseTab?.fileName}</strong> memiliki perubahan yang belum disimpan.
        </p>
      </Modal>
    </div>
  );
}
