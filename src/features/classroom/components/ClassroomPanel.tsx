import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Copy,
  Download,
  Eye,
  FolderArchive,
  Globe,
  LogOut,
  MessageSquare,
  MessagesSquare,
  MousePointer2,
  Paperclip,
  RefreshCw,
  ScreenShare,
  Send,
  SlidersHorizontal,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { ToggleSwitch } from '@/components/ui';
import { cn } from '@/utils/cn';
import {
  getClassroomAvatarUrl,
  useClassroomStore,
} from '../store/classroom-store';
import styles from './ClassroomPanel.module.scss';

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file lampiran'));
    reader.readAsDataURL(file);
  });
}

export function ClassroomPanel() {
  const status = useClassroomStore((s) => s.status);
  const lobbyMode = useClassroomStore((s) => s.lobbyMode);
  const activeTab = useClassroomStore((s) => s.activeTab);
  const isHost = useClassroomStore((s) => s.isHost);
  const roomCode = useClassroomStore((s) => s.roomCode);
  const isOnlineRoom = useClassroomStore((s) => s.isOnlineRoom);
  const onlineCode = useClassroomStore((s) => s.onlineCode);
  const isOnlineTunnelBusy = useClassroomStore((s) => s.isOnlineTunnelBusy);
  const onlineTunnelStatus = useClassroomStore((s) => s.onlineTunnelStatus);
  const joinCodeInput = useClassroomStore((s) => s.joinCodeInput);
  const customRoomInput = useClassroomStore((s) => s.customRoomInput);
  const students = useClassroomStore((s) => s.students);
  const messages = useClassroomStore((s) => s.messages);
  const unreadChatCount = useClassroomStore((s) => s.unreadChatCount);
  const isLiveCodeSharingEnabled = useClassroomStore(
    (s) => s.isLiveCodeSharingEnabled,
  );
  const isCollaborativeMode = useClassroomStore((s) => s.isCollaborativeMode);
  const reconnectingAttempt = useClassroomStore((s) => s.reconnectingAttempt);
  const pendingProjectBundle = useClassroomStore((s) => s.pendingProjectBundle);
  const isSyncingProject = useClassroomStore((s) => s.isSyncingProject);
  const watchingStudentUuid = useClassroomStore((s) => s.watchingStudentUuid);
  const chatInput = useClassroomStore((s) => s.chatInput);
  const pendingAttachment = useClassroomStore((s) => s.pendingAttachment);
  const errorMessage = useClassroomStore((s) => s.errorMessage);
  const toastMessage = useClassroomStore((s) => s.toastMessage);

  const setLobbyMode = useClassroomStore((s) => s.setLobbyMode);
  const setActiveTab = useClassroomStore((s) => s.setActiveTab);
  const setJoinCodeInput = useClassroomStore((s) => s.setJoinCodeInput);
  const setCustomRoomInput = useClassroomStore((s) => s.setCustomRoomInput);
  const setChatInput = useClassroomStore((s) => s.setChatInput);
  const setPendingAttachment = useClassroomStore((s) => s.setPendingAttachment);
  const clearError = useClassroomStore((s) => s.clearError);
  const hostRoom = useClassroomStore((s) => s.hostRoom);
  const joinRoom = useClassroomStore((s) => s.joinRoom);
  const enableOnlineTunnel = useClassroomStore((s) => s.enableOnlineTunnel);
  const disableOnlineTunnel = useClassroomStore((s) => s.disableOnlineTunnel);
  const disconnect = useClassroomStore((s) => s.disconnect);
  const sendChat = useClassroomStore((s) => s.sendChat);
  const downloadAttachment = useClassroomStore((s) => s.downloadAttachment);
  const toggleLiveCodeSharing = useClassroomStore(
    (s) => s.toggleLiveCodeSharing,
  );
  const toggleCollaborativeMode = useClassroomStore(
    (s) => s.toggleCollaborativeMode,
  );
  const broadcastStarterProject = useClassroomStore(
    (s) => s.broadcastStarterProject,
  );
  const applyStarterProject = useClassroomStore((s) => s.applyStarterProject);
  const dismissStarterProject = useClassroomStore(
    (s) => s.dismissStarterProject,
  );
  const watchStudent = useClassroomStore((s) => s.watchStudent);
  const copyRoomCode = useClassroomStore((s) => s.copyRoomCode);
  const copyOnlineCode = useClassroomStore((s) => s.copyOnlineCode);

  const isMobilePlatform =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [isControlsOpen, setIsControlsOpen] = useState(false);

  const isHostControlsExpanded =
    status === 'connected' && isHost && isControlsOpen;

  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView?.({ behavior: 'smooth' });
    }
  }, [activeTab, messages.length]);

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault();
    void joinRoom();
  };

  const handleHostSubmit = (e: FormEvent) => {
    e.preventDefault();
    void hostRoom();
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() && !pendingAttachment) return;
    void sendChat();
  };

  const handleChatKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
        return;
      }
      if (!chatInput.trim() && !pendingAttachment) return;
      void sendChat();
    }
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      useClassroomStore.setState({
        errorMessage: 'Ukuran lampiran melebihi batas maksimal 20 MB.',
      });
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setPendingAttachment({
        fileName: file.name,
        fileBase64: base64,
        sizeBytes: file.size,
      });
    } catch {
      useClassroomStore.setState({
        errorMessage: 'Gagal membaca file lampiran.',
      });
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div className={styles.headerTitleGroup}>
          <MessagesSquare size={16} className={styles.headerIcon} />
          <span className={styles.headerTitle}>Room</span>
        </div>
        {status === 'connected' ? (
          <div className={styles.headerActions}>
            {isHost ? (
              <button
                type="button"
                className={cn(
                  styles.iconBtn,
                  isHostControlsExpanded && styles.iconBtnActive,
                )}
                title="Kontrol Room"
                aria-label="Kontrol Room"
                aria-expanded={isHostControlsExpanded}
                onClick={() => setIsControlsOpen((prev) => !prev)}
              >
                <SlidersHorizontal size={14} />
                {onlineCode ? <span className={styles.onlineDot} /> : null}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.iconBtn}
              title="Keluar Room"
              aria-label="Keluar Room"
              onClick={() => {
                setIsControlsOpen(false);
                void disconnect();
              }}
            >
              <LogOut size={15} />
            </button>
          </div>
        ) : null}
      </div>

      {status !== 'connected' ? (
        <div className={styles.lobby}>
          <Wifi size={48} className={styles.lobbyWifiIcon} aria-hidden="true" />
          <h3 className={styles.lobbyTitle}>Kolaborasi &amp; Live Share</h3>
          <p className={styles.lobbySubtitle}>
            Satu WiFi tanpa internet, atau online lewat Cloudflare (kode CF-...).
          </p>

          {lobbyMode === 'join' ? (
            <form className={styles.lobbyForm} onSubmit={handleJoinSubmit}>
              <input
                id="classroom-join-code"
                type="text"
                aria-label="Kode Room"
                className={styles.input}
                placeholder="Masukkan Kode Room (LAN / CF-...)"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
              />
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={status === 'connecting'}
              >
                {status === 'connecting' ? 'Menghubungkan...' : 'Gabung ke Room'}
              </button>
            </form>
          ) : (
            <form className={styles.lobbyForm} onSubmit={handleHostSubmit}>
              <input
                id="classroom-host-name"
                type="text"
                aria-label="Nama Room (Opsional)"
                className={styles.input}
                placeholder="Nama Room (Opsional)"
                value={customRoomInput}
                onChange={(e) => setCustomRoomInput(e.target.value)}
              />
              <button
                type="submit"
                className={cn(styles.primaryBtn, styles.hostBtn)}
                disabled={status === 'connecting'}
              >
                {status === 'connecting' ? 'Membuat Room...' : 'Buat Room Baru'}
              </button>
            </form>
          )}

          {errorMessage ? (
            <div className={styles.errorBox} role="alert">
              <span>{errorMessage}</span>
              <button
                type="button"
                className={styles.errorDismiss}
                aria-label="Tutup error"
                onClick={clearError}
              >
                ×
              </button>
            </div>
          ) : null}

          <div className={styles.lobbyDivider} aria-hidden="true" />

          <button
            type="button"
            className={styles.modeSwitchBtn}
            onClick={() =>
              setLobbyMode(lobbyMode === 'join' ? 'host' : 'join')
            }
          >
            {lobbyMode === 'join'
              ? 'Saya seorang Guru, buat room'
              : 'Saya seorang Siswa, gabung room'}
          </button>
        </div>
      ) : (
        <>
          <div className={styles.activeHeader}>
            <div className={styles.roomCodeRow}>
              <div className={styles.roomCodeGroup}>
                {isHost ? <span className={styles.hostBadge}>HOST</span> : null}
                {!isHost && isOnlineRoom ? (
                  <span className={styles.onlineBadge}>ONLINE</span>
                ) : null}
                <span className={styles.roomHash}>#</span>
                <span className={styles.roomCodeText} title={roomCode}>
                  {roomCode}
                </span>
              </div>

              <button
                type="button"
                className={styles.iconBtn}
                title="Salin Kode Room"
                aria-label="Salin Kode Room"
                onClick={() => void copyRoomCode()}
              >
                <Copy size={15} />
              </button>
            </div>

            {isHost && onlineCode ? (
              <div className={styles.onlineCodeCompactRow}>
                <span className={styles.onlineBadge}>ONLINE</span>
                <span className={styles.onlineCodeText} title={onlineCode}>
                  {onlineCode}
                </span>
                <button
                  type="button"
                  className={styles.iconBtn}
                  title="Salin Kode Online"
                  aria-label="Salin Kode Online"
                  onClick={() => void copyOnlineCode()}
                >
                  <Copy size={14} />
                </button>
              </div>
            ) : null}

            {errorMessage ? (
              <div className={styles.activeErrorBox} role="alert">
                <span>{errorMessage}</span>
                <button
                  type="button"
                  className={styles.errorDismiss}
                  aria-label="Tutup error"
                  onClick={clearError}
                >
                  ×
                </button>
              </div>
            ) : null}

            {isHost ? (
              <>
                <div className={styles.toggleSection}>
                  <div className={styles.liveCodeSwitchRow}>
                    <div className={styles.toggleLabelGroup}>
                      <ScreenShare size={14} className={styles.toggleIcon} />
                      <span>Live Code</span>
                    </div>
                    <ToggleSwitch
                      checked={isLiveCodeSharingEnabled}
                      onChange={(val) => void toggleLiveCodeSharing(val)}
                      label="Live Code"
                    />
                  </div>
                </div>

                {isHostControlsExpanded ? (
                  <div
                    className={styles.hostControlsDrawer}
                    aria-label="Menu Kontrol Room"
                  >
                    {!isMobilePlatform ? (
                      <div className={styles.onlineTunnelSection}>
                        <div className={styles.onlineTunnelHeader}>
                          <div className={styles.toggleLabelGroup}>
                            <Globe size={13} className={styles.onlineGlobeIcon} />
                            <span className={styles.onlineTitle}>
                              Online (Cloudflare)
                            </span>
                          </div>
                          {onlineCode ? (
                            <button
                              type="button"
                              className={styles.onlineStopBtn}
                              onClick={() => void disableOnlineTunnel()}
                            >
                              Matikan
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={styles.onlineStartBtn}
                              disabled={isOnlineTunnelBusy}
                              onClick={() => void enableOnlineTunnel()}
                            >
                              {isOnlineTunnelBusy ? 'Membuka...' : 'Aktifkan'}
                            </button>
                          )}
                        </div>

                        {onlineTunnelStatus ? (
                          <div className={styles.onlineStatusText} role="status">
                            {onlineTunnelStatus}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    <div className={styles.liveCodeSwitchRow}>
                      <div className={styles.toggleLabelGroup}>
                        <MousePointer2 size={14} className={styles.toggleIcon} />
                        <span>Multi-Kursor</span>
                      </div>
                      <ToggleSwitch
                        checked={isCollaborativeMode}
                        onChange={(val) => void toggleCollaborativeMode(val)}
                        label="Multi-Kursor"
                      />
                    </div>

                    <button
                      type="button"
                      className={styles.syncProjectBtn}
                      disabled={isSyncingProject}
                      onClick={() => void broadcastStarterProject()}
                    >
                      <FolderArchive size={13} />
                      <span>
                        {isSyncingProject
                          ? 'Mengirim Proyek...'
                          : 'Kirim Starter Project'}
                      </span>
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}

            {reconnectingAttempt !== null ? (
              <div className={styles.reconnectBanner} role="status">
                <RefreshCw size={12} />
                <span>
                  Menyambungkan ulang ({reconnectingAttempt}/3)...
                </span>
              </div>
            ) : null}
          </div>

          {pendingProjectBundle ? (
            <div className={styles.bundleBanner} role="region" aria-label="Starter Project">
              <div className={styles.bundleText}>
                <strong>Starter Project</strong> dari {pendingProjectBundle.senderName} ({pendingProjectBundle.fileName})
              </div>
              <div className={styles.bundleActions}>
                <button
                  type="button"
                  className={styles.bundleApplyBtn}
                  disabled={isSyncingProject}
                  onClick={() => void applyStarterProject()}
                >
                  {isSyncingProject ? 'Menerapkan...' : 'Terapkan'}
                </button>
                <button
                  type="button"
                  className={styles.bundleDismissBtn}
                  onClick={dismissStarterProject}
                >
                  Nanti
                </button>
              </div>
            </div>
          ) : null}

          {errorMessage ? (
            <div className={styles.errorBox} role="alert">
              <span>{errorMessage}</span>
              <button
                type="button"
                className={styles.errorDismiss}
                aria-label="Tutup error"
                onClick={clearError}
              >
                ×
              </button>
            </div>
          ) : null}

          <div className={styles.roomTabs} role="tablist" aria-label="Tab Room">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'students'}
              className={cn(
                styles.roomTabBtn,
                activeTab === 'students' && styles.roomTabActive,
              )}
              onClick={() => setActiveTab('students')}
            >
              <Users size={13} />
              <span>Siswa ({students.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              className={cn(
                styles.roomTabBtn,
                activeTab === 'chat' && styles.roomTabActive,
              )}
              onClick={() => setActiveTab('chat')}
            >
              <MessageSquare size={13} />
              <span>Chat ({messages.length})</span>
              {unreadChatCount > 0 ? (
                <span className={styles.unreadBadge}>{unreadChatCount}</span>
              ) : null}
            </button>
          </div>

          {activeTab === 'students' ? (
            <div className={styles.studentsList}>
              {students.length === 0 ? (
                <div className={styles.emptyHint}>
                  {isHost
                    ? 'Belum ada siswa bergabung. Bagikan kode room di atas.'
                    : 'Menunggu daftar peserta...'}
                </div>
              ) : (
                students.map((stu) => {
                  const isWatching = watchingStudentUuid === stu.uuid;
                  return (
                    <button
                      key={stu.uuid}
                      type="button"
                      disabled={!isHost}
                      className={cn(
                        styles.studentRow,
                        isHost && styles.studentRowClickable,
                        isWatching && styles.studentRowWatching,
                      )}
                      title={
                        isHost
                          ? isWatching
                            ? 'Klik untuk berhenti menonton kode siswa'
                            : 'Klik untuk pantau kode siswa secara live'
                          : stu.name
                      }
                      onClick={() => {
                        if (isHost) void watchStudent(stu);
                      }}
                    >
                      <div className={styles.avatarWrap}>
                        <img
                          src={getClassroomAvatarUrl(stu.avatar || stu.name)}
                          alt={stu.name}
                          className={styles.avatarImg}
                        />
                        <span className={styles.onlineDot} />
                      </div>
                      <div className={styles.studentMeta}>
                        <span className={styles.studentName}>{stu.name}</span>
                        <span className={styles.studentSub}>
                          {isWatching ? 'Sedang dipantau...' : 'Online'}
                        </span>
                      </div>
                      {isHost ? (
                        <Eye size={14} className={styles.watchIcon} />
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          ) : (
            <div className={styles.chatContainer}>
              <div className={styles.messagesList}>
                {messages.length === 0 ? (
                  <div className={styles.emptyHint}>
                    Belum ada pesan. Mulai diskusi kelas di sini.
                  </div>
                ) : (
                  messages.map((msg, idx) => (
                    <div
                      key={`${msg.uuid}-${msg.timestamp ?? idx}-${idx}`}
                      className={cn(
                        styles.messageWrap,
                        msg.isMine ? styles.messageMine : styles.messageOther,
                      )}
                    >
                      {!msg.isMine ? (
                        <span className={styles.messageSender}>{msg.name}</span>
                      ) : null}
                      <div
                        className={cn(
                          styles.bubble,
                          msg.isMine ? styles.bubbleMine : styles.bubbleOther,
                        )}
                      >
                        {msg.text ? <div>{msg.text}</div> : null}
                        {msg.fileName && msg.fileBase64 ? (
                          <button
                            type="button"
                            className={styles.attachmentChip}
                            onClick={() =>
                              void downloadAttachment(
                                msg.fileName!,
                                msg.fileBase64!,
                              )
                            }
                          >
                            <Download size={12} />
                            <span>{msg.fileName}</span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              {pendingAttachment ? (
                <div className={styles.pendingAttachmentBar}>
                  <span className={styles.pendingName}>
                    Lampiran: {pendingAttachment.fileName}
                  </span>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    aria-label="Hapus lampiran"
                    onClick={() => setPendingAttachment(null)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : null}

              <form className={styles.chatInputBar} onSubmit={handleChatSubmit}>
                <input
                  ref={fileInputRef}
                  type="file"
                  className={styles.hiddenFileInput}
                  onChange={(e) => void handleAttachFile(e)}
                />
                <button
                  type="button"
                  className={cn(styles.iconBtn, styles.chatAttachBtn)}
                  title="Lampirkan File (maks 20 MB)"
                  aria-label="Lampirkan File"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip size={15} />
                </button>
                <div
                  className={styles.chatTextareaWrap}
                  data-replicated-value={chatInput}
                >
                  <textarea
                    rows={1}
                    className={styles.chatTextarea}
                    placeholder="Ketik pesan..."
                    aria-label="Pesan Chat"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={handleChatKeyDown}
                  />
                </div>
                <button
                  type="submit"
                  className={styles.sendCircleBtn}
                  title="Kirim Pesan"
                  aria-label="Kirim Pesan"
                  disabled={!chatInput.trim() && !pendingAttachment}
                >
                  <Send size={14} />
                </button>
              </form>
            </div>
          )}
        </>
      )}

      {toastMessage ? (
        <div className={styles.toast} role="status">
          {toastMessage}
        </div>
      ) : null}
    </div>
  );
}
