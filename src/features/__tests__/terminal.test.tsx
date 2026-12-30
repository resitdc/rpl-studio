import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app';
import { useLayoutStore } from '@/components/layouts';
import { eventBus } from '@/core/events';
import { MOBILE_CODING_SYMBOLS } from '@/features/terminal/components/MobileSymbolBar';
import {
  attachXtermHandle,
  resetXtermQueue,
  writeToXterm,
} from '@/features/terminal/services/xterm-bridge';
import { useTerminalStore } from '@/features/terminal/store/terminal-store';

describe('Integrated Terminal & Mobile Coding Symbol Bar', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useTerminalStore.setState({
      cwd: '/demo',
      sessionId: 'browser-console',
      mode: 'console',
      shell: 'rpl-console',
      fontSize: 12,
      isLowEndMode: false,
      isTerminalFocused: false,
      consoleLines: ['Selamat datang di RPL Studio Terminal!'],
      consoleInput: '',
      detectedServerUrl: null,
      toastMessage: null,
      errorMessage: null,
    });
    useLayoutStore.setState({
      activeScreen: 'project',
      projectPath: '/demo',
      projectName: 'demo',
      activeSidebarId: 'explorer.tree',
      activeWorkspaceId: null,
      isSidebarOpen: false,
      isPanelOpen: true,
      isExitConfirmOpen: false,
    });
  });

  it('auto-detects localhost server URLs in terminal output and opens browser on BUKA BROWSER', () => {
    const browserSpy = vi.fn();
    const off = eventBus.on('browser:openUrl', browserSpy);

    render(<App />);

    act(() => {
      eventBus.emit('terminal:write', {
        text: 'PHP Development Server started at http://localhost:8000\r\n',
        openPanel: true,
      });
    });

    expect(screen.getByText(/Web Server terdeteksi berjalan di/i)).toBeInTheDocument();
    expect(screen.getByText('http://localhost:8000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'BUKA BROWSER' }));

    expect(browserSpy).toHaveBeenCalledWith({ url: 'http://localhost:8000' });
    expect(useLayoutStore.getState().activeWorkspaceId).toBe('browser.workspace');
    off();
  });

  it('copies terminal output and clears terminal via header actions, and caps lines at 70 in Low-End Mode', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(<App />);

    act(() => {
      useTerminalStore.getState().applySettings(12, true);
      const manyLines = Array.from({ length: 120 }, (_, i) => `line-${i}`).join('\n');
      useTerminalStore.getState().appendOutput(manyLines);
    });

    expect(useTerminalStore.getState().consoleLines.length).toBeLessThanOrEqual(70);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Salin Output Terminal' }));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Terminal output disalin ke clipboard')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Bersihkan Terminal' }));
    expect(useTerminalStore.getState().consoleLines).toHaveLength(0);
  });

  it('routes Mobile Coding Symbol Bar taps to terminal when focused or editor:insertText otherwise', () => {
    expect(MOBILE_CODING_SYMBOLS).toHaveLength(16);

    const insertSpy = vi.fn();
    const off = eventBus.on('editor:insertText', insertSpy);

    render(<App />);

    // Editor focused (default) -> emits editor:insertText
    fireEvent.click(screen.getByRole('button', { name: 'Sisipkan simbol {' }));
    expect(insertSpy).toHaveBeenCalledWith({ text: '{' });

    // Terminal focused -> appends to terminal input
    act(() => {
      useTerminalStore.getState().setTerminalFocused(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sisipkan simbol ;' }));
    expect(useTerminalStore.getState().consoleInput).toBe(';');

    off();
  });

  it('toggles terminal dock with Ctrl+J shortcut and preserves terminal session across minimize/reopen and xterm reattach', () => {
    render(<App />);
    expect(useLayoutStore.getState().isPanelOpen).toBe(true);

    act(() => {
      useTerminalStore.getState().appendOutput('echo halo-rpl\r\nhalo-rpl\r\n');
    });

    // Minimize terminal with Ctrl+J -> panel stays mounted (hidden via CSS) so session is NOT lost
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(useLayoutStore.getState().isPanelOpen).toBe(false);
    expect(screen.getByText('halo-rpl')).toBeInTheDocument();

    // Reopen terminal -> exact same session output still present
    fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
    expect(useLayoutStore.getState().isPanelOpen).toBe(true);
    expect(screen.getByText('halo-rpl')).toBeInTheDocument();

    // Even if xterm remounts (e.g. after switching workspaces), xterm-bridge replays history
    resetXtermQueue();
    writeToXterm('user@mac ~ % ls\r\nindex.html\r\n');
    const replayed: string[] = [];
    attachXtermHandle({
      write: (d) => replayed.push(d),
      clear: vi.fn(),
      focus: vi.fn(),
      getText: () => replayed.join(''),
    });
    expect(replayed.join('')).toContain('index.html');
    attachXtermHandle(null);
    resetXtermQueue();
  });

  it('resizes desktop terminal height directly by dragging its top handle and resets on double-click', () => {
    useLayoutStore.setState({ isPanelOpen: true, terminalHeight: 170 });
    render(<App />);

    const handle = screen.getByRole('separator', {
      name: 'Ubah tinggi panel terminal',
    });

    act(() => {
      handle.dispatchEvent(
        new MouseEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientY: 400,
        }),
      );
      window.dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          clientY: 280,
        }),
      );
      window.dispatchEvent(
        new MouseEvent('pointerup', {
          bubbles: true,
          clientY: 280,
        }),
      );
    });

    expect(useLayoutStore.getState().terminalHeight).toBe(290);
    expect(
      document.documentElement.style.getPropertyValue('--terminal-height'),
    ).toBe('290px');
    expect(localStorage.getItem('setting_terminal_height')).toBe('290');

    // Double-click handle resets to default 170px
    fireEvent.doubleClick(handle);
    expect(useLayoutStore.getState().terminalHeight).toBe(170);
    expect(localStorage.getItem('setting_terminal_height')).toBe('170');
  });
});
