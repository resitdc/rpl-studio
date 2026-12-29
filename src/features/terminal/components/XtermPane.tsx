import { useEffect, useRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { eventBus } from '@/core/events';
import { attachXtermHandle } from '../services/xterm-bridge';
import { useTerminalStore } from '../store/terminal-store';
import styles from './TerminalPanel.module.scss';

interface XtermPaneProps {
  fontSize: number;
  isLowEndMode: boolean;
}

export default function XtermPane({ fontSize, isLowEndMode }: XtermPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const writeRawInput = useTerminalStore((s) => s.writeRawInput);
  const resizePty = useTerminalStore((s) => s.resizePty);
  const setTerminalFocused = useTerminalStore((s) => s.setTerminalFocused);

  // Mount xterm.js instance once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: !isLowEndMode,
      scrollback: isLowEndMode ? 70 : 1000,
      fontSize,
      fontFamily: "'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace",
      theme: {
        background: '#1e1e1e',
        foreground: '#d4d4d4',
        cursor: '#ffffff',
        selectionBackground: '#264f78',
      },
      allowProposedApi: false,
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    const fitIfVisible = () => {
      if (container.clientWidth < 10 || container.clientHeight < 10) return;
      try {
        fitAddon.fit();
      } catch {
        // Ignore resize during collapse.
      }
    };

    fitIfVisible();

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    attachXtermHandle({
      write: (data) => term.write(data),
      clear: () => term.clear(),
      focus: () => term.focus(),
      getText: () => {
        const buffer = term.buffer.active;
        const lines: string[] = [];
        for (let i = 0; i < buffer.length; i += 1) {
          const line = buffer.getLine(i);
          if (line) lines.push(line.translateToString(true));
        }
        return lines.join('\n').trimEnd();
      },
    });

    if (container.clientWidth >= 10 && container.clientHeight >= 10) {
      void resizePty(term.cols, term.rows);
    }

    const dataDisposable = term.onData((data) => {
      void writeRawInput(data);
    });

    const resizeDisposable = term.onResize(({ cols, rows }) => {
      if (cols > 0 && rows > 0) {
        void resizePty(cols, rows);
      }
    });

    const onFocusIn = () => setTerminalFocused(true);
    const onFocusOut = () => setTerminalFocused(false);
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('focusout', onFocusOut);

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            fitIfVisible();
          })
        : null;
    observer?.observe(container);

    const unsubSelectAll = eventBus.on('terminal:selectAll', () => {
      term.selectAll();
    });

    return () => {
      unsubSelectAll();
      observer?.disconnect();
      container.removeEventListener('focusin', onFocusIn);
      container.removeEventListener('focusout', onFocusOut);
      dataDisposable.dispose();
      resizeDisposable.dispose();
      attachXtermHandle(null);
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
    // Intentionally mount once; reactive updates handled in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update fontSize, scrollback, and cursorBlink reactively without restarting PTY
  useEffect(() => {
    const term = terminalRef.current;
    const fitAddon = fitAddonRef.current;
    if (!term) return;

    term.options.fontSize = fontSize;
    term.options.scrollback = isLowEndMode ? 70 : 1000;
    term.options.cursorBlink = !isLowEndMode;
    const container = containerRef.current;
    if (container && container.clientWidth > 20 && container.clientHeight > 20) {
      try {
        fitAddon?.fit();
      } catch {
        // Ignore if hidden.
      }
    }
  }, [fontSize, isLowEndMode]);

  return <div ref={containerRef} className={styles.xtermHost} />;
}
