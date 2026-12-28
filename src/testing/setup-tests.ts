import '@testing-library/jest-dom/vitest';
import { createElement, type ChangeEvent } from 'react';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Seed a default user identity so existing feature tests are not blocked by
// the non-cancellable first-launch onboarding dialog. Identity tests clear
// localStorage explicitly when testing onboarding.
if (typeof window !== 'undefined' && window.localStorage) {
  window.localStorage.setItem('identity_name', 'Test User');
  window.localStorage.setItem('identity_avatar', 'Test User');
}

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
