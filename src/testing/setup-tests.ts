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
  editor: {
    getModel: (uri: { path: string }) => mockModels.get(uri.path) ?? null,
    getModels: () => Array.from(mockModels.values()),
  },
};

function MockMonacoEditor({
  path = '/untitled',
  value,
  defaultValue,
  onMount,
}: {
  path?: string;
  value?: string;
  defaultValue?: string;
  onMount?: (editor: unknown, monaco: unknown) => void;
}) {
  const [, setTick] = useState(0);
  const initial = value ?? defaultValue ?? '';
  const model = getOrCreateMockModel(path, initial);

  useEffect(() => {
    currentMockPath = path;
    getOrCreateMockModel(path, initial);
    for (const cb of mockModelListeners) cb();
  }, [path, initial]);

  useEffect(() => {
    currentMockPath = path;
    const fakeEditor = {
      getModel: () => mockModels.get(currentMockPath) ?? null,
      onDidChangeModel: (cb: () => void) => {
        mockModelListeners.push(cb);
        return { dispose: () => {} };
      },
      onDidChangeCursorPosition: () => ({ dispose: () => {} }),
      onDidChangeModelContent: (cb: (ev: MockContentChangeEvent) => void) => {
        mockContentListeners.push(cb);
        return { dispose: () => {} };
      },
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
    const targetModel = getOrCreateMockModel(currentMockPath, '');
    targetModel.setValue(nextVal);
    setTick((t) => t + 1);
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
