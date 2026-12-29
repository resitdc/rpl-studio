import { eventBus } from '@/core/events';

export type NativeEditAction = 'undo' | 'redo' | 'selectAll';

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'file',
  'color',
  'hidden',
  'image',
]);

/**
 * Handles macOS native menu edit actions (`Cmd+Z`, `Cmd+Shift+Z`, `Cmd+A`) inside the main WebView.
 *
 * Routes actions cleanly based on the currently focused element:
 * - Regular `<input>` / `<textarea>` (including Monaco's Find/Replace widget): runs native select/undo/redo.
 * - `contentEditable`: runs native select/undo/redo on the focused element.
 * - Integrated Terminal (`xterm.js`): selects terminal buffer for `selectAll` (ignores undo/redo).
 * - Monaco Code Editor / SQL Editor / idle Editor workspace: emits `editor:selectAll` / `editor:undo` / `editor:redo`.
 * - Welcome Screen (no mounted editor): does nothing so UI chrome stays unselected.
 */
export function handleGlobalEditAction(
  action: NativeEditAction,
  childBrowserVisible = false,
): void {
  if (childBrowserVisible && !document.hasFocus()) {
    return;
  }

  const active = document.activeElement;

  const isMonacoCodeArea =
    active instanceof HTMLTextAreaElement &&
    active.classList.contains('inputarea') &&
    Boolean(active.closest('.monaco-editor'));

  const isXtermHelper =
    active instanceof HTMLTextAreaElement &&
    (active.classList.contains('xterm-helper-textarea') ||
      Boolean(active.closest('.xterm')));

  if (isXtermHelper) {
    if (action === 'selectAll') {
      eventBus.emit('terminal:selectAll');
    }
    return;
  }

  const isRegularTextInput =
    !isMonacoCodeArea &&
    (active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(active.type)));

  if (isRegularTextInput) {
    if (action === 'selectAll') {
      active.select();
    } else if (typeof document.execCommand === 'function') {
      document.execCommand(action);
    }
    return;
  }

  if (active instanceof HTMLElement && active.isContentEditable) {
    if (action === 'selectAll') {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(active);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } else if (typeof document.execCommand === 'function') {
      document.execCommand(action);
    }
    return;
  }

  if (action === 'undo') {
    eventBus.emit('editor:undo');
  } else if (action === 'redo') {
    eventBus.emit('editor:redo');
  } else {
    eventBus.emit('editor:selectAll');
  }
}

export function handleGlobalSelectAll(childBrowserVisible = false): void {
  handleGlobalEditAction('selectAll', childBrowserVisible);
}
