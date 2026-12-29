import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { eventBus } from '@/core/events';
import {
  getMonacoThemeId,
  HTML_VOID_ELEMENTS,
  RAKODA_LANGUAGE_ID,
  type StudioEditorTheme,
} from '@/lib/monaco';
import {
  configureMonacoPerformanceMode,
  ensureMonacoSetup,
} from '@/lib/monaco/setup-monaco';
import { checkRakodaDiagnostics } from '../services/editor-ipc';
import {
  bindLoadedModelVersion,
  getInitialBufferContent,
  isModelDirty,
  registerPerformanceModeApplier,
  restoreActiveViewState,
  saveActiveViewState,
  setActiveMonacoInstance,
  triggerMonacoSelectAll,
} from '../services/monaco-bridge';
import { useEditorStore } from '../store/editor-store';
import type { EditorTab } from '../types/editor.types';
import styles from './EditorWorkspace.module.scss';

ensureMonacoSetup();
registerPerformanceModeApplier(configureMonacoPerformanceMode);

function supportsHtmlAutoClose(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    lower.endsWith('.html') ||
    lower.endsWith('.htm') ||
    lower.endsWith('.xml')
  );
}

interface MonacoPaneProps {
  activeTab: EditorTab;
  fontSize: number;
  theme: StudioEditorTheme;
  wordWrap: boolean;
  isLowEndMode: boolean;
}

export default function MonacoPane({
  activeTab,
  fontSize,
  theme,
  wordWrap,
  isLowEndMode,
}: MonacoPaneProps) {
  const markTabModified = useEditorStore((s) => s.markTabModified);
  const scheduleAutoSave = useEditorStore((s) => s.scheduleAutoSave);
  const updateActiveCursor = useEditorStore((s) => s.updateActiveCursor);
  const clearPendingLineJump = useEditorStore((s) => s.clearPendingLineJump);

  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const isApplyingAutoCloseRef = useRef(false);
  const diagTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleRakodaDiagnostics = () => {
    if (diagTimerRef.current) clearTimeout(diagTimerRef.current);
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor?.getModel?.();
    const state = useEditorStore.getState();
    const tab = state.activePath
      ? state.tabs.find((t) => t.path === state.activePath)
      : null;

    if (!editor || !monaco || !model || !tab) return;
    if (
      tab.language !== RAKODA_LANGUAGE_ID ||
      state.isLowEndMode ||
      tab.isLargeFile ||
      typeof monaco.editor.setModelMarkers !== 'function'
    ) {
      if (typeof monaco.editor.setModelMarkers === 'function') {
        monaco.editor.setModelMarkers(model, 'rakoda', []);
      }
      return;
    }

    const targetPath = tab.path;
    diagTimerRef.current = setTimeout(() => {
      const latestModel = editorRef.current?.getModel?.();
      if (!latestModel || useEditorStore.getState().activePath !== targetPath) {
        return;
      }
      void checkRakodaDiagnostics(latestModel.getValue())
        .then((diags) => {
          if (
            latestModel.isDisposed() ||
            useEditorStore.getState().activePath !== targetPath
          ) {
            return;
          }
          const markers: Monaco.editor.IMarkerData[] = diags.map((d) => ({
            severity:
              d.severity === 'error'
                ? monaco.MarkerSeverity.Error
                : monaco.MarkerSeverity.Warning,
            startLineNumber: d.line,
            startColumn: d.column,
            endLineNumber: d.line,
            endColumn: Math.max(d.column + 1, d.endColumn),
            message: d.suggestion
              ? `${d.message}\n💡 Saran: ${d.suggestion}`
              : d.message,
            source: 'Rakoda',
          }));
          monaco.editor.setModelMarkers(latestModel, 'rakoda', markers);
        })
        .catch(() => {
          // Ignore diagnostics failure in non-Tauri environments
        });
    }, 250);
  };

  // Clear Rakoda diagnostics markers immediately when Low-End Mode is enabled
  useEffect(() => {
    if (!isLowEndMode) return;
    const model = editorRef.current?.getModel?.();
    const monaco = monacoRef.current;
    if (model && !model.isDisposed() && monaco && typeof monaco.editor.setModelMarkers === 'function') {
      monaco.editor.setModelMarkers(model, 'rakoda', []);
    }
  }, [isLowEndMode]);

  // Apply pending line jump when opened from Search or Go-to-Line
  useEffect(() => {
    if (!activeTab.pendingLineJump || !editorRef.current) return;
    const line = activeTab.pendingLineJump;
    editorRef.current.revealLineInCenter(line);
    editorRef.current.setPosition({ lineNumber: line, column: 1 });
    editorRef.current.focus();
    clearPendingLineJump(activeTab.path);
  }, [activeTab.path, activeTab.pendingLineJump, clearPendingLineJump]);

  // Restore saved scroll/selection view state when switching tabs
  useEffect(() => {
    if (!editorRef.current || activeTab.pendingLineJump) return;
    restoreActiveViewState(activeTab.path);
  }, [activeTab.path, activeTab.revision, activeTab.pendingLineJump]);

  useEffect(() => {
    return () => {
      if (diagTimerRef.current) clearTimeout(diagTimerRef.current);
      // Persist scroll/cursor view state before unmounting (e.g. switching to Browser/HTTP/DB)
      saveActiveViewState(useEditorStore.getState().activePath);
      setActiveMonacoInstance(null);
    };
  }, []);

  const handleEditorMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    setActiveMonacoInstance(editor, monaco);
    configureMonacoPerformanceMode(useEditorStore.getState().isLowEndMode);

    // Cross-OS shortcuts inside Monaco (macOS Cmd/Option & Windows/Linux Ctrl/Alt)
    editor.addCommand?.(
      monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyA,
      () => {
        triggerMonacoSelectAll();
      },
      'editorTextFocus',
    );
    editor.addCommand?.(monaco.KeyMod.Alt | monaco.KeyCode.KeyZ, () => {
      eventBus.emit('settings:toggleWordWrap');
    });

    const bindCurrentModel = () => {
      const state = useEditorStore.getState();
      const currentPath = state.activePath;
      const model = editor.getModel();
      if (!currentPath || !model) return;
      const tab = state.tabs.find((t) => t.path === currentPath);
      if (tab) {
        bindLoadedModelVersion(currentPath, model, tab.isModified);
      }
    };

    bindCurrentModel();
    scheduleRakodaDiagnostics();
    editor.onDidChangeModel(() => {
      bindCurrentModel();
      scheduleRakodaDiagnostics();
    });

    editor.onDidChangeCursorPosition((ev) => {
      const currentPath = useEditorStore.getState().activePath;
      if (currentPath) {
        updateActiveCursor(currentPath, ev.position.lineNumber, ev.position.column);
      }
    });

    const emitLiveSnapshot = () => {
      if (!eventBus.hasListeners('editor:contentChanged')) return;
      const state = useEditorStore.getState();
      const currentPath = state.activePath;
      const model = editor.getModel();
      if (!currentPath || !model) return;
      const tab = state.tabs.find((t) => t.path === currentPath);
      if (!tab || tab.viewerId || tab.isLargeFile) return;

      const sel = editor.getSelection();
      const startLine = sel?.startLineNumber ?? 1;
      const startCol = sel?.startColumn ?? 1;
      const endLine = sel?.endLineNumber ?? startLine;
      const endCol = sel?.endColumn ?? startCol;
      const selectionStart = model.getOffsetAt({ lineNumber: startLine, column: startCol });
      const selectionEnd = model.getOffsetAt({ lineNumber: endLine, column: endCol });

      eventBus.emit('editor:contentChanged', {
        path: tab.path,
        fileName: tab.fileName,
        content: model.getValue(),
        selectionStart,
        selectionEnd,
        selectionStartLine: startLine,
        selectionStartColumn: startCol,
        selectionEndLine: endLine,
        selectionEndColumn: endCol,
      });
    };

    editor.onDidChangeCursorSelection(() => {
      emitLiveSnapshot();
    });

    // O(1) dirty check via Monaco alternativeVersionId (zero getValue() on keystroke!)
    editor.onDidChangeModelContent((ev) => {
      const state = useEditorStore.getState();
      const currentPath = state.activePath;
      const model = editor.getModel();
      if (!currentPath || !model) return;

      const dirty = isModelDirty(currentPath, model);
      markTabModified(currentPath, dirty);
      scheduleAutoSave(currentPath);
      emitLiveSnapshot();
      scheduleRakodaDiagnostics();

      if (isApplyingAutoCloseRef.current) return;
      const tab = state.tabs.find((t) => t.path === currentPath);
      if (!state.autoCloseHtmlTags || tab?.isLargeFile) return;
      if (!supportsHtmlAutoClose(currentPath)) return;

      const change = ev.changes[0];
      if (!change || change.text !== '>') return;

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

    const latestState = useEditorStore.getState();
    const mountedTab = latestState.tabs.find((t) => t.path === latestState.activePath);
    if (mountedTab?.pendingLineJump) {
      editor.revealLineInCenter(mountedTab.pendingLineJump);
      editor.setPosition({ lineNumber: mountedTab.pendingLineJump, column: 1 });
      clearPendingLineJump(mountedTab.path);
    } else if (mountedTab) {
      restoreActiveViewState(mountedTab.path);
    }
  };

  const isHeavyGuard = activeTab.isLargeFile;
  const isLite = isLowEndMode || isHeavyGuard;
  const initialContent = getInitialBufferContent(activeTab.path);

  return (
    <MonacoEditor
      path={activeTab.path}
      defaultLanguage={activeTab.language}
      defaultValue={initialContent}
      keepCurrentModel
      theme={getMonacoThemeId(theme)}
      onMount={handleEditorMount}
      loading={<div className={styles.loadingState}>Memuat editor...</div>}
      options={{
        fontSize,
        lineHeight: Math.round(fontSize * 1.6),
        fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
        wordWrap: wordWrap && !isHeavyGuard ? 'on' : 'off',
        tabSize: 2,
        insertSpaces: true,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        largeFileOptimizations: true,
        maxTokenizationLineLength: isHeavyGuard ? 4000 : 10000,
        renderLineHighlight: isHeavyGuard ? 'none' : 'all',
        smoothScrolling: !isLite,
        cursorBlinking: isLite ? 'solid' : 'smooth',
        bracketPairColorization: { enabled: !isLite },
        folding: !isLite,
        occurrencesHighlight: isLite ? 'off' : 'singleFile',
        selectionHighlight: !isHeavyGuard,
        matchBrackets: isHeavyGuard ? 'never' : 'always',
        quickSuggestions: !isHeavyGuard,
        suggestOnTriggerCharacters: !isHeavyGuard,
        codeLens: false,
        links: !isHeavyGuard,
        renderValidationDecorations: isLowEndMode ? 'off' : 'editable',
        renderWhitespace: 'none',
        padding: { top: 8, bottom: 8 },
      }}
    />
  );
}
