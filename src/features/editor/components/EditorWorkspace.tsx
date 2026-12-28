import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import { Code2 } from 'lucide-react';
import type * as Monaco from 'monaco-editor';
import { Button, Modal } from '@/components/ui';
import {
  ensureMonacoSetup,
  getMonacoThemeId,
  HTML_VOID_ELEMENTS,
} from '@/lib/monaco';
import { setActiveMonacoInstance } from '../services/monaco-bridge';
import { useEditorStore } from '../store/editor-store';
import { EditorTabBar } from './EditorTabBar';
import styles from './EditorWorkspace.module.scss';

ensureMonacoSetup();

function supportsHtmlAutoClose(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    lower.endsWith('.xml') ||
    lower.endsWith('.rpl')
  );
}

export function EditorWorkspace() {
  const tabs = useEditorStore((s) => s.tabs);
  const activePath = useEditorStore((s) => s.activePath);
  const fontSize = useEditorStore((s) => s.fontSize);
  const theme = useEditorStore((s) => s.theme);
  const wordWrap = useEditorStore((s) => s.wordWrap);
  const isLowEndMode = useEditorStore((s) => s.isLowEndMode);
  const pendingClosePath = useEditorStore((s) => s.pendingClosePath);
  const toastMessage = useEditorStore((s) => s.toastMessage);
  const errorMessage = useEditorStore((s) => s.errorMessage);

  const updateContent = useEditorStore((s) => s.updateContent);
  const updateCursor = useEditorStore((s) => s.updateCursor);
  const clearPendingLineJump = useEditorStore((s) => s.clearPendingLineJump);
  const saveActiveTab = useEditorStore((s) => s.saveActiveTab);
  const requestCloseActiveTab = useEditorStore((s) => s.requestCloseActiveTab);
  const confirmCloseWithoutSave = useEditorStore((s) => s.confirmCloseWithoutSave);
  const confirmSaveAndClose = useEditorStore((s) => s.confirmSaveAndClose);
  const cancelClose = useEditorStore((s) => s.cancelClose);
  const zoomIn = useEditorStore((s) => s.zoomIn);
  const zoomOut = useEditorStore((s) => s.zoomOut);
  const clearError = useEditorStore((s) => s.clearError);

  const activeTab = activePath ? tabs.find((t) => t.path === activePath) ?? null : null;
  const pendingCloseTab = pendingClosePath
    ? tabs.find((t) => t.path === pendingClosePath) ?? null
    : null;

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const isApplyingAutoCloseRef = useRef(false);

  // Global keyboard shortcuts matching Flutter RPL Studio (Ctrl/Cmd+S, W, +, -)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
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
      } else if (event.key === '=' || event.key === '+') {
        event.preventDefault();
        zoomIn();
      } else if (event.key === '-') {
        event.preventDefault();
        zoomOut();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [requestCloseActiveTab, saveActiveTab, zoomIn, zoomOut]);

  // Apply pending line jump when opened from Search or Go-to-Line
  useEffect(() => {
    if (!activeTab?.pendingLineJump || !editorRef.current) return;
    const line = activeTab.pendingLineJump;
    editorRef.current.revealLineInCenter(line);
    editorRef.current.setPosition({ lineNumber: line, column: 1 });
    editorRef.current.focus();
    clearPendingLineJump(activeTab.path);
  }, [activeTab?.path, activeTab?.pendingLineJump, clearPendingLineJump]);

  useEffect(() => {
    return () => {
      setActiveMonacoInstance(null);
    };
  }, []);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setActiveMonacoInstance(editor);

    editor.onDidChangeCursorPosition((ev) => {
      const currentPath = useEditorStore.getState().activePath;
      if (currentPath) {
        updateCursor(currentPath, ev.position.lineNumber, ev.position.column);
      }
    });

    // Auto-close HTML tags (matching Flutter's 14 void elements rule)
    editor.onDidChangeModelContent((ev) => {
      if (isApplyingAutoCloseRef.current) return;
      const state = useEditorStore.getState();
      if (!state.autoCloseHtmlTags || !state.activePath) return;
      if (!supportsHtmlAutoClose(state.activePath)) return;

      const change = ev.changes[0];
      if (!change || change.text !== '>') return;

      const model = editor.getModel();
      if (!model) return;

      const lineNumber = change.range.startLineNumber;
      const columnAfterGt = change.range.startColumn + 1;
      const textBefore = model.getValueInRange({
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: columnAfterGt,
      });

      if (textBefore.endsWith('/>')) return;
      const match = /<([a-zA-Z][a-zA-Z0-9-]*)[^>]*>$/.exec(textBefore);
      if (!match?.[1]) return;

      const tagName = match[1];
      if (HTML_VOID_ELEMENTS.has(tagName.toLowerCase())) return;

      const closingTag = `</${tagName}>`;
      const restOfLine = model.getValueInRange({
        startLineNumber: lineNumber,
        startColumn: columnAfterGt,
        endLineNumber: lineNumber,
        endColumn: model.getLineMaxColumn(lineNumber),
      });
      if (restOfLine.startsWith(closingTag)) return;

      isApplyingAutoCloseRef.current = true;
      try {
        editor.executeEdits('rpl-auto-close-tag', [
          {
            range: new monaco.Range(lineNumber, columnAfterGt, lineNumber, columnAfterGt),
            text: closingTag,
          },
        ]);
        editor.setPosition({ lineNumber, column: columnAfterGt });
      } finally {
        isApplyingAutoCloseRef.current = false;
      }
    });

    if (activeTab?.pendingLineJump) {
      editor.revealLineInCenter(activeTab.pendingLineJump);
      editor.setPosition({ lineNumber: activeTab.pendingLineJump, column: 1 });
      clearPendingLineJump(activeTab.path);
    }
  };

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
          <MonacoEditor
            path={activeTab.path}
            language={activeTab.language}
            value={activeTab.content}
            theme={getMonacoThemeId(theme)}
            onMount={handleEditorMount}
            onChange={(value) => {
              if (value !== undefined) {
                updateContent(activeTab.path, value);
              }
            }}
            loading={<div className={styles.loadingState}>Memuat editor...</div>}
            options={{
              fontSize,
              lineHeight: Math.round(fontSize * 1.6),
              fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
              wordWrap: wordWrap ? 'on' : 'off',
              tabSize: 2,
              insertSpaces: true,
              automaticLayout: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              renderLineHighlight: 'all',
              smoothScrolling: !isLowEndMode,
              cursorBlinking: isLowEndMode ? 'solid' : 'smooth',
              bracketPairColorization: { enabled: true },
              padding: { top: 8, bottom: 8 },
            }}
          />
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
