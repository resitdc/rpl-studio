import type { AppInfo } from '@core/ipc';
import type { AsyncStatus } from '@shared/types/result';

export interface ExecuteRakodaResponse {
  output: string;
  durationMs: number;
}

export interface WelcomeState {
  appInfo: AppInfo | null;
  sampleCode: string;
  output: string;
  durationMs: number | null;
  status: AsyncStatus;
  errorMessage: string | null;
  loadAppInfo: () => Promise<void>;
  setSampleCode: (code: string) => void;
  runSampleCode: () => Promise<void>;
}
