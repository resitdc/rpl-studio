import { create } from 'zustand';
import { commandRegistry } from '@/core/commands';
import { eventBus } from '@/core/events';
import {
  deleteRuntimePackage,
  downloadRuntimePackage,
  executeCodeWithRuntime,
  fetchRuntimeManifest,
  listInstalledRuntimesForLanguage,
  setEmbeddedMysqlEnabledIpc,
} from '../services/runtime-ipc';
import type {
  ActiveDocumentSnapshot,
  RuntimeState,
} from '../types/runtime.types';

const EXTERNAL_LANGUAGE_BY_EXT: Record<string, string> = {
  php: 'php',
  js: 'node',
  mjs: 'node',
  cjs: 'node',
  py: 'python',
  java: 'java',
  go: 'go',
  rb: 'ruby',
  dart: 'dart',
  kt: 'kt',
  kts: 'kt',
};

const CLI_SCRIPT_EXTS = new Set([
  'rpl',
  'py',
  'java',
  'go',
  'cpp',
  'cc',
  'c',
  'cs',
  'kt',
  'kts',
  'rb',
  'dart',
  'r',
  'js',
  'mjs',
  'cjs',
  'ts',
]);

/**
 * Matches Flutter `project_screen.dart` Play/Run button logic:
 * - `.html` / `.htm` files always launch the Local HTTP Server and open in Browser.
 * - PHP Web projects launch the PHP Built-in Server for non-CLI-script files (e.g. `.php`, `.html`, `.css`).
 */
export function isWebServerRunContext(
  fileName: string | null,
  detectedWebProjectType: string,
): boolean {
  if (!fileName) return false;
  const lower = fileName.toLowerCase();
  const isPureHtml = lower.endsWith('.html') || lower.endsWith('.htm');
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx + 1) : '';
  const isScriptFile = CLI_SCRIPT_EXTS.has(ext);
  return (isPureHtml || detectedWebProjectType === 'php-web') && !isScriptFile;
}

function getExternalLanguageForFile(fileName: string): string | null {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx === -1) return null;
  const ext = fileName.slice(dotIdx + 1).toLowerCase();
  return EXTERNAL_LANGUAGE_BY_EXT[ext] ?? null;
}

function normalizeTerminalOutput(output: string): string {
  const crlf = output.replace(/\r?\n/g, '\r\n');
  return crlf.endsWith('\r\n') || crlf.length === 0 ? crlf : `${crlf}\r\n`;
}

export const useRuntimeStore = create<RuntimeState>((set, get) => {
  const executeDocument = async (
    filePath: string,
    fileName: string,
    content: string,
    exePath?: string,
  ) => {
    set({ isRunningCode: true, versionPicker: null });
    eventBus.emit('terminal:write', {
      text: `\r\n>_ run ${fileName}\r\n`,
      openPanel: true,
    });

    try {
      const res = await executeCodeWithRuntime({
        filePath,
        content,
        exePath: exePath ?? null,
      });

      const formatted = normalizeTerminalOutput(res.output);
      if (formatted) {
        eventBus.emit('terminal:write', { text: formatted, openPanel: true });
      }

      if (fileName.toLowerCase().endsWith('.rpl')) {
        eventBus.emit('rakoda:executed', {
          output: res.output,
          durationMs: res.durationMs,
        });
      }

      if (res.generatedImage) {
        set({ generatedImage: res.generatedImage });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      eventBus.emit('terminal:write', {
        text: `\x1b[31m>_ Error: ${msg}\x1b[0m\r\n`,
        openPanel: true,
      });
    } finally {
      set({ isRunningCode: false });
    }
  };

  return {
    isManagerOpen: false,
    manifest: null,
    isLoadingManifest: false,
    manifestError: null,
    progressById: {},
    pendingDeleteEntry: null,
    togglingBuiltInId: null,

    activeFilePath: null,
    activeFileName: null,
    serverIsRunning: false,
    serverPort: null,
    detectedWebProjectType: 'none',
    isRunningCode: false,
    versionPicker: null,
    generatedImage: null,

    openManager: async () => {
      set({ isManagerOpen: true });
      await get().loadManifest();
    },

    closeManager: () => set({ isManagerOpen: false, pendingDeleteEntry: null }),

    loadManifest: async () => {
      set({ isLoadingManifest: true, manifestError: null });
      try {
        const manifest = await fetchRuntimeManifest();
        set({ manifest, isLoadingManifest: false, manifestError: null });
      } catch (err) {
        set({
          isLoadingManifest: false,
          manifestError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    downloadRuntime: async (entry) => {
      if (!entry.target) return;

      set((state) => ({
        progressById: {
          ...state.progressById,
          [entry.id]: {
            runtimeId: entry.id,
            stage: 'downloading',
            progress: 0,
            downloadedBytes: 0,
            totalBytes: entry.target?.size ?? 0,
            message: null,
          },
        },
      }));

      try {
        const installPath = await downloadRuntimePackage({
          runtimeKey: entry.runtimeKey,
          version: entry.version,
          url: entry.target.url,
          sha256: entry.target.sha256,
        });

        set((state) => ({
          manifest: state.manifest
            ? {
                ...state.manifest,
                entries: state.manifest.entries.map((item) =>
                  item.id === entry.id
                    ? { ...item, isInstalled: true, installPath }
                    : item,
                ),
              }
            : null,
          progressById: {
            ...state.progressById,
            [entry.id]: {
              runtimeId: entry.id,
              stage: 'installed',
              progress: 1,
              downloadedBytes: entry.target?.size ?? 0,
              totalBytes: entry.target?.size ?? 0,
              message: null,
            },
          },
        }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set((state) => ({
          progressById: {
            ...state.progressById,
            [entry.id]: {
              runtimeId: entry.id,
              stage: 'error',
              progress: 0,
              downloadedBytes: 0,
              totalBytes: entry.target?.size ?? 0,
              message,
            },
          },
        }));
      }
    },

    requestDeleteRuntime: (entry) => set({ pendingDeleteEntry: entry }),

    cancelDeleteRuntime: () => set({ pendingDeleteEntry: null }),

    toggleBuiltInRuntime: async (builtIn, enabled) => {
      if (builtIn.languageKey !== 'mysql') return;
      set({ togglingBuiltInId: builtIn.id });
      try {
        const res = await setEmbeddedMysqlEnabledIpc(enabled);
        set((state) => ({
          togglingBuiltInId: null,
          manifest: state.manifest
            ? {
                ...state.manifest,
                builtInRuntimes: state.manifest.builtInRuntimes.map((item) =>
                  item.id === builtIn.id
                    ? { ...item, enabled: res.enabled }
                    : item,
                ),
              }
            : null,
        }));
        eventBus.emit('mysql:stateChanged', {
          enabled: res.enabled,
          running: res.running,
          port: res.port,
        });
      } catch (err) {
        set({
          togglingBuiltInId: null,
          manifestError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    confirmDeleteRuntime: async () => {
      const target = get().pendingDeleteEntry;
      if (!target) return;

      try {
        await deleteRuntimePackage({
          runtimeKey: target.runtimeKey,
          version: target.version,
        });
        set((state) => {
          const nextProgress = { ...state.progressById };
          delete nextProgress[target.id];
          return {
            pendingDeleteEntry: null,
            progressById: nextProgress,
            manifest: state.manifest
              ? {
                  ...state.manifest,
                  entries: state.manifest.entries.map((item) =>
                    item.id === target.id
                      ? { ...item, isInstalled: false, installPath: null }
                      : item,
                  ),
                }
              : null,
          };
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set((state) => ({
          pendingDeleteEntry: null,
          progressById: {
            ...state.progressById,
            [target.id]: {
              runtimeId: target.id,
              stage: 'error',
              progress: 0,
              downloadedBytes: 0,
              totalBytes: 0,
              message,
            },
          },
        }));
      }
    },

    applyProgressEvent: (payload) => {
      set((state) => ({
        progressById: {
          ...state.progressById,
          [payload.runtimeId]: payload,
        },
      }));
    },

    setActiveFile: (path, fileName) =>
      set({ activeFilePath: path, activeFileName: fileName }),

    setServerState: (serverIsRunning, serverPort, detectedWebProjectType) =>
      set({ serverIsRunning, serverPort, detectedWebProjectType }),

    runActiveFile: async () => {
      if (get().isRunningCode) return;

      const doc = await commandRegistry.execute<ActiveDocumentSnapshot | null>(
        'editor.getActiveDocument',
      );
      if (!doc) return;

      const { serverIsRunning, detectedWebProjectType } = get();
      if (isWebServerRunContext(doc.fileName, detectedWebProjectType)) {
        if (serverIsRunning) {
          eventBus.emit('browser:stopWebServer');
          return;
        }
        // Save any unsaved HTML/PHP edits first so the local HTTP server serves fresh content
        try {
          await commandRegistry.execute('editor.save');
        } catch {
          // Proceed even if file is already clean
        }
        eventBus.emit('browser:runWebServer', {
          filePath: doc.path,
          fileName: doc.fileName,
        });
        return;
      }

      const externalLang = getExternalLanguageForFile(doc.fileName);
      if (!externalLang) {
        if (!doc.fileName.toLowerCase().endsWith('.rpl')) {
          eventBus.emit('terminal:write', {
            text: `\r\n>_ File "${doc.fileName}" bukan skrip yang dapat dijalankan langsung. Buka file .rpl, .html, .php, .js, .py, .java, .go, .rb, .dart, atau .kt.\r\n`,
            openPanel: true,
          });
          return;
        }
        // Native Rakoda (.rpl) execution
        await executeDocument(doc.path, doc.fileName, doc.content);
        return;
      }

      try {
        const installed = await listInstalledRuntimesForLanguage(externalLang);
        if (installed.options.length === 0) {
          eventBus.emit('terminal:write', {
            text: `\r\n>_ run ${doc.fileName}\r\n>_ Error: Runtime ${externalLang.toUpperCase()} belum terpasang. Silakan unduh melalui Pengelola Runtime.\r\n`,
            openPanel: true,
          });
          return;
        }

        if (installed.options.length > 1) {
          set({
            versionPicker: {
              language: externalLang,
              filePath: doc.path,
              fileName: doc.fileName,
              content: doc.content,
              options: installed.options,
            },
          });
          return;
        }

        await executeDocument(
          doc.path,
          doc.fileName,
          doc.content,
          installed.options[0]?.exePath,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        eventBus.emit('terminal:write', {
          text: `\r\n>_ Error: ${msg}\r\n`,
          openPanel: true,
        });
      }
    },

    selectVersionAndRun: async (exePath) => {
      const picker = get().versionPicker;
      if (!picker) return;
      await executeDocument(
        picker.filePath,
        picker.fileName,
        picker.content,
        exePath,
      );
    },

    cancelVersionPicker: () => {
      set({ versionPicker: null });
      eventBus.emit('terminal:write', {
        text: 'Eksekusi dibatalkan.\r\n',
        openPanel: true,
      });
    },

    closeGeneratedImage: () => set({ generatedImage: null }),

    openGeneratedImageInTab: () => {
      const img = get().generatedImage;
      if (!img) return;
      set({ generatedImage: null });
      eventBus.emit('file:openRequested', { path: img.path });
    },
  };
});
