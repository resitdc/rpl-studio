import { useTerminalStore } from '../store/terminal-store';
import styles from './MobileSymbolBar.module.scss';

/** Exact 16 quick-insert coding symbols from Flutter RPL Studio. */
export const MOBILE_CODING_SYMBOLS = [
  '<',
  '>',
  '{',
  '}',
  '[',
  ']',
  '(',
  ')',
  '=',
  '"',
  "'",
  '`',
  ';',
  ':',
  ',',
  '.',
] as const;

export function MobileSymbolBar() {
  const sendSymbol = useTerminalStore((s) => s.sendSymbol);

  return (
    <div
      className={styles.bar}
      role="toolbar"
      aria-label="Mobile Coding Symbol Bar"
    >
      {MOBILE_CODING_SYMBOLS.map((symbol) => (
        <button
          key={symbol}
          type="button"
          className={styles.symbolBtn}
          aria-label={`Sisipkan simbol ${symbol}`}
          onPointerDown={(e) => {
            // Keep focus on active editor/terminal when tapping symbol key on touch devices
            e.preventDefault();
          }}
          onMouseDown={(e) => {
            // Keep focus on active editor/terminal when tapping symbol key
            e.preventDefault();
          }}
          onClick={() => sendSymbol(symbol)}
        >
          {symbol}
        </button>
      ))}
    </div>
  );
}
