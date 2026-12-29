import '@testing-library/jest-dom/vitest';
import {
  createElement,
  useEffect,
  useState,
  type ChangeEvent,
} from 'react';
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
  configureMonacoPerformanceMode: vi.fn(),
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: 'mock-pdf-worker.mjs',
}));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(() => ({
    destroy: vi.fn(async () => undefined),
    promise: Promise.resolve({
      numPages: 3,
      getPage: vi.fn(async () => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 400 * scale,
          height: 600 * scale,
        }),
        render: () => ({
          cancel: vi.fn(),
          promise: Promise.resolve(),
        }),
      })),
    }),
  })),
}));

interface MockModel {
  uri: { path: string; toString: () => string };
  value: string;
  versionId: number;
  disposed: boolean;
  getValue: () => string;
  setValue: (v: string) => void;
  getAlternativeVersionId: () => number;
  getValueInRange: () => string;
  getLineMaxColumn: () => number;
  getLineCount: () => number;
  getValueLength: () => number;
  getOffsetAt: (pos: { lineNumber: number; column: number }) => number;
  getPositionAt: (offset: number) => { lineNumber: number; column: number };
  isDisposed: () => boolean;
  dispose: () => void;
}

type MockContentChangeEvent = {
  changes: Array<{
    text: string;
    range: { startLineNumber: number; startColumn: number };
  }>;
};

const mockModels = new Map<string, MockModel>();
let currentMockPath = '/untitled';
let mockContentListeners: Array<(ev: MockContentChangeEvent) => void> = [];
let mockModelListeners: Array<() => void> = [];

function getOrCreateMockModel(path: string, initialValue: string): MockModel {
  const existing = mockModels.get(path);
  if (existing && !existing.disposed) return existing;

  const model: MockModel = {
    uri: { path, toString: () => path },
    value: initialValue,
    versionId: 1,
    disposed: false,
    getValue: () => model.value,
    setValue: (v: string) => {
      model.value = v;
      model.versionId += 1;
    },
    getAlternativeVersionId: () => model.versionId,
    getValueInRange: () => '',
    getLineMaxColumn: () => 1,
    getLineCount: () => Math.max(1, model.value.split('\n').length),
    getValueLength: () => model.value.length,
    getOffsetAt: (pos) => {
      const lines = model.value.split('\n');
      let off = 0;
      for (let i = 0; i < Math.min(pos.lineNumber - 1, lines.length); i += 1) {
        off += (lines[i]?.length ?? 0) + 1;
      }
      return off + Math.max(0, pos.column - 1);
    },
    getPositionAt: (offset) => {
      const clamped = Math.max(0, Math.min(offset, model.value.length));
      const before = model.value.slice(0, clamped);
      const parts = before.split('\n');
      return {
        lineNumber: parts.length,
        column: (parts[parts.length - 1]?.length ?? 0) + 1,
      };
    },
    isDisposed: () => model.disposed,
    dispose: () => {
      model.disposed = true;
      mockModels.delete(path);
    },
  };
  mockModels.set(path, model);
  return model;
}

const fakeMonaco = {
  Uri: {
    parse: (p: string) => ({ path: p, toString: () => p }),
  },
  Range: class {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
    constructor(
      startLineNumber: number,
      startColumn: number,
      endLineNumber: number,
      endColumn: number,
    ) {
      this.startLineNumber = startLineNumber;
      this.startColumn = startColumn;
      this.endLineNumber = endLineNumber;
      this.endColumn = endColumn;
    }
  },
  MarkerSeverity: {
    Error: 8,
    Warning: 4,
    Info: 2,
    Hint: 1,
  },
  KeyMod: {
    CtrlCmd: 2048,
    Shift: 1024,
    Alt: 512,
  },
  KeyCode: {
    Enter: 3,
    KeyA: 31,
    KeyY: 55,
    KeyZ: 56,
  },
  editor: {
    TrackedRangeStickiness: {
      NeverGrowsWhenTypingAtEdges: 1,
    },
    setModelMarkers: vi.fn(),
    getModel: (uri: { path: string }) => mockModels.get(uri.path) ?? null,
    getModels: () => Array.from(mockModels.values()),
  },
};

function MockMonacoEditor({
  path = '/untitled',
  value,
  defaultValue,
  onChange,
  onMount,
}: {
  path?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (val: string | undefined) => void;
  onMount?: (editor: unknown, monaco: unknown) => void;
}) {
  const [, setTick] = useState(0);
  const initial = value ?? defaultValue ?? '';
  const model = getOrCreateMockModel(path, initial);
  if (value !== undefined && model.getValue() !== value) {
    model.setValue(value);
  }

  useEffect(() => {
    currentMockPath = path;
    const m = getOrCreateMockModel(path, initial);
    if (value !== undefined && m.getValue() !== value) {
      m.setValue(value);
    }
    for (const cb of mockModelListeners) cb();
  }, [path, initial, value]);

  useEffect(() => {
    currentMockPath = path;
    const fakeEditor = {
      getModel: () => mockModels.get(currentMockPath) ?? null,
      onDidChangeModel: (cb: () => void) => {
        mockModelListeners.push(cb);
        return { dispose: () => {} };
      },
      onDidChangeCursorPosition: () => ({ dispose: () => {} }),
      onDidChangeCursorSelection: () => ({ dispose: () => {} }),
      onDidChangeModelContent: (cb: (ev: MockContentChangeEvent) => void) => {
        mockContentListeners.push(cb);
        return { dispose: () => {} };
      },
      getSelection: () => ({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 1,
      }),
      deltaDecorations: vi.fn((_oldIds: string[], next: unknown[]) =>
        next.map((_, i) => `dec-${i}`),
      ),
      addCommand: vi.fn(),
      revealRangeInCenterIfOutsideViewport: vi.fn(),
      revealLineInCenter: vi.fn(),
      setPosition: vi.fn(),
      focus: vi.fn(),
      trigger: vi.fn(),
      executeEdits: vi.fn(),
      saveViewState: () => null,
      restoreViewState: vi.fn(),
    };
    onMount?.(fakeEditor, fakeMonaco);
    return () => {
      mockContentListeners = [];
      mockModelListeners = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    const targetModel = getOrCreateMockModel(path, '');
    targetModel.setValue(nextVal);
    setTick((t) => t + 1);
    onChange?.(nextVal);
    for (const cb of mockContentListeners) {
      cb({
        changes: [
          {
            text: nextVal.slice(-1),
            range: { startLineNumber: 1, startColumn: nextVal.length },
          },
        ],
      });
    }
  };

  return createElement('textarea', {
    'data-testid': 'monaco-editor-mock',
    value: model.getValue(),
    onChange: handleChange,
  });
}

vi.mock('@monaco-editor/react', () => ({
  default: MockMonacoEditor,
}));

afterEach(() => {
  mockModels.clear();
  mockContentListeners = [];
  mockModelListeners = [];
  cleanup();
});

if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: vi.fn(() => ({})),
  });
}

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
