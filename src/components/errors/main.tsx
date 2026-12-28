import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import styles from './MainErrorFallback.module.scss';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AppErrorBoundary]', error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div className={styles.container} role="alert">
          <h2 className={styles.title}>Terjadi kesalahan pada tampilan</h2>
          <pre className={styles.details}>{this.state.error.message}</pre>
          <Button onClick={() => window.location.reload()}>Muat Ulang</Button>
        </div>
      );
    }
    return this.props.children;
  }
}
