import type { StudioEditorTheme } from '@/lib/monaco';

export interface StudioSettingsSnapshot {
  isLowEndMode: boolean;
  isAutoSave: boolean;
  isAutoCloseHtmlTags: boolean;
  isWordWrap: boolean;
  editorFontSize: number;
  editorTheme: StudioEditorTheme;
  terminalFontSize: number;
  terminalHeight: number;
}

export interface IdentityProfileSnapshot {
  uuid: string;
  name: string;
  avatar: string;
}

export interface EditorLiveSnapshot {
  path: string;
  fileName: string;
  content: string;
  selectionStart: number;
  selectionEnd: number;
  selectionStartLine: number;
  selectionStartColumn: number;
  selectionEndLine: number;
  selectionEndColumn: number;
}

/**
 * Global Event Map — The ONLY contract for cross-feature pub/sub communication.
 *
 * Rules:
 * - Features MUST NOT import other features directly.
 * - Add well-typed domain events here when one feature needs to notify others.
 */
export interface StudioEventMap {
  'workspace:opened': { path: string };
  'workspace:closed': undefined;
  'file:openRequested': { path: string; line?: number; column?: number };
  'file:saved': { path: string };
  'file:renamed': { oldPath: string; newPath: string; newName: string };
  'file:deleted': { path: string };
  'files:replaced': { paths: string[] };
  'settings:changed': StudioSettingsSnapshot;
  'settings:toggleWordWrap': undefined;
  'identity:updated': IdentityProfileSnapshot;
  'terminal:write': { text: string; openPanel?: boolean };
  'terminal:clear': undefined;
  'terminal:open': undefined;
  'terminal:toggle': undefined;
  'terminal:selectAll': undefined;
  'editor:insertText': { text: string };
  'editor:selectAll': undefined;
  'editor:undo': undefined;
  'editor:redo': undefined;
  'editor:dirtyStateChanged': { dirtyCount: number };
  'editor:saveAllDirty': { resolve: (allSaved: boolean) => void };
  'ui:requestExitConfirm': undefined;
  'tab:closeActive': undefined;
  'editor:activeFileChanged': {
    path: string | null;
    fileName: string | null;
    language: string | null;
  };
  'editor:contentChanged': EditorLiveSnapshot;
  'editor:requestSnapshot': undefined;
  'browser:openUrl': { url: string };
  'browser:visibilityChanged': { visible: boolean };
  'browser:runWebServer': { filePath?: string; fileName?: string };
  'browser:stopWebServer': undefined;
  'browser:serverStateChanged': {
    isRunning: boolean;
    port: number | null;
    detectedProjectType: string;
  };
  'database:openSqliteFile': { path: string };
  'mysql:stateChanged': { enabled: boolean; running: boolean; port: number };
  'rightPanel:toggle': { id?: string } | undefined;
  'rightPanel:setOpen': { open: boolean; id?: string };
  'antigravity:attachFile': { path: string; name: string };
  'ui:modalVisibilityChanged': { open: boolean };
  'rakoda:executed': { output: string; durationMs: number };
  'notification:show': { level: 'info' | 'success' | 'warning' | 'error'; message: string };
}

type EventKey = keyof StudioEventMap;
type EventHandler<K extends EventKey> = (payload: StudioEventMap[K]) => void;

class TypedEventBus {
  private listeners = new Map<EventKey, Set<EventHandler<EventKey>>>();

  on<K extends EventKey>(event: K, handler: EventHandler<K>): () => void {
    const set = this.listeners.get(event) ?? new Set<EventHandler<EventKey>>();
    set.add(handler as EventHandler<EventKey>);
    this.listeners.set(event, set);

    return () => {
      set.delete(handler as EventHandler<EventKey>);
    };
  }

  hasListeners(event: EventKey): boolean {
    const set = this.listeners.get(event);
    return Boolean(set && set.size > 0);
  }

  emit<K extends EventKey>(
    event: K,
    ...args: StudioEventMap[K] extends undefined ? [] : [StudioEventMap[K]]
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    const payload = args[0] as StudioEventMap[K];
    for (const handler of set) {
      handler(payload);
    }
  }
}

export const eventBus = new TypedEventBus();
