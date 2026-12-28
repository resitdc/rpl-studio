interface XtermBridgeHandle {
  write: (data: string) => void;
  clear: () => void;
  focus: () => void;
  getText: () => string;
}

let activeHandle: XtermBridgeHandle | null = null;
let pendingOutput: string[] = [];

export function attachXtermHandle(handle: XtermBridgeHandle | null): void {
  activeHandle = handle;
  if (handle && pendingOutput.length > 0) {
    for (const chunk of pendingOutput) {
      handle.write(chunk);
    }
    pendingOutput = [];
  }
}

export function writeToXterm(data: string): void {
  if (activeHandle) {
    activeHandle.write(data);
  } else {
    pendingOutput.push(data);
    if (pendingOutput.length > 200) {
      pendingOutput = pendingOutput.slice(-200);
    }
  }
}

export function clearXtermBuffer(): void {
  pendingOutput = [];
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
}
