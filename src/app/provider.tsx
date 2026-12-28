import { Suspense, type ReactNode } from 'react';
import { AppErrorBoundary } from '@/components/errors/main';
import { bootstrapFeatures } from './bootstrap';

bootstrapFeatures();

interface AppProviderProps {
  children: ReactNode;
}

export function AppProvider({ children }: AppProviderProps) {
  return (
    <AppErrorBoundary>
      <Suspense fallback={<div>Memuat RPL Studio...</div>}>{children}</Suspense>
    </AppErrorBoundary>
  );
}
