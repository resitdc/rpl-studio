import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { detectLanguageFromPath } from '@/lib/monaco';
import { ensureMonacoSetup } from '@/lib/monaco/setup-monaco';
import type { LiveCodeViewState } from '../types/classroom.types';
import styles from './LiveCodeSplitPane.module.scss';

ensureMonacoSetup();

function applyRemoteDecorations(
  editor: Monaco.editor.IStandaloneCodeEditor,
  monaco: typeof Monaco,
  liveCode: LiveCodeViewState,
  prevIds: string[],
): string[] {
  const model = editor.getModel?.();
  if (!model || typeof editor.deltaDecorations !== 'function') {
    return prevIds;
  }

  const hasExplicitLines =
    typeof liveCode.selectionStartLine === 'number' &&
    typeof liveCode.selectionStartColumn === 'number' &&
    typeof liveCode.selectionEndLine === 'number' &&
    typeof liveCode.selectionEndColumn === 'number';

  let startLine = 1;
  let startCol = 1;
  let endLine = 1;
  let endCol = 1;
  let hasRange = false;

  if (hasExplicitLines) {
    const lineCount = typeof model.getLineCount === 'function' ? model.getLineCount() : 1;
    startLine = Math.max(1, Math.min(liveCode.selectionStartLine!, lineCount));
    startCol = Math.max(1, liveCode.selectionStartColumn!);
    endLine = Math.max(1, Math.min(liveCode.selectionEndLine!, lineCount));
    endCol = Math.max(1, liveCode.selectionEndColumn!);
    hasRange = true;
  } else if (
    typeof liveCode.selectionStart === 'number' &&
    typeof liveCode.selectionEnd === 'number' &&
    typeof model.getPositionAt === 'function'
  ) {
    const len = typeof model.getValueLength === 'function' ? model.getValueLength() : 0;
    const sOff = Math.max(0, Math.min(liveCode.selectionStart, len));
    const eOff = Math.max(0, Math.min(liveCode.selectionEnd, len));
    const p1 = model.getPositionAt(Math.min(sOff, eOff));
    const p2 = model.getPositionAt(Math.max(sOff, eOff));
    startLine = p1.lineNumber;
    startCol = p1.column;
    endLine = p2.lineNumber;
    endCol = p2.column;
    hasRange = true;
  }

  if (!hasRange) {
    return editor.deltaDecorations(prevIds, []);
  }

  const decorations: Monaco.editor.IModelDeltaDecoration[] = [];
  const isCollapsed = startLine === endLine && startCol === endCol;

  if (!isCollapsed) {
    decorations.push({
      range: new monaco.Range(startLine, startCol, endLine, endCol),
      options: {
        className: 'rpl-remote-selection',
      },
    });
  }

  decorations.push({
    range: new monaco.Range(endLine, endCol, endLine, endCol),
    options: {
      className: 'rpl-remote-cursor',
      stickiness:
        monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    },
  });

  const nextIds = editor.deltaDecorations(prevIds, decorations);
  editor.revealRangeInCenterIfOutsideViewport?.(
    new monaco.Range(startLine, startCol, endLine, endCol),
  );
  return nextIds;
}

interface LiveCodeMonacoPaneProps {
  liveCode: LiveCodeViewState;
}

export default function LiveCodeMonacoPane({ liveCode }: LiveCodeMonacoPaneProps) {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const decorationIdsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!editorRef.current || !monacoRef.current) return;
    decorationIdsRef.current = applyRemoteDecorations(
      editorRef.current,
      monacoRef.current,
      liveCode,
      decorationIdsRef.current,
    );
  }, [liveCode]);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    decorationIdsRef.current = applyRemoteDecorations(
      editor,
      monaco,
      liveCode,
      decorationIdsRef.current,
    );
  };

  const lang = detectLanguageFromPath(liveCode.fileName);

  return (
    <MonacoEditor
      path={`inmemory://rpl-live-code/${liveCode.isStudentStream ? 'student' : 'teacher'}/${liveCode.fileName}`}
      language={lang.monacoLanguage}
      value={liveCode.code}
      theme="rpl-vs2015"
      onMount={handleMount}
      loading={<div className={styles.loading}>Memuat Live Code...</div>}
      options={{
        readOnly: true,
        domReadOnly: true,
        fontSize: 13,
        lineHeight: 21,
        fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        wordWrap: 'off',
        renderLineHighlight: 'none',
        padding: { top: 8, bottom: 8 },
      }}
    />
  );
}
