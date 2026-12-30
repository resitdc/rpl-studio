import {
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code2,
} from 'lucide-react';
import {
  ActivityApiIcon,
  ActivityBrowserIcon,
  ActivityDatabaseIcon,
  ActivityFileIcon,
  ActivityRoomIcon,
  ActivitySearchIcon,
  ActivitySettingsIcon,
  AntigravityIcon,
  Button,
  Modal,
} from '@/components/ui';
import { commandRegistry } from '@/core/commands';
import { useFeatureRegistry } from '@/core/registry';
import { cn } from '@/utils/cn';
import { useLayoutStore } from './layout-store';
import styles from './WorkbenchLayout.module.scss';

interface ActivityItem {
  id: string;
  title: string;
  icon: ReactNode;
  kind: 'sidebar' | 'workspace';
  registered: boolean;
}

export function WorkbenchLayout() {
  const welcomeScreen = useFeatureRegistry((s) => s.welcomeScreen);
  const sidebarViews = useFeatureRegistry((s) => s.sidebarViews);
  const rightPanels = useFeatureRegistry((s) => s.rightPanels);
  const workspaces = useFeatureRegistry((s) => s.workspaces);
  const mainViews = useFeatureRegistry((s) => s.mainViews);
  const mainSplitViews = useFeatureRegistry((s) => s.mainSplitViews);
  const titleBarActions = useFeatureRegistry((s) => s.titleBarActions);
  const bottomPanels = useFeatureRegistry((s) => s.bottomPanels);
  const bottomAccessories = useFeatureRegistry((s) => s.bottomAccessories);
  const statusBarItems = useFeatureRegistry((s) => s.statusBarItems);
  const overlays = useFeatureRegistry((s) => s.overlays);

  const activeScreen = useLayoutStore((s) => s.activeScreen);
  const projectName = useLayoutStore((s) => s.projectName);
  const activeSidebarId = useLayoutStore((s) => s.activeSidebarId);
  const activeRightPanelId = useLayoutStore((s) => s.activeRightPanelId);
  const activeWorkspaceId = useLayoutStore((s) => s.activeWorkspaceId);
  const hasOpenedBrowser = useLayoutStore((s) => s.hasOpenedBrowser);
  const activeMainViewId = useLayoutStore((s) => s.activeMainViewId);
  const activePanelId = useLayoutStore((s) => s.activePanelId);
  const isSidebarOpen = useLayoutStore((s) => s.isSidebarOpen);
  const isRightPanelOpen = useLayoutStore((s) => s.isRightPanelOpen);
  const rightPanelWidth = useLayoutStore((s) => s.rightPanelWidth);
  const terminalHeight = useLayoutStore((s) => s.terminalHeight);
  const isPanelOpen = useLayoutStore((s) => s.isPanelOpen);
  const isExitConfirmOpen = useLayoutStore((s) => s.isExitConfirmOpen);
  const dirtyTabCount = useLayoutStore((s) => s.dirtyTabCount);

  const setActiveSidebar = useLayoutStore((s) => s.setActiveSidebar);
  const toggleRightPanel = useLayoutStore((s) => s.toggleRightPanel);
  const setRightPanelOpen = useLayoutStore((s) => s.setRightPanelOpen);
  const setRightPanelWidth = useLayoutStore((s) => s.setRightPanelWidth);
  const setTerminalHeight = useLayoutStore((s) => s.setTerminalHeight);
  const setActiveWorkspace = useLayoutStore((s) => s.setActiveWorkspace);
  const setActivePanel = useLayoutStore((s) => s.setActivePanel);
  const closeSidebar = useLayoutStore((s) => s.closeSidebar);
  const togglePanel = useLayoutStore((s) => s.togglePanel);
  const setExitConfirmOpen = useLayoutStore((s) => s.setExitConfirmOpen);
  const exitToWelcome = useLayoutStore((s) => s.exitToWelcome);
  const saveAndExitToWelcome = useLayoutStore((s) => s.saveAndExitToWelcome);

  const rightPanelRef = useRef<HTMLElement | null>(null);
  const [isResizingTerminal, setIsResizingTerminal] = useState(false);

  useLayoutEffect(() => {
    if (rightPanelRef.current) {
      rightPanelRef.current.style.setProperty(
        '--right-panel-width',
        `${rightPanelWidth}px`,
      );
    }
  }, [rightPanelWidth, isRightPanelOpen]);

  useLayoutEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty(
        '--terminal-height',
        `${terminalHeight}px`,
      );
    }
  }, [terminalHeight, isPanelOpen]);

  // Ctrl/Cmd+J toggles terminal dock; Ctrl/Cmd+L toggles Antigravity right panel
  useEffect(() => {
    if (activeScreen !== 'project') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const targetEl = event.target instanceof HTMLElement ? event.target : null;
      const inTerminal = Boolean(targetEl?.closest('.xterm'));
      const inMonaco = Boolean(targetEl?.closest('.monaco-editor'));

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        togglePanel();
      } else if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'l' &&
        rightPanels.length > 0
      ) {
        // Never hijack Ctrl+L (clear screen) inside Terminal or native Monaco Expand Line on Ctrl+L
        if (inTerminal && event.ctrlKey) return;
        if (inMonaco && event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        toggleRightPanel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeScreen, togglePanel, toggleRightPanel, rightPanels.length]);

  const handleRightResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = rightPanelWidth;

    const onMove = (ev: PointerEvent) => {
      const delta = startX - ev.clientX;
      setRightPanelWidth(startW + delta);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleTerminalResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (typeof e.button === 'number' && e.button !== 0) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = terminalHeight;
    setIsResizingTerminal(true);

    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      setTerminalHeight(startH + delta);
    };
    const onUp = () => {
      setIsResizingTerminal(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  if (activeScreen === 'welcome' && welcomeScreen) {
    return (
      <>
        {createElement(welcomeScreen)}
        {overlays.map((overlay) => createElement(overlay.component, { key: overlay.id }))}
      </>
    );
  }

  // Exact 6+1 Activity Bar order matching Flutter RPL Studio (docs/FLUTTER_PARITY_SPEC.md)
  const sidebarMap = new Map(sidebarViews.map((v) => [v.id, v]));
  const workspaceMap = new Map(workspaces.map((w) => [w.id, w]));

  const defaultSlots: ActivityItem[] = [
    {
      id: 'explorer.tree',
      title: 'Explorer',
      icon: sidebarMap.get('explorer.tree')?.icon ?? <ActivityFileIcon size={20} />,
      kind: 'sidebar',
      registered: sidebarMap.has('explorer.tree'),
    },
    {
      id: 'search.panel',
      title: 'Search',
      icon: sidebarMap.get('search.panel')?.icon ?? <ActivitySearchIcon size={20} />,
      kind: 'sidebar',
      registered: sidebarMap.has('search.panel'),
    },
    {
      id: 'browser.workspace',
      title: 'Browser',
      icon: workspaceMap.get('browser.workspace')?.icon ?? <ActivityBrowserIcon size={20} />,
      kind: 'workspace',
      registered: workspaceMap.has('browser.workspace'),
    },
    {
      id: 'http.workspace',
      title: 'HTTP Client',
      icon: workspaceMap.get('http.workspace')?.icon ?? <ActivityApiIcon size={20} />,
      kind: 'workspace',
      registered: workspaceMap.has('http.workspace'),
    },
    {
      id: 'database.workspace',
      title: 'Database',
      icon: workspaceMap.get('database.workspace')?.icon ?? <ActivityDatabaseIcon size={20} />,
      kind: 'workspace',
      registered: workspaceMap.has('database.workspace'),
    },
    {
      id: 'classroom.panel',
      title: 'Room',
      icon: sidebarMap.get('classroom.panel')?.icon ?? <ActivityRoomIcon size={20} />,
      kind: 'sidebar',
      registered: sidebarMap.has('classroom.panel'),
    },
  ];

  const currentSidebar = activeSidebarId ? sidebarMap.get(activeSidebarId) : undefined;
  const currentRightPanel =
    rightPanels.find((p) => p.id === activeRightPanelId) ?? rightPanels[0];
  const currentWorkspace = activeWorkspaceId ? workspaceMap.get(activeWorkspaceId) : undefined;
  const browserWorkspace = workspaceMap.get('browser.workspace');
  const shouldKeepBrowserMounted =
    Boolean(browserWorkspace) &&
    (hasOpenedBrowser || activeWorkspaceId === 'browser.workspace');
  const isBrowserActive = activeWorkspaceId === 'browser.workspace';
  const currentMain = mainViews.find((v) => v.id === activeMainViewId) ?? mainViews[0];
  const currentPanel = bottomPanels.find((p) => p.id === activePanelId) ?? bottomPanels[0];

  const leftStatusItems = statusBarItems.filter((i) => i.alignment === 'left');
  const rightStatusItems = statusBarItems.filter((i) => i.alignment === 'right');

  const SidebarComponent = currentSidebar?.component;
  const RightPanelComponent = currentRightPanel?.component;
  const BrowserWorkspaceComponent = browserWorkspace?.component;
  const WorkspaceComponent = currentWorkspace?.component;
  const MainComponent = currentMain?.component;
  const PanelComponent = currentPanel?.component;
  const PanelHeaderActions = currentPanel?.headerActions;

  return (
    <div
      className={cn(styles.shell, isResizingTerminal && styles.resizingTerminal)}
    >
      <header className={styles.titleBar}>
        <button
          type="button"
          className={styles.backBtn}
          title="Kembali ke Welcome"
          aria-label="Kembali ke Welcome"
          onClick={() => setExitConfirmOpen(true)}
        >
          <ArrowLeft size={14} />
        </button>

        <div className={styles.projectTitle}>{projectName ?? 'RPL Studio'}</div>

        <div className={styles.titleActions}>
          {activeWorkspaceId === null
            ? titleBarActions.map((action) => {
                const ActionComp = action.component;
                return <ActionComp key={action.id} />;
              })
            : null}
          {currentRightPanel ? (
            <button
              type="button"
              className={cn(
                styles.rightPanelToggleBtn,
                isRightPanelOpen && styles.rightPanelToggleBtnActive,
              )}
              title={`${currentRightPanel.title} (Ctrl/Cmd+L)`}
              aria-label={`Toggle ${currentRightPanel.title}`}
              aria-pressed={isRightPanelOpen}
              onClick={() => toggleRightPanel(currentRightPanel.id)}
            >
              {currentRightPanel.icon ?? <AntigravityIcon size={14} />}
              <span className={styles.rightPanelToggleLabel}>
                {currentRightPanel.title}
              </span>
            </button>
          ) : null}
        </div>
      </header>

      <div className={styles.body}>
        <aside className={styles.activityBar} aria-label="Activity Bar">
          <div className={styles.activityTop}>
            {defaultSlots.map((item) => {
              const isActive =
                item.kind === 'workspace'
                  ? activeWorkspaceId === item.id
                  : activeWorkspaceId === null && isSidebarOpen && activeSidebarId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  aria-label={item.title}
                  className={cn(styles.activityBtn, isActive && styles.activityBtnActive)}
                  onClick={() =>
                    item.kind === 'workspace'
                      ? setActiveWorkspace(item.id)
                      : setActiveSidebar(item.id)
                  }
                >
                  {item.icon}
                </button>
              );
            })}
          </div>

          <div className={styles.activityBottom}>
            <button
              type="button"
              title="Settings"
              aria-label="Settings"
              className={styles.activityBtn}
              onClick={() => void commandRegistry.execute('settings.open')}
            >
              <ActivitySettingsIcon size={20} />
            </button>
          </div>
        </aside>

        {shouldKeepBrowserMounted && BrowserWorkspaceComponent ? (
          <main
            className={cn(
              styles.fullWorkspace,
              !isBrowserActive && styles.hiddenWorkspace,
            )}
            aria-hidden={!isBrowserActive}
          >
            <BrowserWorkspaceComponent />
          </main>
        ) : null}

        {activeWorkspaceId !== null && !isBrowserActive ? (
          <main className={styles.fullWorkspace}>
            {WorkspaceComponent ? (
              <WorkspaceComponent />
            ) : (
              <div className={styles.emptyState}>
                <Code2 size={44} className={styles.emptyIcon} />
                <span>Modul ini segera hadir</span>
              </div>
            )}
          </main>
        ) : activeWorkspaceId === null ? (
          <div className={styles.editorShell}>
            {isSidebarOpen ? (
              <>
                <div
                  className={styles.mobileScrim}
                  role="presentation"
                  onClick={closeSidebar}
                />
                <aside className={styles.sidebar} aria-label={currentSidebar?.title ?? 'Sidebar'}>
                  {SidebarComponent ? (
                    <SidebarComponent />
                  ) : (
                    <div className={styles.sidebarPlaceholder}>Segera hadir</div>
                  )}
                </aside>
              </>
            ) : null}

            <div className={styles.workspaceColumn}>
              <main className={styles.mainArea}>
                <div className={styles.primaryMainPane}>
                  {MainComponent ? (
                    <MainComponent />
                  ) : (
                    <div className={styles.emptyState}>
                      <Code2 size={48} className={styles.emptyIcon} />
                      <span>Tidak ada file yang dibuka</span>
                    </div>
                  )}
                </div>
                {mainSplitViews.map((splitView) =>
                  createElement(splitView.component, { key: splitView.id }),
                )}
              </main>

              {isPanelOpen ? (
                <div
                  className={cn(
                    styles.terminalResizeHandle,
                    isResizingTerminal && styles.terminalResizeHandleActive,
                  )}
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Ubah tinggi panel terminal"
                  title="Seret untuk mengubah tinggi terminal (klik dua kali untuk reset)"
                  onPointerDown={handleTerminalResizeStart}
                  onDoubleClick={() => setTerminalHeight(170)}
                />
              ) : null}

              <section
                className={cn(
                  styles.terminalDock,
                  isPanelOpen && styles.terminalDockExpanded,
                  isResizingTerminal && styles.terminalDockResizing,
                )}
                aria-label="Terminal"
              >
                <div
                  className={styles.terminalHeader}
                  role="button"
                  tabIndex={0}
                  onClick={togglePanel}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      togglePanel();
                    }
                  }}
                >
                  <div className={styles.terminalHeaderLeft}>
                    {isPanelOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                    <span className={styles.terminalLabel}>TERMINAL</span>
                    {isPanelOpen && bottomPanels.length > 1 ? (
                      <div
                        className={styles.panelTabs}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {bottomPanels.map((panel) => (
                          <button
                            key={panel.id}
                            type="button"
                            className={cn(
                              styles.panelTab,
                              panel.id === currentPanel?.id && styles.panelTabActive,
                            )}
                            onClick={() => setActivePanel(panel.id)}
                          >
                            {panel.title}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  {isPanelOpen && PanelHeaderActions ? (
                    <div
                      className={styles.terminalHeaderRight}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {createElement(PanelHeaderActions)}
                    </div>
                  ) : null}
                </div>

                <div
                  className={cn(
                    styles.terminalBody,
                    !isPanelOpen && styles.terminalBodyHidden,
                  )}
                  aria-hidden={!isPanelOpen}
                >
                  {PanelComponent ? (
                    <PanelComponent />
                  ) : (
                    <div className={styles.terminalPlaceholder}>
                      Terminal tidak tersedia.
                    </div>
                  )}
                </div>
              </section>

              {bottomAccessories.map((acc) =>
                createElement(acc.component, { key: acc.id }),
              )}
            </div>
          </div>
        ) : null}

        {isRightPanelOpen && RightPanelComponent ? (
          <>
            <div
              className={styles.mobileScrim}
              role="presentation"
              onClick={() => setRightPanelOpen(false)}
            />
            <div
              className={styles.rightResizeHandle}
              role="separator"
              aria-orientation="vertical"
              aria-label="Ubah lebar panel kanan"
              onPointerDown={handleRightResizeStart}
            />
            <aside
              ref={rightPanelRef}
              className={styles.rightPanel}
              aria-label={currentRightPanel?.title ?? 'Antigravity'}
            >
              <RightPanelComponent />
            </aside>
          </>
        ) : null}
      </div>

      <footer className={styles.statusBar}>
        <div className={styles.statusGroup}>
          {leftStatusItems.length > 0 ? (
            leftStatusItems.map((item) => {
              const Comp = item.component;
              return <Comp key={item.id} />;
            })
          ) : (
            <>
              <span className={styles.statusItem}>
                <Code2 size={12} />
                <span>RPL</span>
              </span>
              <span className={styles.statusMuted}>UTF-8</span>
            </>
          )}
        </div>
        <div className={styles.statusGroup}>
          {rightStatusItems.length > 0 ? (
            rightStatusItems.map((item) => {
              const Comp = item.component;
              return <Comp key={item.id} />;
            })
          ) : (
            <span>Ln 1, Col 1</span>
          )}
        </div>
      </footer>

      <Modal
        open={isExitConfirmOpen}
        title="Konfirmasi Keluar"
        onClose={() => setExitConfirmOpen(false)}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setExitConfirmOpen(false)}>
              Batal
            </Button>
            {dirtyTabCount > 0 ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void saveAndExitToWelcome()}
              >
                Simpan &amp; Keluar
              </Button>
            ) : null}
            <Button variant="danger" size="sm" onClick={exitToWelcome}>
              {dirtyTabCount > 0 ? 'Keluar Tanpa Simpan' : 'Keluar'}
            </Button>
          </>
        }
      >
        <p className={styles.exitMessage}>
          {dirtyTabCount > 0 ? (
            <>
              Ada <strong>{dirtyTabCount} file</strong> dengan perubahan yang belum disimpan.
              <br />
              <br />
            </>
          ) : null}
          Apakah kamu yakin akan keluar?
          <br />
          <br />
          Jika kamu terhubung di Room, kamu akan otomatis terputus.
        </p>
      </Modal>

      {overlays.map((overlay) => createElement(overlay.component, { key: overlay.id }))}
    </div>
  );
}
