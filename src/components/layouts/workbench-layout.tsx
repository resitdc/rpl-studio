import { PanelBottom, PanelLeft } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { STUDIO_CONFIG } from '@/config/studio';
import { useFeatureRegistry } from '@/core/registry';
import { useLayoutStore } from './layout-store';
import styles from './WorkbenchLayout.module.scss';

export function WorkbenchLayout() {
  const sidebarViews = useFeatureRegistry((s) => s.sidebarViews);
  const mainViews = useFeatureRegistry((s) => s.mainViews);
  const bottomPanels = useFeatureRegistry((s) => s.bottomPanels);
  const statusBarItems = useFeatureRegistry((s) => s.statusBarItems);

  const activeSidebarId = useLayoutStore((s) => s.activeSidebarId);
  const activeMainViewId = useLayoutStore((s) => s.activeMainViewId);
  const activePanelId = useLayoutStore((s) => s.activePanelId);
  const isSidebarOpen = useLayoutStore((s) => s.isSidebarOpen);
  const isPanelOpen = useLayoutStore((s) => s.isPanelOpen);
  const setActiveSidebar = useLayoutStore((s) => s.setActiveSidebar);
  const setActivePanel = useLayoutStore((s) => s.setActivePanel);
  const toggleSidebar = useLayoutStore((s) => s.toggleSidebar);
  const togglePanel = useLayoutStore((s) => s.togglePanel);

  const currentSidebar =
    sidebarViews.find((v) => v.id === activeSidebarId) ?? sidebarViews[0];
  const currentMain =
    mainViews.find((v) => v.id === activeMainViewId) ?? mainViews[0];
  const currentPanel =
    bottomPanels.find((p) => p.id === activePanelId) ?? bottomPanels[0];

  const leftStatusItems = statusBarItems.filter((i) => i.alignment === 'left');
  const rightStatusItems = statusBarItems.filter((i) => i.alignment === 'right');

  const SidebarComponent = currentSidebar?.component;
  const MainComponent = currentMain?.component;
  const PanelComponent = currentPanel?.component;

  return (
    <div className={styles.shell}>
      <div className={styles.body}>
        <aside className={styles.activityBar} aria-label="Activity Bar">
          <div className={styles.activityTop}>
            {sidebarViews.map((view) => (
              <IconButton
                key={view.id}
                icon={view.icon}
                label={view.title}
                active={isSidebarOpen && currentSidebar?.id === view.id}
                onClick={() => setActiveSidebar(view.id)}
              />
            ))}
          </div>
          <div className={styles.activityBottom}>
            {sidebarViews.length > 0 ? (
              <IconButton
                icon={<PanelLeft size={18} />}
                label="Toggle Sidebar"
                active={isSidebarOpen}
                onClick={toggleSidebar}
              />
            ) : null}
            {bottomPanels.length > 0 ? (
              <IconButton
                icon={<PanelBottom size={18} />}
                label="Toggle Panel"
                active={isPanelOpen}
                onClick={togglePanel}
              />
            ) : null}
          </div>
        </aside>

        {isSidebarOpen && SidebarComponent ? (
          <aside className={styles.sidebar} aria-label={currentSidebar.title}>
            <div className={styles.sidebarHeader}>{currentSidebar.title}</div>
            <div className={styles.sidebarContent}>
              <SidebarComponent />
            </div>
          </aside>
        ) : null}

        <div className={styles.workspaceColumn}>
          <main className={styles.mainArea}>
            {MainComponent ? (
              <MainComponent />
            ) : (
              <div className={styles.emptyState}>
                Belum ada modul utama yang terdaftar.
              </div>
            )}
          </main>

          {isPanelOpen && PanelComponent ? (
            <section className={styles.bottomPanel} aria-label={currentPanel.title}>
              <div className={styles.panelTabs}>
                {bottomPanels.map((panel) => (
                  <button
                    key={panel.id}
                    type="button"
                    className={
                      panel.id === currentPanel.id
                        ? styles.panelTabActive
                        : styles.panelTab
                    }
                    onClick={() => setActivePanel(panel.id)}
                  >
                    {panel.title}
                  </button>
                ))}
              </div>
              <div className={styles.panelContent}>
                <PanelComponent />
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <footer className={styles.statusBar}>
        <div className={styles.statusGroup}>
          <span className={styles.statusBrand}>{STUDIO_CONFIG.appName}</span>
          {leftStatusItems.map((item) => {
            const Comp = item.component;
            return <Comp key={item.id} />;
          })}
        </div>
        <div className={styles.statusGroup}>
          {rightStatusItems.map((item) => {
            const Comp = item.component;
            return <Comp key={item.id} />;
          })}
        </div>
      </footer>
    </div>
  );
}
