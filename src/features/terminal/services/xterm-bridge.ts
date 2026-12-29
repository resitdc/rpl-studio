interface XtermBridgeHandle {
  write: (data: string) => void;
  clear: () => void;
  focus: () => void;
  getText: () => string;
}

const MAX_HISTORY_CHARS = 120_000;

let activeHandle: XtermBridgeHandle | null = null;
let sessionHistory: string[] = [];
let sessionHistoryChars = 0;
let frameBatchBuffer: string[] = [];
let flushScheduled = false;

function appendToSessionHistory(data: string): void {
  if (!data) return;
  sessionHistory.push(data);
  sessionHistoryChars += data.length;
  while (sessionHistoryChars > MAX_HISTORY_CHARS && sessionHistory.length > 1) {
    const removed = sessionHistory.shift();
    if (removed) sessionHistoryChars -= removed.length;
  }
}

function flushFrameBatch(): void {
  flushScheduled = false;
  if (!activeHandle || frameBatchBuffer.length === 0) {
    frameBatchBuffer = [];
    return;
  }
  const merged = frameBatchBuffer.join('');
  frameBatchBuffer = [];
  activeHandle.write(merged);
}

function scheduleBatchFlush(): void {
  if (flushScheduled) return;
  flushScheduled = true;
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(flushFrameBatch);
  } else {
    setTimeout(flushFrameBatch, 16);
  }
}

export function attachXtermHandle(handle: XtermBridgeHandle | null): void {
  activeHandle = handle;
  // Replay accumulated session output whenever XtermPane attaches/remounts
  // (e.g. after switching between Browser/Database and Editor workspaces).
  if (handle && sessionHistory.length > 0) {
    frameBatchBuffer = [];
    handle.write(sessionHistory.join(''));
  }
}

/**
 * Batches rapid PTY output chunks per animation frame (~16ms) so even infinite
 * print loops never freeze the WebView on 4GB RAM PCs or Android.
 */
export function writeToXterm(data: string): void {
  appendToSessionHistory(data);
  if (activeHandle) {
    frameBatchBuffer.push(data);
    scheduleBatchFlush();
  }
}

export function clearXtermBuffer(): void {
  sessionHistory = [];
  sessionHistoryChars = 0;
  frameBatchBuffer = [];
  activeHandle?.clear();
}

export function focusXterm(): void {
  activeHandle?.focus();
}

export function getXtermText(): string | null {
  return activeHandle ? activeHandle.getText() : null;
}

export function resetXtermQueue(): void {
  sessionHistory = [];
  sessionHistoryChars = 0;
  frameBatchBuffer = [];
}
