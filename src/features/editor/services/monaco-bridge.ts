import type * as Monaco from 'monaco-editor';

let activeEditor: Monaco.editor.IStandaloneCodeEditor | null = null;

export function setActiveMonacoInstance(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
): void {
  activeEditor = editor;
}

export function triggerMonacoUndo(): void {
  activeEditor?.focus();
  activeEditor?.trigger('rpl-toolbar', 'undo', null);
}

export function triggerMonacoRedo(): void {
  activeEditor?.focus();
  activeEditor?.trigger('rpl-toolbar', 'redo', null);
}
