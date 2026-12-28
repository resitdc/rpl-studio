import { create } from 'zustand';
import { eventBus } from '@/core/events';
import { isTauriRuntime } from '@/core/ipc';
import {
  killTerminalSession,
  resizeTerminalSession,
  runConsoleCommand,
  spawnTerminalSession,
  writeTerminalSession,
} from '../services/terminal-ipc';
import {
  clearXtermBuffer,
  getXtermText,
  resetXtermQueue,
  writeToXterm,
} from '../services/xterm-bridge';
import type { TerminalState } from '../types/terminal.types';

const LOCALHOST_URL_REGEX = /http:\/\/(?:localhost|127\.0\.0\.1):\d+/;
const ANSI_ESCAPE_REGEX =
  // eslint-disable-next-line no-control-regex
  /\u001B\[[0-?]*[ -/]*[@-~]/g;

const MAX_LINES_NORMAL = 1000;
const MAX_LINES_LOW_END = 70;
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 48;

const notifiedUrls = new Set<string>();
let serverNoticeTimer: ReturnType<typeof setTimeout> | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_REGEX, '');
}

function appendPlainLines(
  existing: string[],
  chunk: string,
  maxLines: number,
): string[] {
  const clean = stripAnsi(chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const incoming = clean.split('\n');
  const next = existing.length === 0 ? [...incoming] : [...existing];

  if (existing.length > 0 && incoming.length > 0) {
    const lastIdx = next.length - 1;
    next[lastIdx] = `${next[lastIdx] ?? ''}${incoming[0] ?? ''}`;
    for (let i = 1; i < incoming.length; i += 1) {
      next.push(incoming[i] ?? '');
    }
  }

  return next.length > maxLines ? next.slice(next.length - maxLines) : next;
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  cwd: null,
  sessionId: null,
  mode: 'idle',
  shell: null,
  fontSize: 12,
  isLowEndMode: false,
  isTerminalFocused: false,
  consoleLines: [],
  consoleInput: '',
  detectedServerUrl: null,
  toastMessage: null,
  errorMessage: null,

  startForWorkspace: async (cwd) => {
    const current = get();
    if (current.cwd === cwd && current.sessionId) return;

    await get().stopSession();
    notifiedUrls.clear();
    resetXtermQueue();

    set({
      cwd,
      mode: 'idle',
      consoleLines: [],
      consoleInput: '',
      detectedServerUrl: null,
      errorMessage: null,
    });

    if (!isTauriRuntime()) {
      set({
        sessionId: 'browser-console',
        mode: 'console',
        shell: 'rpl-console',
        consoleLines: [
          'Selamat datang di RPL Studio Terminal!',
          'Ketik "help" untuk melihat daftar perintah.',
          '',
        ],
      });
      return;
    }

    try {
      const res = await spawnTerminalSession({ cwd, cols: 80, rows: 24 });
      set({
        sessionId: res.sessionId,
        mode: res.mode,
        shell: res.shell,
        errorMessage: null,
        consoleLines:
          res.mode === 'console'
            ? [
                'Selamat datang di RPL Studio Terminal!',
                'Ketik "help" untuk melihat daftar perintah.',
                '',
              ]
            : [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        sessionId: 'fallback-console',
        mode: 'console',
        shell: 'rpl-console',
        errorMessage: msg,
        consoleLines: [
          `Terminal Error: ${msg}`,
          'Menggunakan mode konsol bawaan. Ketik "help" untuk daftar perintah.',
          '',
        ],
      });
    }
  },

  stopSession: async () => {
    const existingId = get().sessionId;
    if (serverNoticeTimer) {
      clearTimeout(serverNoticeTimer);
      serverNoticeTimer = null;
    }
    if (existingId && get().mode === 'pty' && isTauriRuntime()) {
      try {
        await killTerminalSession(existingId);
      } catch {
        // Ignore teardown errors.
      }
    }
    clearXtermBuffer();
    set({
      cwd: null,
      sessionId: null,
      mode: 'idle',
      shell: null,
      isTerminalFocused: false,
      detectedServerUrl: null,
      consoleLines: [],
      consoleInput: '',
    });
  },

  writeRawInput: async (data) => {
    const { sessionId, mode } = get();
    if (mode === 'pty' && sessionId && isTauriRuntime()) {
      try {
        await writeTerminalSession(sessionId, data);
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      }
    }
  },

  resizePty: async (cols, rows) => {
    const { sessionId, mode } = get();
    if (mode !== 'pty' || !sessionId || !isTauriRuntime()) return;
    try {
      await resizeTerminalSession(sessionId, cols, rows);
    } catch {
      // Ignore transient resize errors.
    }
  },

  appendOutput: (chunk) => {
    if (!chunk) return;

    const { isLowEndMode, mode } = get();
    if (mode === 'pty') {
      writeToXterm(chunk);
    }

    const maxLines = isLowEndMode ? MAX_LINES_LOW_END : MAX_LINES_NORMAL;
    const match = LOCALHOST_URL_REGEX.exec(stripAnsi(chunk));
    let detectedUrl: string | null = null;
    if (match?.[0] && !notifiedUrls.has(match[0])) {
      notifiedUrls.add(match[0]);
      detectedUrl = match[0];
    }

    set((state) => ({
      consoleLines: appendPlainLines(state.consoleLines, chunk, maxLines),
      detectedServerUrl: detectedUrl ?? state.detectedServerUrl,
    }));

    if (detectedUrl) {
      if (serverNoticeTimer) clearTimeout(serverNoticeTimer);
      serverNoticeTimer = setTimeout(() => {
        set({ detectedServerUrl: null });
      }, 4000);
    }
  },

  setConsoleInput: (value) => set({ consoleInput: value }),

  submitConsoleCommand: async () => {
    const { consoleInput, cwd } = get();
    const command = consoleInput.trim();
    set({ consoleInput: '' });
    if (!command) return;

    get().appendOutput(`>_ ${command}\r\n`);

    if (!cwd) return;
    if (command === 'clear' || command === 'cls') {
      get().clearTerminal();
      return;
    }

    if (!isTauriRuntime()) {
      if (command === 'help') {
        get().appendOutput(
          'Perintah konsol: help, pwd, ls, cd <folder>, cat <file>, rpl <file.rpl>, clear\r\n',
        );
      } else if (command === 'pwd') {
        get().appendOutput(`${cwd}\r\n`);
      } else {
        get().appendOutput(
          `Perintah '${command}' membutuhkan runtime desktop/mobile Tauri.\r\n`,
        );
      }
      return;
    }

    try {
      const res = await runConsoleCommand({ cwd, command });
      if (res.clear) {
        get().clearTerminal();
      } else {
        set({ cwd: res.cwd });
        if (res.output) {
          get().appendOutput(res.output);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().appendOutput(`Error: ${msg}\r\n`);
    }
  },

  copyOutput: async () => {
    const xtermText = get().mode === 'pty' ? getXtermText() : null;
    const fallbackText = get().consoleLines.join('\n').trim();
    const textToCopy = (xtermText ?? fallbackText).trim();
    if (!textToCopy) return false;

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      }
      set({ toastMessage: 'Terminal output disalin ke clipboard' });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 2000);
      return true;
    } catch {
      return false;
    }
  },

  clearTerminal: () => {
    clearXtermBuffer();
    set({ consoleLines: [] });
  },

  setTerminalFocused: (focused) => set({ isTerminalFocused: focused }),

  sendSymbol: (symbol) => {
    const state = get();
    if (state.isTerminalFocused) {
      if (state.mode === 'pty') {
        void state.writeRawInput(symbol);
      } else {
        set((s) => ({ consoleInput: `${s.consoleInput}${symbol}` }));
      }
    } else {
      eventBus.emit('editor:insertText', { text: symbol });
    }
  },

  openDetectedServerInBrowser: () => {
    const url = get().detectedServerUrl;
    if (!url) return;
    set({ detectedServerUrl: null });
    eventBus.emit('browser:openUrl', { url });
  },

  dismissDetectedServer: () => {
    if (serverNoticeTimer) {
      clearTimeout(serverNoticeTimer);
      serverNoticeTimer = null;
    }
    set({ detectedServerUrl: null });
  },

  applySettings: (fontSize, isLowEndMode) => {
    set((state) => {
      const maxLines = isLowEndMode ? MAX_LINES_LOW_END : MAX_LINES_NORMAL;
      return {
        fontSize,
        isLowEndMode,
        consoleLines:
          state.consoleLines.length > maxLines
            ? state.consoleLines.slice(state.consoleLines.length - maxLines)
            : state.consoleLines,
      };
    });
  },

  zoomFont: (delta) =>
    set((state) => ({
      fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, state.fontSize + delta)),
    })),
}));
