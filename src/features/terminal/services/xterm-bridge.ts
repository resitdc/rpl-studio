interface XtermBridgeHandle {
  write: (data: string) => void;
  clear: () => void;
  focus: () => void;
  getText: () => string;
}

let activeHandle: XtermBridgeHandle | null = null;
let pendingOutput: string[] = [];
let frameBatchBuffer: string[] = [];
let flushScheduled = false;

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
  if (handle && pendingOutput.length > 0) {
    handle.write(pendingOutput.join(''));
    pendingOutput = [];
  }
}

/**
 * Batches rapid PTY output chunks per animation frame (~16ms) so even infinite
 * print loops never freeze the WebView on 4GB RAM PCs or Android.
 */
export function writeToXterm(data: string): void {
  if (activeHandle) {
    frameBatchBuffer.push(data);
    scheduleBatchFlush();
  } else {
    pendingOutput.push(data);
    if (pendingOutput.length > 200) {
      pendingOutput = pendingOutput.slice(-200);
    }
  }
}

export function clearXtermBuffer(): void {
  pendingOutput = [];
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
  pendingOutput = [];
  frameBatchBuffer = [];
}
