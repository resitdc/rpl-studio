import { Suspense, useEffect, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AppErrorBoundary } from '@/components/errors/main';
import { eventBus } from '@/core/events';
import { invokeCommand, isTauriRuntime } from '@/core/ipc';
import { bootstrapFeatures } from './bootstrap';
import { handleGlobalEditAction, type NativeEditAction } from './select-all';

bootstrapFeatures();

interface AppProviderProps {
  children: ReactNode;
}

interface NativeEditActionPayload {
  action: NativeEditAction;
  childBrowserVisible?: boolean;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
}

export function AppProvider({ children }: AppProviderProps) {
  // Suppress native browser/WebView context menu ("Reload", "Inspect", etc.) globally
  // while preserving standard Cut/Copy/Paste right-click inside plain text inputs & textareas.
  useEffect(() => {
    const suppressNativeContextMenu = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        const isPlainInput =
          (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) &&
          !target.closest('.monaco-editor') &&
          !target.closest('.xterm');
        if (isPlainInput) return;
      }
      event.preventDefault();
    };
    window.addEventListener('contextmenu', suppressNativeContextMenu);
    return () => {
      window.removeEventListener('contextmenu', suppressNativeContextMenu);
    };
  }, []);

  // Cross-OS window/tab lifecycle shortcuts:
  // - Cmd+W (macOS) / Ctrl+W (Windows & Linux): close active tab, NEVER close the whole app
  // - Cmd+Q (macOS native menu + fallback) / Ctrl+Q (Windows & Linux): save dirty tabs or prompt before quit
  useEffect(() => {
    let dirtyCount = 0;
    const offDirty = eventBus.on('editor:dirtyStateChanged', ({ dirtyCount: count }) => {
      dirtyCount = count;
    });

    const onGlobalKeyDown = (event: KeyboardEvent) => {
      const mac = isMacPlatform();
      const primaryMod = mac
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (!primaryMod || event.altKey || event.shiftKey) return;

      const key = event.key.toLowerCase();
      if (event.code === 'KeyW' || key === 'w') {
        event.preventDefault();
        eventBus.emit('tab:closeActive');
        return;
      }

      if (event.code === 'KeyQ' || key === 'q') {
        if (isTauriRuntime()) {
          event.preventDefault();
          if (dirtyCount > 0) {
            eventBus.emit('ui:requestExitConfirm');
            return;
          }
          void invokeCommand('app_quit');
        }
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown, { capture: true });
    return () => {
      offDirty();
      window.removeEventListener('keydown', onGlobalKeyDown, { capture: true });
    };
  }, []);

  // Bridge macOS native menu accelerators (Cmd+W, Cmd+Z, Cmd+Shift+Z, Cmd+A) into the IDE.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const register = (promise: Promise<() => void>) => {
      void promise
        .then((fn) => {
          if (disposed) {
            fn();
          } else {
            unlisteners.push(fn);
          }
        })
        .catch(() => {
          // Ignore outside Tauri runtime
        });
    };

    register(
      listen<NativeEditActionPayload>('rpl:edit-action', (event) => {
        const payload = event.payload;
        if (payload?.action) {
          handleGlobalEditAction(payload.action, Boolean(payload.childBrowserVisible));
        }
      }),
    );

    register(
      listen('rpl:close-tab', () => {
        eventBus.emit('tab:closeActive');
      }),
    );

    return () => {
      disposed = true;
      for (const unlisten of unlisteners) unlisten();
    };
  }, []);

  return (
    <AppErrorBoundary>
      <Suspense fallback={<div>Memuat RPL Studio...</div>}>{children}</Suspense>
    </AppErrorBoundary>
  );
}
