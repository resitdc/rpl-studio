import { eventBus } from '@/core/events';
import type { FeatureModule } from '@/core/registry';
import {
  EditorCursorStatus,
  EditorLanguageStatus,
} from './components/EditorStatusBarItems';
import { EditorTitleBarActions } from './components/EditorTitleBarActions';
import { EditorWorkspace } from './components/EditorWorkspace';
import { QuickPaletteModal } from './components/QuickPaletteModal';
import {
  getActiveSelectionSnapshot,
  getLiveDocumentContent,
  insertTextAtMonacoCursor,
  triggerMonacoFormat,
  triggerMonacoSelectAll,
} from './services/monaco-bridge';
import { useEditorStore } from './store/editor-store';
import { usePaletteStore } from './store/palette-store';

let disposers: Array<() => void> = [];

export const editorFeature: FeatureModule = {
  id: 'editor',
  name: 'Code Editor',
  mainViews: [
    {
      id: 'editor.main',
      title: 'Editor',
      order: 0,
      component: EditorWorkspace,
    },
  ],
  titleBarActions: [
    {
      id: 'editor.actions',
      order: 10,
      component: EditorTitleBarActions,
    },
  ],
  statusBarItems: [
    {
      id: 'editor.language',
      alignment: 'left',
      order: 0,
      component: EditorLanguageStatus,
    },
    {
      id: 'editor.cursor',
      alignment: 'right',
      order: 0,
      component: EditorCursorStatus,
    },
  ],
  overlays: [
    {
      id: 'editor.quickPalette',
      order: 15,
      component: QuickPaletteModal,
    },
  ],
  commands: [
    {
      id: 'editor.quickOpen',
      title: 'Quick Open File',
      category: 'Editor',
      shortcut: 'Ctrl+P',
      handler: () => usePaletteStore.getState().openPalette('files'),
    },
    {
      id: 'editor.commandPalette',
      title: 'Command Palette',
      category: 'Editor',
      shortcut: 'Ctrl+Shift+P',
      handler: () => usePaletteStore.getState().openPalette('commands'),
    },
    {
      id: 'editor.formatDocument',
      title: 'Rapikan Kode (Format Document)',
      category: 'Editor',
      shortcut: 'Shift+Alt+F',
      handler: () => triggerMonacoFormat(),
    },
    {
      id: 'editor.selectAll',
      title: 'Pilih Semua (Select All)',
      category: 'Editor',
      shortcut: 'Cmd/Ctrl+A',
      handler: () => triggerMonacoSelectAll(),
    },
    {
      id: 'editor.toggleWordWrap',
      title: 'Toggle Word Wrap',
      category: 'Editor',
      shortcut: 'Option/Alt+Z',
      handler: () => eventBus.emit('settings:toggleWordWrap'),
    },
    {
      id: 'editor.save',
      title: 'Simpan File Aktif',
      category: 'Editor',
      shortcut: 'Ctrl+S',
      handler: async () => {
        await useEditorStore.getState().saveActiveTab();
      },
    },
    {
      id: 'editor.closeTab',
      title: 'Tutup Tab Aktif',
      category: 'Editor',
      shortcut: 'Ctrl+W',
      handler: () => useEditorStore.getState().requestCloseActiveTab(),
    },
    {
      id: 'editor.zoomIn',
      title: 'Perbesar Font Editor',
      category: 'Editor',
      handler: () => useEditorStore.getState().zoomIn(),
    },
    {
      id: 'editor.zoomOut',
      title: 'Perkecil Font Editor',
      category: 'Editor',
      handler: () => useEditorStore.getState().zoomOut(),
    },
    {
      id: 'editor.getActiveDocument',
      title: 'Ambil Dokumen Aktif',
      category: 'Editor',
      handler: () => {
        const state = useEditorStore.getState();
        if (!state.activePath) return null;
        const tab = state.tabs.find((t) => t.path === state.activePath);
        if (!tab || tab.viewerId) return null;
        return {
          path: tab.path,
          fileName: tab.fileName,
          language: tab.language,
          content: getLiveDocumentContent(tab.path),
        };
      },
    },
  ],
  onInit: () => {
    for (const dispose of disposers) dispose();
    let prevActivePath: string | null = null;
    const unsubStore = useEditorStore.subscribe((state) => {
      if (state.activePath === prevActivePath) return;
      prevActivePath = state.activePath;
      const tab = state.activePath
        ? state.tabs.find((t) => t.path === state.activePath) ?? null
        : null;
      eventBus.emit('editor:activeFileChanged', {
        path: tab && !tab.viewerId ? tab.path : null,
        fileName: tab && !tab.viewerId ? tab.fileName : null,
        language: tab && !tab.viewerId ? tab.language : null,
      });
    });

    disposers = [
      unsubStore,
      eventBus.on('file:openRequested', ({ path, line }) => {
        void useEditorStore.getState().openFile(path, line);
      }),
      eventBus.on('workspace:opened', ({ path }) => {
        usePaletteStore.getState().setWorkspaceRoot(path);
        void useEditorStore.getState().openEntryFileForWorkspace(path);
      }),
      eventBus.on('workspace:closed', () => {
        usePaletteStore.getState().setWorkspaceRoot('');
        usePaletteStore.getState().closePalette();
        useEditorStore.getState().resetAll();
      }),
      eventBus.on('editor:saveAllDirty', ({ resolve }) => {
        void useEditorStore.getState().saveAllDirtyTabs().then(resolve);
      }),
      eventBus.on('file:renamed', ({ oldPath, newPath, newName }) => {
        useEditorStore.getState().handleFileRenamed(oldPath, newPath, newName);
      }),
      eventBus.on('file:deleted', ({ path }) => {
        useEditorStore.getState().handleFileDeleted(path);
      }),
      eventBus.on('files:replaced', ({ paths }) => {
        void useEditorStore.getState().reloadCleanTabs(paths);
      }),
      eventBus.on('editor:insertText', ({ text }) => {
        insertTextAtMonacoCursor(text);
      }),
      eventBus.on('editor:requestSnapshot', () => {
        const state = useEditorStore.getState();
        if (!state.activePath) return;
        const tab = state.tabs.find((t) => t.path === state.activePath);
        if (!tab || tab.viewerId || tab.isLargeFile) return;
        const snap = getActiveSelectionSnapshot(tab.path);
        eventBus.emit('editor:contentChanged', {
          path: tab.path,
          fileName: tab.fileName,
          ...snap,
        });
      }),
      eventBus.on('settings:changed', (s) => {
        useEditorStore.getState().applySettings({
          fontSize: s.editorFontSize,
          theme: s.editorTheme,
          wordWrap: s.isWordWrap,
          autoCloseHtmlTags: s.isAutoCloseHtmlTags,
          isAutoSave: s.isAutoSave,
          isLowEndMode: s.isLowEndMode,
        });
      }),
    ];
  },
  onDispose: () => {
    for (const dispose of disposers) dispose();
    disposers = [];
  },
};
