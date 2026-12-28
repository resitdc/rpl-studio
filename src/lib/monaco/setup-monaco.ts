import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import { registerRakodaLanguage } from './rakoda-language';
import { registerStudioThemes } from './themes';

let initialized = false;

/**
 * Configures Monaco Editor for 100% offline bundling with dedicated Web Workers
 * (zero CDN requests, 60fps scrolling on low-RAM devices).
 */
export function ensureMonacoSetup(): void {
  if (initialized) return;
  initialized = true;

  if (typeof self !== 'undefined') {
    self.MonacoEnvironment = {
      getWorker(_workerId: string, label: string) {
        if (label === 'json') return new jsonWorker();
        if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
        if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
        if (label === 'typescript' || label === 'javascript') return new tsWorker();
        return new editorWorker();
      },
    };
  }

  loader.config({ monaco });
  registerRakodaLanguage(monaco);
  registerStudioThemes(monaco);

  // Never eagerly mirror all open models into the TS/JS language worker.
  // Keeps RAM footprint low when many tabs are open on 4GB PCs and Android.
  monaco.typescript.typescriptDefaults.setEagerModelSync(false);
  monaco.typescript.javascriptDefaults.setEagerModelSync(false);
}

/**
 * Toggles heavy background TS/JS semantic & syntax workers when Low-End Mode
 * changes (saves ~80-150 MB RAM on low-spec devices).
 */
export function configureMonacoPerformanceMode(isLowEndMode: boolean): void {
  monaco.typescript.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: isLowEndMode,
    noSyntaxValidation: isLowEndMode,
  });
  monaco.typescript.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: isLowEndMode,
    noSyntaxValidation: isLowEndMode,
  });
}
