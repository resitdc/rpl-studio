import { Suspense, useEffect, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AppErrorBoundary } from '@/components/errors/main';
import { isTauriRuntime } from '@/core/ipc';
import { bootstrapFeatures } from './bootstrap';
import { handleGlobalSelectAll } from './select-all';

bootstrapFeatures();

interface AppProviderProps {
  children: ReactNode;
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

  // Bridge macOS native Edit -> Select All (Cmd+A) menu accelerator into the IDE.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen<boolean>('rpl:select-all', (event) => {
      handleGlobalSelectAll(Boolean(event.payload));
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
