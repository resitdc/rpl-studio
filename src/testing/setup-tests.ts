import '@testing-library/jest-dom/vitest';
import { createElement, type ChangeEvent } from 'react';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

vi.mock('@/lib/monaco/setup-monaco', () => ({
  ensureMonacoSetup: vi.fn(),
}));

vi.mock('@monaco-editor/react', () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (val: string | undefined) => void;
  }) =>
    createElement('textarea', {
      'data-testid': 'monaco-editor-mock',
      value: value ?? '',
      onChange: (e: ChangeEvent<HTMLTextAreaElement>) => onChange?.(e.target.value),
    }),
}));

afterEach(() => {
  cleanup();
});

if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}
