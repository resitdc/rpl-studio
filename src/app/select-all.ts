import { eventBus } from '@/core/events';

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
 * Handles macOS native menu "Select All" (`Cmd+A`) inside the main WebView.
 *
 * Routes selection cleanly based on the currently focused element:
 * - Regular `<input>` / `<textarea>` (including Monaco's Find/Replace widget): selects field text.
 * - `contentEditable`: selects all node contents.
 * - Integrated Terminal (`xterm.js`): selects terminal buffer.
 * - Monaco Code Editor / SQL Editor / idle Editor workspace: emits `editor:selectAll`.
 * - Welcome Screen (no mounted editor): does nothing so UI chrome stays unselected.
 */
export function handleGlobalSelectAll(childBrowserVisible = false): void {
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
    eventBus.emit('terminal:selectAll');
    return;
  }

  if (
    !isMonacoCodeArea &&
    (active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(active.type)))
  ) {
    active.select();
    return;
  }

  if (active instanceof HTMLElement && active.isContentEditable) {
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(active);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return;
  }

  eventBus.emit('editor:selectAll');
}
