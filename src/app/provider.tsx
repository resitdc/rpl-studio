import { Suspense, useEffect, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AppErrorBoundary } from '@/components/errors/main';
import { isTauriRuntime } from '@/core/ipc';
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

export function AppProvider({ children }: AppProviderProps) {
  // Suppress native browser/WebView context menu ("Reload", "Inspect", etc.) globally
  // so only custom IDE context menus (Explorer, Database, Monaco Editor) appear.
  useEffect(() => {
    const suppressNativeContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };
    window.addEventListener('contextmenu', suppressNativeContextMenu);
    return () => {
      window.removeEventListener('contextmenu', suppressNativeContextMenu);
    };
  }, []);

  // Bridge macOS native Edit menu accelerators (Cmd+Z, Cmd+Shift+Z, Cmd+A) into the IDE.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen<NativeEditActionPayload>('rpl:edit-action', (event) => {
      const payload = event.payload;
      if (payload?.action) {
        handleGlobalEditAction(payload.action, Boolean(payload.childBrowserVisible));
      }
    })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Ignore outside Tauri runtime
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return (
    <AppErrorBoundary>
      <Suspense fallback={<div>Memuat RPL Studio...</div>}>{children}</Suspense>
    </AppErrorBoundary>
  );
}
