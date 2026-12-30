import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowDown,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Cpu,
  FileCode2,
  FolderOpen,
  Globe,
  Paperclip,
  PieChart,
  Plug,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  Sparkles,
  Square,
  Terminal,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { AntigravityIcon, Button, Modal, Select } from '@/components/ui';
import { eventBus } from '@/core/events';
import { cn } from '@/utils/cn';
import { pickAttachmentFilesIpc } from '../services/antigravity-ipc';
import {
  getPermScope,
  useAntigravityStore,
} from '../store/antigravity-store';
import type {
  AgyAccountInfo,
  AgyChatMessage,
  AgyExecutionMode,
  AgyModel,
  AgyToolStep,
  AgyUsageBucket,
} from '../types/antigravity.types';
import { AccountModal } from './AccountModal';
import { AuthGate } from './AuthGate';
import { MarkdownContent } from './MarkdownContent';
import styles from './AntigravityPanel.module.scss';

interface ModelGroup {
  family: string;
  items: Array<{ id: string; tier: string; fullLabel: string }>;
}

const TIER_ORDER: Record<string, number> = {
  low: 1,
  medium: 2,
  med: 2,
  high: 3,
  xhigh: 4,
  'extra high': 4,
  max: 5,
  neon: 1,
  carbon: 2,
};

function parseModelLabel(m: AgyModel): { family: string; tier: string } {
  const match = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(m.label);
  if (match) {
    return { family: match[1]!.trim(), tier: match[2]!.trim() };
  }
  return { family: m.label.trim() || m.id, tier: 'Default' };
}

function shortTier(tier: string): string {
  const low = tier.toLowerCase();
  if (low === 'medium') return 'Med';
  if (low === 'xhigh' || low === 'extra high') return 'XHigh';
  return tier;
}

function groupModels(models: AgyModel[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>();
  for (const m of models) {
    const { family, tier } = parseModelLabel(m);
    let grp = map.get(family);
    if (!grp) {
      grp = { family, items: [] };
      map.set(family, grp);
    }
    grp.items.push({ id: m.id, tier, fullLabel: m.label });
  }
  for (const grp of map.values()) {
    grp.items.sort((a, b) => {
      const oa = TIER_ORDER[a.tier.toLowerCase()] ?? 99;
      const ob = TIER_ORDER[b.tier.toLowerCase()] ?? 99;
      return oa - ob;
    });
  }
  return Array.from(map.values());
}

function basenameOf(p: string): string {
  const clean = p.replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function fmtWorkedDuration(sec?: number | null): string {
  if (!sec || sec < 1) return '<1s';
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function fmtTokens(u?: AgyChatMessage['usage']): string {
  if (!u || !u.totalTokens) return '';
  return u.totalTokens >= 1000
    ? `${(u.totalTokens / 1000).toFixed(1)}k tok`
    : `${u.totalTokens} tok`;
}

function toolPreview(params?: Record<string, unknown> | null): string {
  if (!params) return '';
  for (const key of [
    'CommandLine',
    'Path',
    'AbsolutePath',
    'DirectoryPath',
    'TargetFile',
    'Query',
    'query',
    'ToolName',
    'url',
  ]) {
    const v = params[key];
    if (typeof v === 'string' && v.trim()) {
      const clean = v.trim().replace(/\s+/g, ' ');
      return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
    }
  }
  return '';
}

function friendlyToolLabel(t: AgyToolStep): {
  verb: string;
  detail: string;
  filePath?: string;
} {
  const n = t.name.toLowerCase();
  const p = t.parameters;
  const pathVal =
    (typeof p?.Path === 'string' && p.Path) ||
    (typeof p?.AbsolutePath === 'string' && p.AbsolutePath) ||
    (typeof p?.TargetFile === 'string' && p.TargetFile) ||
    (typeof p?.DirectoryPath === 'string' && p.DirectoryPath) ||
    '';

  if (n === 'call_mcp_tool') {
    const srv = typeof p?.ServerName === 'string' ? p.ServerName : 'mcp';
    const tn = typeof p?.ToolName === 'string' ? p.ToolName : '';
    return { verb: tn ? `${srv} · ${tn}` : srv, detail: '' };
  }
  if (n.includes('read_file') || n === 'view_file') {
    return {
      verb: 'Read',
      detail: pathVal ? basenameOf(pathVal) : toolPreview(p),
      filePath: pathVal || undefined,
    };
  }
  if (n.includes('edit_file') || n.includes('replace_file')) {
    return {
      verb: 'Edited',
      detail: pathVal ? basenameOf(pathVal) : toolPreview(p),
      filePath: pathVal || undefined,
    };
  }
  if (n.includes('write_file') || n === 'write_to_file') {
    return {
      verb: 'Created',
      detail: pathVal ? basenameOf(pathVal) : toolPreview(p),
      filePath: pathVal || undefined,
    };
  }
  if (n.includes('run_command') || n.includes('shell')) {
    const summary =
      typeof p?.toolSummary === 'string' && p.toolSummary
        ? p.toolSummary
        : toolPreview(p);
    return { verb: 'Ran', detail: summary };
  }
  if (n.includes('search_web')) {
    return { verb: 'Searched', detail: toolPreview(p) };
  }
  if (t.title && t.title !== t.name) {
    return { verb: t.title, detail: '' };
  }
  return { verb: t.name, detail: toolPreview(p) };
}

function ToolGlyph({ name, state }: { name: string; state: string }) {
  if (state === 'PENDING') {
    return <Shield size={12} className={styles.toolIconWarn} />;
  }
  if (state === 'FAILED') {
    return <XCircle size={12} className={styles.toolIconDanger} />;
  }
  const n = name.toLowerCase();
  const cls = state === 'ACTIVE' ? styles.toolIconActive : styles.toolIconMuted;
  if (n.includes('command') || n.includes('shell')) {
    return <Terminal size={12} className={cls} />;
  }
  if (
    n.includes('file') ||
    n.includes('dir') ||
    n.includes('read') ||
    n.includes('view')
  ) {
    return <FileCode2 size={12} className={cls} />;
  }
  if (n.includes('grep') || n.includes('find') || n.includes('search')) {
    return <Search size={12} className={cls} />;
  }
  if (n.includes('browser') || n.includes('url')) {
    return <Globe size={12} className={cls} />;
  }
  if (n.includes('mcp')) {
    return <Plug size={12} className={cls} />;
  }
  return <Wrench size={12} className={cls} />;
}

function pickFiveHourBucket(
  account: AgyAccountInfo | null,
  modelId: string,
): { bucket: AgyUsageBucket; groupName: string } | null {
  const groups = account?.usage?.groups;
  if (!groups || groups.length === 0) return null;
  const isThirdParty = /\b(claude|gpt|sonnet|opus|o1|o3)\b/i.test(modelId);
  const preferred = groups.find((g) =>
    isThirdParty ? /claude|gpt/i.test(g.name) : /gemini/i.test(g.name),
  );
  const ordered = preferred
    ? [preferred, ...groups.filter((g) => g !== preferred)]
    : groups;
  for (const g of ordered) {
    const b = g.buckets.find(
      (x) =>
        x.window?.toLowerCase() === '5h' ||
        x.id?.toLowerCase().includes('5h'),
    );
    if (b) return { bucket: b, groupName: g.name };
  }
  for (const g of ordered) {
    if (g.buckets[0]) return { bucket: g.buckets[0], groupName: g.name };
  }
  return null;
}

export function AntigravityPanel() {
  const projectPath = useAntigravityStore((s) => s.projectPath);
  const activeEditorFile = useAntigravityStore((s) => s.activeEditorFile);
  const status = useAntigravityStore((s) => s.status);
  const account = useAntigravityStore((s) => s.account);
  const loginMode = useAntigravityStore((s) => s.loginMode);
  const models = useAntigravityStore((s) => s.models);
  const selectedModel = useAntigravityStore((s) => s.selectedModel);
  const mode = useAntigravityStore((s) => s.mode);
  const isInitializing = useAntigravityStore((s) => s.isInitializing);
  const isLoadingChat = useAntigravityStore((s) => s.isLoadingChat);
  const messages = useAntigravityStore((s) => s.messages);
  const attachments = useAntigravityStore((s) => s.composerAttachments);
  const isStreaming = useAntigravityStore((s) => s.isStreaming);
  const pendingPerms = useAntigravityStore((s) => s.pendingPerms);
  const answeringPermIds = useAntigravityStore((s) => s.answeringPermIds);
  const sessionGrants = useAntigravityStore((s) => s.sessionGrants);
  const isResetConfirmOpen = useAntigravityStore((s) => s.isResetConfirmOpen);
  const toastMessage = useAntigravityStore((s) => s.toastMessage);

  const initialize = useAntigravityStore((s) => s.initialize);
  const refreshStatusAndAccount = useAntigravityStore(
    (s) => s.refreshStatusAndAccount,
  );
  const loadProjectChat = useAntigravityStore((s) => s.loadProjectChat);
  const setSelectedModel = useAntigravityStore((s) => s.setSelectedModel);
  const setMode = useAntigravityStore((s) => s.setMode);
  const sendMessage = useAntigravityStore((s) => s.sendMessage);
  const stopRun = useAntigravityStore((s) => s.stopRun);
  const respondPermission = useAntigravityStore((s) => s.respondPermission);
  const revokeSessionGrant = useAntigravityStore((s) => s.revokeSessionGrant);
  const setAccountModalOpen = useAntigravityStore((s) => s.setAccountModalOpen);
  const setResetConfirmOpen = useAntigravityStore((s) => s.setResetConfirmOpen);
  const confirmResetChat = useAntigravityStore((s) => s.confirmResetChat);
  const addComposerAttachments = useAntigravityStore(
    (s) => s.addComposerAttachments,
  );
  const removeComposerAttachment = useAntigravityStore(
    (s) => s.removeComposerAttachment,
  );
  const clearComposerAttachments = useAntigravityStore(
    (s) => s.clearComposerAttachments,
  );
  const showToast = useAntigravityStore((s) => s.showToast);

  const [input, setInput] = useState('');
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [streamElapsedSec, setStreamElapsedSec] = useState(0);
  const [showJumpBtn, setShowJumpBtn] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const modelPickerRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);

  useEffect(() => {
    if (!status && !isInitializing) {
      void initialize();
    }
  }, [status, isInitializing, initialize]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (
        modelPickerRef.current &&
        !modelPickerRef.current.contains(e.target as Node)
      ) {
        setModelMenuOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setModelMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [modelMenuOpen]);

  useEffect(() => {
    if (!isStreaming) return;
    const t0 = Date.now();
    const id = setInterval(() => {
      setStreamElapsedSec(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [isStreaming]);

  const effectiveElapsedSec = isStreaming ? streamElapsedSec : 0;

  useEffect(() => {
    const feed = feedRef.current;
    if (!feed) return;
    if (!userScrolledUpRef.current || pendingPerms.length > 0) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [messages, isStreaming, pendingPerms]);

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const up = distance > 80;
    userScrolledUpRef.current = up;
    setShowJumpBtn(up);
  };

  const scrollToBottom = () => {
    const el = feedRef.current;
    if (!el) return;
    userScrolledUpRef.current = false;
    setShowJumpBtn(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const groupedModels = useMemo(() => groupModels(models), [models]);
  const selectedModelObj = models.find((m) => m.id === selectedModel);
  const selectedModelParts = selectedModelObj
    ? parseModelLabel(selectedModelObj)
    : { family: 'Model Default', tier: '' };
  const fiveHourUsage = useMemo(
    () => pickFiveHourBucket(account, selectedModel),
    [account, selectedModel],
  );
  const projectLabel = projectPath ? basenameOf(projectPath) : 'Proyek';

  const copyText = (text: string, label = 'Teks') => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => showToast(`${label} disalin`),
        () => showToast('Gagal menyalin'),
      );
    }
  };

  const handlePickAttachments = async () => {
    const picked = await pickAttachmentFilesIpc();
    if (picked.length > 0) {
      addComposerAttachments(picked);
    }
  };

  const handleAttachActiveFile = () => {
    if (!activeEditorFile) return;
    const { path, fileName } = activeEditorFile;
    addComposerAttachments([
      { id: `ed-${Date.now()}`, name: fileName, path, kind: 'file' },
    ]);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && attachments.length === 0) || isStreaming) return;
    const promptVal = input;
    const atts = attachments;
    setInput('');
    clearComposerAttachments();
    void sendMessage(promptVal, atts);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
        return;
      }
      if ((input.trim() || attachments.length > 0) && !isStreaming) {
        const promptVal = input;
        const atts = attachments;
        setInput('');
        clearComposerAttachments();
        void sendMessage(promptVal, atts);
      }
    }
  };

  const starterActions = [
    {
      label: 'Jelaskan struktur proyek ini',
      prompt:
        'Tolong baca struktur proyek ini dan jelaskan secara ringkas fungsi masing-masing file utamanya.',
    },
    {
      label: 'Cek & perbaiki bug kode',
      prompt:
        'Tolong periksa kode di proyek ini, temukan potensi bug atau error, dan bantu perbaiki dengan penjelasan singkat.',
    },
    {
      label: 'Buat fitur / halaman baru',
      prompt:
        'Bantu aku menambahkan fitur baru di proyek ini. Tanyakan dulu detail singkat apa yang ingin kubuat.',
    },
  ];

  const isAuthenticated = Boolean(
    status?.installed && account?.signedIn && loginMode !== 'code',
  );

  return (
    <div className={styles.panelRoot}>
      <header className={styles.panelHeader}>
        <div className={styles.headerLeft}>
          <span className={styles.brandBadge}>
            <AntigravityIcon size={15} />
          </span>
          <span className={styles.brandTitle}>Antigravity</span>
          {status?.installed && status.version ? (
            <span className={styles.versionTag}>{status.version}</span>
          ) : null}
        </div>

        <div className={styles.headerRight}>
          <button
            type="button"
            className={styles.iconBtn}
            title="Sembunyikan panel Antigravity"
            aria-label="Tutup panel Antigravity"
            onClick={() =>
              eventBus.emit('rightPanel:setOpen', {
                open: false,
                id: 'antigravity.panel',
              })
            }
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {isInitializing && !status ? (
        <div className={styles.centerState}>
          <RefreshCw size={18} className={styles.spin} />
          <span>Menyiapkan Antigravity...</span>
        </div>
      ) : !isAuthenticated ? (
        <AuthGate />
      ) : (
        <>
          <div className={styles.controlsBar}>
            <div className={styles.projectChatBar}>
              <FolderOpen size={13} className={styles.accentIcon} />
              <span
                className={styles.projectChatName}
                title={`Chat tertanam untuk proyek: ${projectPath || projectLabel}`}
              >
                {projectLabel}
              </span>
              <span className={styles.msgCountBadge}>
                {messages.length > 0 ? `${messages.length} msg` : 'Baru'}
              </span>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={isStreaming || messages.length === 0}
                title="Reset riwayat chat proyek ini"
                aria-label="Reset chat proyek"
                onClick={() => setResetConfirmOpen(true)}
              >
                <RotateCcw size={13} />
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                disabled={isLoadingChat || isStreaming}
                title="Muat ulang chat & kuota"
                aria-label="Refresh chat"
                onClick={() => {
                  if (projectPath) void loadProjectChat(projectPath);
                  void refreshStatusAndAccount(true);
                }}
              >
                <RefreshCw
                  size={13}
                  className={cn(isLoadingChat && styles.spin)}
                />
              </button>
            </div>

            <div className={styles.controlRow}>
              <div ref={modelPickerRef} className={styles.modelPicker}>
                <button
                  type="button"
                  className={cn(
                    styles.modelTrigger,
                    modelMenuOpen && styles.modelTriggerOpen,
                  )}
                  disabled={isStreaming}
                  aria-haspopup="listbox"
                  aria-expanded={modelMenuOpen}
                  title={selectedModelObj?.label || 'Pilih Model Antigravity'}
                  onClick={() => setModelMenuOpen((v) => !v)}
                >
                  <Cpu size={12} className={styles.accentIcon} />
                  <span className={styles.modelTriggerName}>
                    {selectedModelParts.family}
                  </span>
                  {selectedModelParts.tier ? (
                    <span className={styles.tierPill}>
                      {shortTier(selectedModelParts.tier)}
                    </span>
                  ) : null}
                  <ChevronDown size={11} className={styles.chevronMuted} />
                </button>

                {modelMenuOpen ? (
                  <div
                    className={styles.modelMenu}
                    role="listbox"
                    aria-label="Pilih model Antigravity"
                  >
                    {groupedModels.length === 0 ? (
                      <div className={styles.modelEmpty}>
                        Memuat daftar model...
                      </div>
                    ) : (
                      groupedModels.map((grp) => (
                        <div key={grp.family} className={styles.modelGroup}>
                          <div className={styles.modelGroupTitle}>
                            {grp.family}
                          </div>
                          <div className={styles.tierRow}>
                            {grp.items.map((item) => {
                              const active = item.id === selectedModel;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  role="option"
                                  aria-selected={active}
                                  className={cn(
                                    styles.tierBtn,
                                    active && styles.tierBtnActive,
                                  )}
                                  title={item.fullLabel}
                                  onClick={() => {
                                    setSelectedModel(item.id);
                                    setModelMenuOpen(false);
                                  }}
                                >
                                  {shortTier(item.tier)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>

              <div
                className={cn(
                  styles.modeSelectWrap,
                  mode === 'turbo' && styles.modeSelectTurbo,
                )}
                title={
                  mode === 'turbo'
                    ? 'Mode Turbo: Izinkan semua edit file & perintah secara otomatis'
                    : mode === 'accept-edits'
                      ? 'Edit Auto: Edit file otomatis diizinkan, perintah tetap minta izin'
                      : mode === 'ask'
                        ? 'Tanya Izin: Minta persetujuan manual untuk setiap edit file & perintah'
                        : 'Plan: Hanya merencanakan tanpa mengubah file'
                }
              >
                <Select
                  size="sm"
                  value={mode}
                  aria-label="Mode izin Antigravity"
                  onChange={(e) => setMode(e.target.value as AgyExecutionMode)}
                >
                  <option value="turbo">Turbo</option>
                  <option value="accept-edits">Edit Auto</option>
                  <option value="ask">Tanya Izin</option>
                  <option value="plan">Plan</option>
                </Select>
              </div>

              <button
                type="button"
                className={cn(
                  styles.usageBtn,
                  fiveHourUsage &&
                    (fiveHourUsage.bucket.remainingPct < 15
                      ? styles.usageDanger
                      : fiveHourUsage.bucket.remainingPct < 40
                        ? styles.usageWarn
                        : ''),
                )}
                aria-label="Akun dan Kuota Antigravity"
                title={
                  fiveHourUsage
                    ? `5h Limit (${fiveHourUsage.groupName}): ${fiveHourUsage.bucket.remainingPct}% · ${account?.email ?? ''}`
                    : `Akun: ${account?.email ?? 'Google'} — klik untuk detail kuota`
                }
                onClick={() => setAccountModalOpen(true)}
              >
                <PieChart size={12} />
                <span>
                  {fiveHourUsage
                    ? `5h ${fiveHourUsage.bucket.remainingPct}%`
                    : 'Akun'}
                </span>
              </button>
            </div>

            {sessionGrants.length > 0 ? (
              <div
                className={styles.grantsBar}
                aria-label="Izin otomatis sesi ini"
              >
                <Shield size={11} />
                <span>Auto-izin:</span>
                {sessionGrants.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    className={styles.grantChip}
                    title={`Cabut izin otomatis ${g.label}`}
                    onClick={() => revokeSessionGrant(g.key)}
                  >
                    <span>{g.label}</span>
                    <X size={10} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div
            ref={feedRef}
            className={styles.chatFeed}
            aria-live="polite"
            onScroll={handleFeedScroll}
          >
            {isLoadingChat ? (
              <div className={styles.centerState}>
                <RefreshCw size={16} className={styles.spin} />
                <span>Memuat riwayat chat proyek...</span>
              </div>
            ) : messages.length === 0 ? (
              <div className={styles.emptyChat}>
                <span className={styles.gateLogo}>
                  <AntigravityIcon size={24} />
                </span>
                <strong>Antigravity siap membantu</strong>
                <p className={styles.emptyChatHint}>
                  Riwayat chat ini tersimpan khusus di proyek{' '}
                  <code>{projectLabel}</code>.
                </p>
                <div className={styles.starterList}>
                  {starterActions.map((act) => (
                    <button
                      key={act.label}
                      type="button"
                      className={styles.starterBtn}
                      onClick={() => void sendMessage(act.prompt)}
                    >
                      <Sparkles size={12} />
                      <span>{act.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className={styles.userMsgWrap}>
                      <div className={styles.userBubble}>
                        {msg.attachments && msg.attachments.length > 0 ? (
                          <div className={styles.msgAttachRow}>
                            {msg.attachments.map((att) => (
                              <span key={att.id} className={styles.msgAttachPill}>
                                <Paperclip size={10} />
                                <span>{att.name}</span>
                              </span>
                            ))}
                          </div>
                        ) : null}
                        <div className={styles.userText}>{msg.text}</div>
                      </div>
                    </div>
                  );
                }

                const isLive = msg.status === 'streaming';
                const tools = msg.tools ?? [];
                const steps = msg.steps ?? [];
                const editedFiles = msg.editedFiles ?? [];
                const doneSteps = steps.filter((s) => s.status === 'done').length;
                const activeTool = tools.find(
                  (t) => t.state === 'ACTIVE' || t.state === 'PENDING',
                );
                const hasExpandable = Boolean(msg.thought) || tools.length > 0;
                const hasActivity = hasExpandable || steps.length > 0 || isLive;
                const workedSec = isLive ? effectiveElapsedSec : msg.durationSeconds;

                return (
                  <article key={msg.id} className={styles.assistantTurn}>
                    {hasActivity ? (
                      hasExpandable ? (
                        <details
                          className={styles.workDisclosure}
                          open={isLive && tools.length > 0 && steps.length === 0}
                        >
                          <summary className={styles.workSummary}>
                            <span className={styles.workLabel}>
                              {isLive ? (
                                <>
                                  <span className={styles.liveDot} />
                                  {pendingPerms.length > 0
                                    ? 'Menunggu persetujuan'
                                    : msg.focus
                                      ? msg.focus
                                      : activeTool
                                        ? friendlyToolLabel(activeTool).verb
                                        : 'Bekerja'}
                                  {effectiveElapsedSec > 0
                                    ? ` · ${fmtWorkedDuration(effectiveElapsedSec)}`
                                    : ''}
                                </>
                              ) : (
                                <>Worked for {fmtWorkedDuration(workedSec)}</>
                              )}
                            </span>
                            <ChevronRight
                              size={12}
                              className={styles.workChevron}
                            />
                            {steps.length > 0 ? (
                              <span className={styles.workProgress}>
                                {doneSteps}/{steps.length} steps
                              </span>
                            ) : tools.length > 0 ? (
                              <span className={styles.workProgress}>
                                {tools.length}{' '}
                                {tools.length === 1 ? 'action' : 'actions'}
                              </span>
                            ) : null}
                          </summary>

                          <div className={styles.workBody}>
                            {msg.thought ? (
                              <details className={styles.thoughtCard}>
                                <summary className={styles.thoughtSummary}>
                                  <Brain size={12} />
                                  <span>Thought process</span>
                                  <span className={styles.thoughtLen}>
                                    {msg.thought.length} chars
                                  </span>
                                </summary>
                                <div className={styles.thoughtBody}>
                                  {msg.thought}
                                </div>
                              </details>
                            ) : null}

                            {tools.length > 0 ? (
                              <div className={styles.toolTimeline}>
                                {tools.map((t) => {
                                  const { verb, detail, filePath } =
                                    friendlyToolLabel(t);
                                  const failed = t.state === 'FAILED';
                                  return (
                                    <details
                                      key={`${msg.id}-t-${t.stepIndex}`}
                                      className={cn(
                                        styles.toolItem,
                                        failed && styles.toolItemFailed,
                                      )}
                                    >
                                      <summary className={styles.toolSummary}>
                                        <ToolGlyph
                                          name={t.name}
                                          state={t.state}
                                        />
                                        <span className={styles.toolVerb}>
                                          {verb}
                                        </span>
                                        {detail ? (
                                          filePath ? (
                                            <button
                                              type="button"
                                              className={styles.toolFileBtn}
                                              title={`Buka ${filePath}`}
                                              onClick={(ev) => {
                                                ev.preventDefault();
                                                ev.stopPropagation();
                                                eventBus.emit(
                                                  'file:openRequested',
                                                  { path: filePath },
                                                );
                                              }}
                                            >
                                              {detail}
                                            </button>
                                          ) : (
                                            <span className={styles.toolDetail}>
                                              {detail}
                                            </span>
                                          )
                                        ) : null}
                                        {t.durationSeconds != null ? (
                                          <span className={styles.toolDur}>
                                            {t.durationSeconds.toFixed(1)}s
                                          </span>
                                        ) : null}
                                      </summary>
                                      <div className={styles.toolOutputWrap}>
                                        {t.parameters ? (
                                          <pre className={styles.toolPre}>
                                            {JSON.stringify(
                                              t.parameters,
                                              null,
                                              2,
                                            )}
                                          </pre>
                                        ) : null}
                                        {t.output ? (
                                          <pre className={styles.toolPre}>
                                            {t.output}
                                          </pre>
                                        ) : null}
                                      </div>
                                    </details>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>
                        </details>
                      ) : (
                        <div className={styles.workStaticBar}>
                          <span className={styles.workLabel}>
                            {isLive ? (
                              <>
                                <span className={styles.liveDot} />
                                {pendingPerms.length > 0
                                  ? 'Menunggu persetujuan'
                                  : msg.focus || 'Bekerja'}
                                {streamElapsedSec > 0
                                  ? ` · ${fmtWorkedDuration(streamElapsedSec)}`
                                  : ''}
                              </>
                            ) : (
                              <>Worked for {fmtWorkedDuration(workedSec)}</>
                            )}
                          </span>
                          {steps.length > 0 ? (
                            <span className={styles.workProgress}>
                              {doneSteps}/{steps.length} steps
                            </span>
                          ) : null}
                        </div>
                      )
                    ) : null}

                    {steps.length > 0 ? (
                      <div
                        className={styles.stepsCard}
                        aria-label="Tahapan Antigravity"
                      >
                        {steps.map((st, idx) => {
                          const isDone = st.status === 'done';
                          const isActive = st.status === 'in_progress';
                          const isFailed = st.status === 'failed';
                          return (
                            <div
                              key={`${msg.id}-st-${idx}`}
                              className={cn(
                                styles.stepRow,
                                isDone && styles.stepDone,
                                isActive && styles.stepActive,
                                isFailed && styles.stepFailed,
                              )}
                            >
                              {isDone ? (
                                <CheckCircle2 size={12} />
                              ) : isFailed ? (
                                <XCircle size={12} />
                              ) : (
                                <Circle size={12} />
                              )}
                              <span>{st.title}</span>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}

                    {msg.text ? (
                      <MarkdownContent text={msg.text} onCopy={copyText} />
                    ) : isLive && pendingPerms.length === 0 ? (
                      <div className={styles.thinkingRow}>
                        <span className={styles.liveDot} />
                        <span>
                          {msg.focus ||
                            (activeTool
                              ? `${friendlyToolLabel(activeTool).verb}...`
                              : 'Berpikir...')}
                        </span>
                      </div>
                    ) : null}

                    {editedFiles.length > 0 ? (
                      <details className={styles.filesStrip}>
                        <summary className={styles.filesSummary}>
                          <span>
                            {editedFiles.length}{' '}
                            {editedFiles.length === 1 ? 'file' : 'files'} changed
                          </span>
                          <ChevronRight
                            size={12}
                            className={styles.workChevron}
                          />
                        </summary>
                        <div className={styles.filesList}>
                          {editedFiles.map((ef) => (
                            <button
                              key={ef.path}
                              type="button"
                              className={styles.fileChangedRow}
                              title={`Buka ${ef.path} di Editor`}
                              onClick={() =>
                                eventBus.emit('file:openRequested', {
                                  path: ef.path,
                                })
                              }
                            >
                              <span
                                className={cn(
                                  styles.fileActionBadge,
                                  ef.action === 'created'
                                    ? styles.fileBadgeAdd
                                    : styles.fileBadgeMod,
                                )}
                              >
                                {ef.action === 'created' ? 'A' : 'M'}
                              </span>
                              <span className={styles.fileChangedName}>
                                {basenameOf(ef.path)}
                              </span>
                            </button>
                          ))}
                        </div>
                      </details>
                    ) : null}

                    {!isLive && msg.text ? (
                      <div className={styles.turnFooter}>
                        <button
                          type="button"
                          className={styles.footBtn}
                          onClick={() => copyText(msg.text, 'Jawaban')}
                        >
                          <Copy size={11} />
                          <span>Salin</span>
                        </button>
                        <span className={styles.turnMeta}>
                          {msg.model
                            ? (models.find((m) => m.id === msg.model)?.label ??
                              msg.model)
                            : ''}
                          {msg.model && fmtTokens(msg.usage) ? ' · ' : ''}
                          {fmtTokens(msg.usage)}
                        </span>
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}

            {pendingPerms.map((perm) => {
              const scope = getPermScope(perm.toolCall);
              const args =
                perm.toolCall.rawInput &&
                Object.keys(perm.toolCall.rawInput).length > 0
                  ? perm.toolCall.rawInput
                  : perm.toolCall.args;
              const busy = Boolean(answeringPermIds[perm.permId]);

              return (
                <div
                  key={perm.permId}
                  className={styles.permCard}
                  role="alertdialog"
                  aria-label="Persetujuan tool Antigravity"
                >
                  <div className={styles.permHead}>
                    <Shield size={14} className={styles.toolIconWarn} />
                    <div className={styles.permMeta}>
                      <div className={styles.permTitle}>Butuh Persetujuan</div>
                      <div className={styles.permTool}>{scope.title}</div>
                    </div>
                  </div>
                  {args ? (
                    <pre className={styles.toolPre}>
                      {JSON.stringify(args, null, 2)}
                    </pre>
                  ) : null}
                  <div className={styles.permActions}>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busy}
                      leftIcon={<Check size={12} />}
                      onClick={() => void respondPermission(perm, 'allow')}
                    >
                      {busy ? 'Mengirim...' : 'Allow'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      leftIcon={<Zap size={12} />}
                      onClick={() =>
                        void respondPermission(perm, 'allow_session')
                      }
                    >
                      Allow Sesi Ini
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      leftIcon={<X size={12} />}
                      onClick={() => void respondPermission(perm, 'deny')}
                    >
                      Deny
                    </Button>
                  </div>
                </div>
              );
            })}

            <div ref={endRef} />
          </div>

          {showJumpBtn ? (
            <button
              type="button"
              className={styles.jumpBottomBtn}
              title="Lompat ke pesan terbaru"
              aria-label="Lompat ke pesan terbaru"
              onClick={scrollToBottom}
            >
              <ArrowDown size={14} />
            </button>
          ) : null}

          <form className={styles.composer} onSubmit={handleSubmit}>
            {attachments.length > 0 ? (
              <div className={styles.attachStrip}>
                {attachments.map((att) => (
                  <span key={att.id} className={styles.attachChip}>
                    <Paperclip size={11} />
                    <span className={styles.attachName}>{att.name}</span>
                    <button
                      type="button"
                      className={styles.attachRmBtn}
                      aria-label={`Hapus ${att.name}`}
                      onClick={() => removeComposerAttachment(att.id)}
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <div
              className={styles.composerInputWrap}
              data-replicated-value={input}
            >
              <textarea
                className={styles.composerInput}
                rows={1}
                placeholder="Tanya Antigravity tentang proyek ini..."
                aria-label="Ketik pesan untuk Antigravity"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
              />
            </div>

            <div className={styles.composerBar}>
              <div className={styles.composerTools}>
                <button
                  type="button"
                  className={styles.composerChipBtn}
                  disabled={isStreaming}
                  title="Lampirkan file atau gambar"
                  onClick={() => void handlePickAttachments()}
                >
                  <Paperclip size={12} />
                  <span>File</span>
                </button>
                {activeEditorFile ? (
                  <button
                    type="button"
                    className={styles.composerChipBtn}
                    disabled={isStreaming}
                    title={`Lampirkan file aktif: ${activeEditorFile.fileName}`}
                    onClick={handleAttachActiveFile}
                  >
                    <FileCode2 size={12} />
                    <span className={styles.activeFileChipText}>
                      +{activeEditorFile.fileName}
                    </span>
                  </button>
                ) : null}
              </div>

              {isStreaming ? (
                <button
                  type="button"
                  className={styles.stopBtn}
                  aria-label="Hentikan respons Antigravity"
                  onClick={() => void stopRun()}
                >
                  <Square size={11} />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  className={styles.sendBtn}
                  disabled={!input.trim() && attachments.length === 0}
                  aria-label="Kirim pesan"
                >
                  <Send size={12} />
                  <span>Kirim</span>
                </button>
              )}
            </div>
          </form>
        </>
      )}

      {toastMessage ? (
        <div className={styles.toast} role="status">
          {toastMessage}
        </div>
      ) : null}

      <AccountModal />

      <Modal
        open={isResetConfirmOpen}
        title="Reset Chat Proyek?"
        onClose={() => setResetConfirmOpen(false)}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setResetConfirmOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void confirmResetChat()}
            >
              Reset Chat
            </Button>
          </>
        }
      >
        <p className={styles.resetMessage}>
          Hapus seluruh riwayat chat Antigravity yang tertanam pada proyek{' '}
          <strong>{projectLabel}</strong>?
        </p>
      </Modal>
    </div>
  );
}
