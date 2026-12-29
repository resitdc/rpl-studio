export type TerminalMode = 'idle' | 'pty' | 'console';

export interface SpawnTerminalRequest {
  cwd: string;
  cols: number;
  rows: number;
}

export interface SpawnTerminalResponse {
  sessionId: string;
  mode: 'pty' | 'console';
  shell: string;
}

export interface ConsoleCommandRequest {
  cwd: string;
  command: string;
}

export interface ConsoleCommandResponse {
  output: string;
  cwd: string;
  clear: boolean;
}

export interface TerminalOutputPayload {
  sessionId: string;
  data: string;
}

export interface TerminalExitPayload {
  sessionId: string;
}

export interface TerminalState {
  cwd: string | null;
  sessionId: string | null;
  mode: TerminalMode;
  shell: string | null;
  fontSize: number;
  isLowEndMode: boolean;
  isTerminalFocused: boolean;
  hasExited: boolean;
  consoleLines: string[];
  consoleInput: string;
  detectedServerUrl: string | null;
  toastMessage: string | null;
  errorMessage: string | null;

  startForWorkspace: (cwd: string) => Promise<void>;
  restartSession: () => Promise<void>;
  stopSession: () => Promise<void>;
  markSessionExited: () => void;
  handlePtyOutputEvent: (sessionId: string, data: string) => void;
  writeRawInput: (data: string) => Promise<void>;
  resizePty: (cols: number, rows: number) => Promise<void>;
  appendOutput: (chunk: string) => void;
  setConsoleInput: (value: string) => void;
  submitConsoleCommand: () => Promise<void>;
  copyOutput: () => Promise<boolean>;
  clearTerminal: () => void;
  setTerminalFocused: (focused: boolean) => void;
  sendSymbol: (symbol: string) => void;
  openDetectedServerInBrowser: () => void;
  dismissDetectedServer: () => void;
  applySettings: (fontSize: number, isLowEndMode: boolean) => void;
  zoomFont: (delta: number) => void;
}
