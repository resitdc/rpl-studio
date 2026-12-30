export type AgyExecutionMode = 'turbo' | 'accept-edits' | 'ask' | 'plan';

export interface AgyStatus {
  installed: boolean;
  path: string | null;
  version: string | null;
  platform: string;
  isAndroid: boolean;
}

export interface AgyInstallProgressEvent {
  stage: string;
  message: string;
  progress: number;
}

export interface AgyModel {
  id: string;
  label: string;
}

export interface AgyUsageBucket {
  id: string;
  name: string;
  description?: string | null;
  window: string;
  remainingFraction: number;
  remainingPct: number;
  resetTime?: string | null;
}

export interface AgyUsageGroup {
  name: string;
  description?: string | null;
  buckets: AgyUsageBucket[];
}

export interface AgyUsageData {
  description?: string | null;
  groups: AgyUsageGroup[];
}

export interface AgyAccountInfo {
  signedIn: boolean;
  email?: string | null;
  method?: string | null;
  rawStatus: string;
  usage?: AgyUsageData | null;
  usageError?: string | null;
}

export interface AgyLoginStartResult {
  mode: 'browser' | 'code';
  message: string;
  authUrl?: string | null;
}

export interface AgyToolStep {
  stepIndex: number;
  name: string;
  title?: string | null;
  state: 'ACTIVE' | 'PENDING' | 'DONE' | 'FAILED' | string;
  durationSeconds?: number | null;
  parameters?: Record<string, unknown> | null;
  output?: string | null;
}

export interface AgyPlanStep {
  title: string;
  status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed' | string;
}

export interface AgyEditedFile {
  path: string;
  action: 'edited' | 'created' | string;
}

export interface AgyAttachment {
  id: string;
  name: string;
  path: string;
  kind: 'image' | 'file';
}

export interface AgyUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AgyChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  thought?: string | null;
  focus?: string | null;
  steps?: AgyPlanStep[];
  editedFiles?: AgyEditedFile[];
  attachments?: AgyAttachment[];
  tools?: AgyToolStep[];
  model?: string | null;
  durationSeconds?: number | null;
  usage?: AgyUsageSummary | null;
  status?: 'streaming' | 'done' | 'stopped' | 'error' | string | null;
  createdAt: string;
}

export interface AgyProjectTranscript {
  projectPath: string;
  conversationId: string;
  model?: string | null;
  updatedAt: string;
  messages: AgyChatMessage[];
}

export interface AgyPermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface AgyPermissionToolCall {
  toolCallId?: string;
  name?: string;
  title?: string;
  args?: Record<string, unknown>;
  rawInput?: Record<string, unknown>;
}

export interface AgyPermissionRequest {
  runId: string;
  permId: string;
  toolCall: AgyPermissionToolCall;
  options: AgyPermissionOption[];
}

export interface AgyStreamPayload {
  event:
    | 'run_started'
    | 'init'
    | 'thought_delta'
    | 'text_delta'
    | 'steps_update'
    | 'focus_update'
    | 'files_update'
    | 'tool_update'
    | 'permission_request'
    | 'error'
    | 'done';
  runId?: string;
  projectPath?: string;
  conversationId?: string;
  model?: string;
  mode?: string;
  delta?: string;
  steps?: AgyPlanStep[];
  focus?: string;
  files?: AgyEditedFile[];
  tool?: AgyToolStep;
  permId?: string;
  toolCall?: AgyPermissionToolCall;
  options?: AgyPermissionOption[];
  error?: string;
  status?: string;
  durationSeconds?: number;
  usage?: AgyUsageSummary | null;
  editedFiles?: AgyEditedFile[];
}
