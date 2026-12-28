import { useEffect, useRef } from 'react';
import MonacoEditor, { type OnMount } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { ensureMonacoSetup } from '@/lib/monaco/setup-monaco';
import styles from './DatabaseWorkspace.module.scss';

ensureMonacoSetup();

interface SqlMonacoPaneProps {
  tabId: string;
  value: string;
  onChange: (val: string) => void;
  onRun: () => void;
}

export default function SqlMonacoPane({
  tabId,
  value,
  onChange,
  onRun,
}: SqlMonacoPaneProps) {
  const onRunRef = useRef(onRun);
  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);

  const handleMount: OnMount = (editor: Monaco.editor.IStandaloneCodeEditor, monaco) => {
    editor.addCommand?.(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      onRunRef.current();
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
