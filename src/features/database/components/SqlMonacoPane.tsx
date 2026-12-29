import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { eventBus } from '@/core/events';
import { ensureMonacoSetup } from '@/lib/monaco/setup-monaco';
import type { SqlDiagnostic } from '../utils/sql-diagnostics';
import styles from './DatabaseWorkspace.module.scss';

ensureMonacoSetup();

interface SqlMonacoPaneProps {
  tabId: string;
  value: string;
  diagnostics?: SqlDiagnostic[];
  focusLocation?: { line: number; column: number; nonce: number } | null;
  onChange: (val: string) => void;
  onRun: () => void;
}

export default function SqlMonacoPane({
  tabId,
  value,
  diagnostics = [],
  focusLocation = null,
  onChange,
  onRun,
}: SqlMonacoPaneProps) {
  const onRunRef = useRef(onRun);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);

  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);

  useEffect(() => {
    const unsubSelectAll = eventBus.on('editor:selectAll', () => {
      const editor = editorRef.current;
      if (!editor) return;
      const model = editor.getModel?.();
      if (model && typeof model.getFullModelRange === 'function') {
        editor.focus();
        editor.setSelection(model.getFullModelRange());
      }
    });
    const unsubUndo = eventBus.on('editor:undo', () => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      editor.trigger('keyboard', 'undo', null);
    });
    const unsubRedo = eventBus.on('editor:redo', () => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      editor.trigger('keyboard', 'redo', null);
    });
    return () => {
      unsubSelectAll();
      unsubUndo();
      unsubRedo();
    };
  }, []);

  // Push live Indonesian SQL diagnostics as Monaco squiggly markers
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel?.();
    if (!model || typeof monaco.editor?.setModelMarkers !== 'function') return;

    const markers: Monaco.editor.IMarkerData[] = diagnostics.map((d) => ({
      severity:
        d.severity === 'error'
          ? monaco.MarkerSeverity.Error
          : d.severity === 'warning'
            ? monaco.MarkerSeverity.Warning
            : monaco.MarkerSeverity.Info,
      message: `${d.title}\n${d.message}\nSaran: ${d.suggestion}`,
      startLineNumber: Math.max(1, d.startLine),
      startColumn: Math.max(1, d.startColumn),
      endLineNumber: Math.max(1, d.endLine),
      endColumn: Math.max(2, d.endColumn),
      source: 'RPL SQL Analyzer',
    }));

    monaco.editor.setModelMarkers(model, 'rpl-sql-analyzer', markers);
  }, [diagnostics, value]);

  // Jump to diagnostic line & column when clicked
  useEffect(() => {
    if (!focusLocation) return;
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.setPosition?.({
      lineNumber: Math.max(1, focusLocation.line),
      column: Math.max(1, focusLocation.column),
    });
    editor.revealPositionInCenter?.({
      lineNumber: Math.max(1, focusLocation.line),
      column: Math.max(1, focusLocation.column),
    });
  }, [focusLocation]);

  useEffect(() => {
    return () => {
      const editor = editorRef.current;
      const monaco = monacoRef.current;
      const model = editor?.getModel?.();
      if (model && monaco && typeof monaco.editor?.setModelMarkers === 'function') {
        monaco.editor.setModelMarkers(model, 'rpl-sql-analyzer', []);
      }
      editorRef.current = null;
      monacoRef.current = null;
    };
  }, []);

  const handleMount: OnMount = (editor: Monaco.editor.IStandaloneCodeEditor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    editor.addCommand?.(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onRunRef.current();
    });
    editor.addCommand?.(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyA, () => {
      const model = editor.getModel?.();
      if (model && typeof model.getFullModelRange === 'function') {
        editor.focus();
        editor.setSelection(model.getFullModelRange());
      }
    });
  };

  return (
    <MonacoEditor
      path={`inmemory://rpl-sql/${tabId}.sql`}
      language="sql"
      value={value}
      theme="rpl-vs2015"
      onChange={(next) => onChange(next ?? '')}
      onMount={handleMount}
      loading={<div className={styles.emptyWorkspace}>Memuat SQL Editor...</div>}
      options={{
        fontSize: 13,
        lineHeight: 20,
        fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        lineNumbers: 'on',
        glyphMargin: false,
        folding: false,
        wordWrap: 'on',
        padding: { top: 8, bottom: 8 },
      }}
    />
  );
}
