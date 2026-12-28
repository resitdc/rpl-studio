import { Suspense, useEffect, type ReactNode } from 'react';
import { AppErrorBoundary } from '@/components/errors/main';
import { bootstrapFeatures } from './bootstrap';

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

  return (
    <AppErrorBoundary>
      <Suspense fallback={<div>Memuat RPL Studio...</div>}>{children}</Suspense>
    </AppErrorBoundary>
  );
}
