import type * as Monaco from 'monaco-editor';

interface CursorPos {
  line: number;
  column: number;
}

let activeEditor: Monaco.editor.IStandaloneCodeEditor | null = null;
let monacoApi: typeof Monaco | null = null;
let performanceModeApplier: ((isLowEndMode: boolean) => void) | null = null;

/**
 * Out-of-Zustand document content buffer (zero React re-renders per keystroke).
 * Once a Monaco ITextModel owns the text, the buffer entry is released to avoid
 * holding duplicate multi-megabyte strings in JS heap.
 */
const contentBuffers = new Map<string, string>();
const bufferVersions = new Map<string, number>();
const savedVersionIds = new Map<string, number>();
const ownedModelPaths = new Set<string>();
const viewStates = new Map<string, Monaco.editor.ICodeEditorViewState>();
const cursorPositions = new Map<string, CursorPos>();

function bumpBufferVersion(path: string): number {
  const next = (bufferVersions.get(path) ?? 0) + 1;
  bufferVersions.set(path, next);
  return next;
}

function normalizePathForMatch(p: string): string {
  return p.replace(/\\/g, '/');
}

function findMonacoModel(path: string): Monaco.editor.ITextModel | null {
  if (!monacoApi) return null;

  try {
    const direct = monacoApi.editor.getModel(monacoApi.Uri.parse(path));
    if (direct && !direct.isDisposed()) return direct;
  } catch {
    // Fall through to model scan.
  }

  const normalizedTarget = normalizePathForMatch(path);
  const models = monacoApi.editor.getModels();
  for (const model of models) {
    if (model.isDisposed()) continue;
    const uriPath = normalizePathForMatch(model.uri.path);
    const uriStr = normalizePathForMatch(model.uri.toString());
    if (
      uriPath === normalizedTarget ||
      uriPath === `/${normalizedTarget}` ||
      uriStr === normalizedTarget
    ) {
      return model;
    }
  }
  return null;
}

export function setActiveMonacoInstance(
  editor: Monaco.editor.IStandaloneCodeEditor | null,
  monaco?: typeof Monaco | null,
): void {
  activeEditor = editor;
  if (monaco !== undefined) {
    monacoApi = monaco;
  }
}

export function registerPerformanceModeApplier(
  applier: (isLowEndMode: boolean) => void,
): void {
  performanceModeApplier = applier;
}

export function applyMonacoPerformanceMode(isLowEndMode: boolean): void {
  performanceModeApplier?.(isLowEndMode);
}

export function triggerMonacoUndo(): void {
  activeEditor?.focus();
  activeEditor?.trigger('rpl-toolbar', 'undo', null);
}

export function triggerMonacoRedo(): void {
  activeEditor?.focus();
  activeEditor?.trigger('rpl-toolbar', 'redo', null);
}

export function triggerMonacoSelectAll(): void {
  if (!activeEditor) return;
  activeEditor.focus();
  const model = activeEditor.getModel?.();
  if (model && typeof model.getFullModelRange === 'function' && typeof activeEditor.setSelection === 'function') {
    activeEditor.setSelection(model.getFullModelRange());
    return;
  }
  activeEditor.trigger('keyboard', 'editor.action.selectAll', null);
}

export function triggerMonacoFormat(): void {
  if (!activeEditor) return;
  activeEditor.focus();
  const action = activeEditor.getAction?.('editor.action.formatDocument');
  if (action) {
    void action.run();
    return;
  }
  activeEditor.trigger('rpl-toolbar', 'editor.action.formatDocument', null);
}

export function insertTextAtMonacoCursor(text: string): void {
  if (!activeEditor) return;
  activeEditor.focus();
  activeEditor.trigger('rpl-symbol-bar', 'type', { text });
}

export function setDocumentBuffer(path: string, content: string): void {
  ownedModelPaths.add(path);
  contentBuffers.set(path, content);
  bumpBufferVersion(path);
  const model = findMonacoModel(path);
  if (model) {
    if (model.getValue() !== content) {
      model.setValue(content);
    }
    savedVersionIds.set(path, model.getAlternativeVersionId());
    // Release duplicate string now that Monaco PieceTree holds it.
    contentBuffers.delete(path);
  }
}

export function getInitialBufferContent(path: string): string {
  const model = findMonacoModel(path);
  if (model) return model.getValue();
  return contentBuffers.get(path) ?? '';
}

export function getLiveDocumentContent(path: string): string {
  const model = findMonacoModel(path);
  if (model) return model.getValue();
  return contentBuffers.get(path) ?? '';
}

export function getActiveSelectionSnapshot(path: string): {
  content: string;
  selectionStart: number;
  selectionEnd: number;
  selectionStartLine: number;
  selectionStartColumn: number;
  selectionEndLine: number;
  selectionEndColumn: number;
} {
  const content = getLiveDocumentContent(path);
  const model = findMonacoModel(path);
  const sel = activeEditor?.getSelection();
  if (model && sel) {
    const startOffset = model.getOffsetAt({
      lineNumber: sel.startLineNumber,
      column: sel.startColumn,
    });
    const endOffset = model.getOffsetAt({
      lineNumber: sel.endLineNumber,
      column: sel.endColumn,
    });
    return {
      content,
      selectionStart: startOffset,
      selectionEnd: endOffset,
      selectionStartLine: sel.startLineNumber,
      selectionStartColumn: sel.startColumn,
      selectionEndLine: sel.endLineNumber,
      selectionEndColumn: sel.endColumn,
    };
  }
  const cursor = getTabCursor(path);
  return {
    content,
    selectionStart: 0,
    selectionEnd: 0,
    selectionStartLine: cursor.line,
    selectionStartColumn: cursor.column,
    selectionEndLine: cursor.line,
    selectionEndColumn: cursor.column,
  };
}

export function syncBufferFromMockChange(path: string, content: string): void {
  contentBuffers.set(path, content);
  bumpBufferVersion(path);
}

export function bindLoadedModelVersion(
  path: string,
  model: Monaco.editor.ITextModel,
  isModified: boolean,
): void {
  ownedModelPaths.add(path);
  if (!isModified || !savedVersionIds.has(path)) {
    savedVersionIds.set(path, model.getAlternativeVersionId());
  }
  // Free the staging buffer string once Monaco owns the model.
  contentBuffers.delete(path);
}

export function isModelDirty(
  path: string,
  model: Monaco.editor.ITextModel,
): boolean {
  const savedVersion = savedVersionIds.get(path);
  if (savedVersion === undefined) return false;
  return model.getAlternativeVersionId() !== savedVersion;
}

export function getDocumentVersionId(path: string): number | null {
  const model = findMonacoModel(path);
  if (model) return model.getAlternativeVersionId();
  return bufferVersions.get(path) ?? null;
}

export function markDocumentSaved(
  path: string,
  savedVersionId?: number | null,
): boolean {
  const model = findMonacoModel(path);
  if (model) {
    const targetVersion =
      savedVersionId !== undefined && savedVersionId !== null
        ? savedVersionId
        : model.getAlternativeVersionId();
    savedVersionIds.set(path, targetVersion);
    contentBuffers.delete(path);
    return model.getAlternativeVersionId() !== targetVersion;
  }
  const currentBufVersion = bufferVersions.get(path);
  if (currentBufVersion !== undefined) {
    const targetVersion =
      savedVersionId !== undefined && savedVersionId !== null
        ? savedVersionId
        : currentBufVersion;
    savedVersionIds.set(path, targetVersion);
    return currentBufVersion !== targetVersion;
  }
  return false;
}

export function saveTabCursor(path: string, line: number, column: number): void {
  cursorPositions.set(path, { line, column });
}

export function getTabCursor(path: string): CursorPos {
  return cursorPositions.get(path) ?? { line: 1, column: 1 };
}

export function saveActiveViewState(path: string | null): void {
  if (!path || !activeEditor) return;
  const state = activeEditor.saveViewState();
  if (state) {
    viewStates.set(path, state);
  }
}

export function restoreActiveViewState(path: string): boolean {
  if (!activeEditor) return false;
  const state = viewStates.get(path);
  if (!state) return false;
  activeEditor.restoreViewState(state);
  return true;
}

/**
 * Hibernates a clean inactive tab by disposing its Monaco ITextModel and
 * releasing its staging string, while preserving cursor & scroll viewState
 * so clicking the tab later restores seamlessly from disk.
 */
export function hibernateDocument(path: string): void {
  const model = findMonacoModel(path);
  if (model) {
    model.dispose();
  }
  contentBuffers.delete(path);
  bufferVersions.delete(path);
  savedVersionIds.delete(path);
}

/** Fully disposes a closed or deleted tab's model and all associated metadata. */
export function disposeDocument(path: string): void {
  hibernateDocument(path);
  viewStates.delete(path);
  cursorPositions.delete(path);
}

export function renameDocument(
  oldPath: string,
  newPath: string,
  wasModified = false,
): void {
  const existingContent = getLiveDocumentContent(oldPath);
  const existingView = viewStates.get(oldPath);
  const existingCursor = cursorPositions.get(oldPath);

  disposeDocument(oldPath);

  contentBuffers.set(newPath, existingContent);
  bumpBufferVersion(newPath);
  if (wasModified) {
    // Keep a distinct savedVersionId so dirty baseline survives until explicitly saved.
    savedVersionIds.set(newPath, -1);
  }
  if (existingView) viewStates.set(newPath, existingView);
  if (existingCursor) cursorPositions.set(newPath, existingCursor);
}

export function disposeAllDocuments(): void {
  // Only dispose Monaco models owned by the Editor feature (leaving Database SQL models intact)
  for (const path of ownedModelPaths) {
    const model = findMonacoModel(path);
    if (model && !model.isDisposed()) {
      model.dispose();
    }
  }
  ownedModelPaths.clear();
  contentBuffers.clear();
  bufferVersions.clear();
  savedVersionIds.clear();
  viewStates.clear();
  cursorPositions.clear();
}
