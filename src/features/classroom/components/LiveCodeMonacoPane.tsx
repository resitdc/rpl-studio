import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { detectLanguageFromPath } from '@/lib/monaco';
import { ensureMonacoSetup } from '@/lib/monaco/setup-monaco';
import type { LiveCodeViewState, PeerCursorInfo } from '../types/classroom.types';
import styles from './LiveCodeSplitPane.module.scss';

ensureMonacoSetup();

function applyRemoteDecorations(
  editor: Monaco.editor.IStandaloneCodeEditor,
  monaco: typeof Monaco,
  liveCode: LiveCodeViewState,
  peerCursors: PeerCursorInfo[],
  prevIds: string[],
): string[] {
  const model = editor.getModel?.();
  if (!model || typeof editor.deltaDecorations !== 'function') {
    return prevIds;
  }

  const lineCount = typeof model.getLineCount === 'function' ? model.getLineCount() : 1;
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

  const decorations: Monaco.editor.IModelDeltaDecoration[] = [];

  if (hasRange) {
    const isCollapsed = startLine === endLine && startCol === endCol;
    if (!isCollapsed) {
      decorations.push({
        range: new monaco.Range(startLine, startCol, endLine, endCol),
        options: { className: 'rpl-remote-selection' },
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
  }

  // Multi-cursor collaborative peer decorations
  for (const peer of peerCursors) {
    const pSLine = Math.max(1, Math.min(peer.selectionStartLine, lineCount));
    const pSCol = Math.max(1, peer.selectionStartColumn);
    const pELine = Math.max(1, Math.min(peer.selectionEndLine, lineCount));
    const pECol = Math.max(1, peer.selectionEndColumn);
    const colorIdx = peer.colorIndex % 6;

    if (pSLine !== pELine || pSCol !== pECol) {
      decorations.push({
        range: new monaco.Range(pSLine, pSCol, pELine, pECol),
        options: { className: `rpl-peer-sel-${colorIdx}` },
      });
    }
    decorations.push({
      range: new monaco.Range(pELine, pECol, pELine, pECol),
      options: {
        className: `rpl-peer-cursor-${colorIdx}`,
        hoverMessage: { value: `Kursor: **${peer.name}**` },
        stickiness:
          monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      },
    });
  }

  const nextIds = editor.deltaDecorations(prevIds, decorations);
  if (hasRange) {
    editor.revealRangeInCenterIfOutsideViewport?.(
      new monaco.Range(startLine, startCol, endLine, endCol),
    );
  }
  return nextIds;
}

interface LiveCodeMonacoPaneProps {
  liveCode: LiveCodeViewState;
  peerCursors: PeerCursorInfo[];
}

export default function LiveCodeMonacoPane({
  liveCode,
  peerCursors,
}: LiveCodeMonacoPaneProps) {
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const decorationIdsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!editorRef.current || !monacoRef.current) return;
    decorationIdsRef.current = applyRemoteDecorations(
      editorRef.current,
      monacoRef.current,
      liveCode,
      peerCursors,
      decorationIdsRef.current,
    );
  }, [liveCode, peerCursors]);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    decorationIdsRef.current = applyRemoteDecorations(
      editor,
      monaco,
      liveCode,
      peerCursors,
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
