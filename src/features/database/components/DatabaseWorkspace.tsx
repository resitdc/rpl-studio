import { Database, PanelLeft, X } from 'lucide-react';
import { cn } from '@/utils/cn';
import { useDatabaseStore } from '../store/database-store';
import { DatabaseDialogs } from './DatabaseDialogs';
import { DatabaseSidebar } from './DatabaseSidebar';
import { DatabaseActiveTabView } from './DatabaseTabs';
import styles from './DatabaseWorkspace.module.scss';

export function DatabaseWorkspace() {
  const isSidebarOpen = useDatabaseStore((s) => s.isSidebarOpen);
  const tabs = useDatabaseStore((s) => s.tabs);
  const activeTabId = useDatabaseStore((s) => s.activeTabId);
  const errorMessage = useDatabaseStore((s) => s.errorMessage);
  const toastMessage = useDatabaseStore((s) => s.toastMessage);

  const toggleSidebar = useDatabaseStore((s) => s.toggleSidebar);
  const setSidebarOpen = useDatabaseStore((s) => s.setSidebarOpen);
  const setActiveTab = useDatabaseStore((s) => s.setActiveTab);
  const closeTab = useDatabaseStore((s) => s.closeTab);
  const clearError = useDatabaseStore((s) => s.clearError);

  const activeTab = activeTabId
    ? tabs.find((t) => t.id === activeTabId) ?? null
    : null;

  return (
    <div className={styles.workspace}>
      {isSidebarOpen ? (
        <>
          <div
            className={styles.mobileScrim}
            role="presentation"
            onClick={() => setSidebarOpen(false)}
          />
          <DatabaseSidebar />
        </>
      ) : null}

      <div className={styles.main}>
        <div className={styles.tabBar} role="tablist" aria-label="Tab Database">
          <button
            type="button"
            className={styles.sidebarToggleBtn}
            title="Toggle Database Sidebar"
            aria-label="Toggle Database Sidebar"
            onClick={toggleSidebar}
          >
            <PanelLeft size={15} />
          </button>

          {tabs.map((tab) => {
            const isActive = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                tabIndex={0}
                className={cn(styles.tabItem, isActive && styles.tabItemActive)}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveTab(tab.id);
                  }
                }}
              >
                <span className={styles.tabTitle}>{tab.title}</span>
                <button
                  type="button"
                  className={styles.tabCloseBtn}
                  aria-label={`Tutup tab ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>

        {errorMessage ? (
          <div className={styles.errorBanner} role="alert">
            <span>{errorMessage}</span>
            <button
              type="button"
              className={styles.dismissBtn}
              aria-label="Tutup error"
              onClick={clearError}
            >
              ×
            </button>
          </div>
        ) : null}

        <div className={styles.tabBody}>
          {activeTab ? (
            <DatabaseActiveTabView tab={activeTab} />
          ) : (
            <div className={styles.emptyWorkspace}>
              <Database size={40} />
              <span>
                Pilih koneksi atau tabel di sidebar untuk melihat data, struktur,
                atau jalankan SQL Editor.
              </span>
            </div>
          )}
        </div>
      </div>

      {toastMessage ? (
        <div className={styles.toast} role="status">
          {toastMessage}
        </div>
      ) : null}

      <DatabaseDialogs />
    </div>
  );
}
