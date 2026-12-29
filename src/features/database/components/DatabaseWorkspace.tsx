import { useEffect } from 'react';
import {
  Code2,
  Columns3,
  Database,
  History,
  Info,
  Menu,
  Plus,
  Table2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { eventBus } from '@/core/events';
import { cn } from '@/utils/cn';
import { useDatabaseStore } from '../store/database-store';
import type { DbTabKind } from '../types/database.types';
import { DatabaseDialogs } from './DatabaseDialogs';
import { DatabaseSidebar } from './DatabaseSidebar';
import { DatabaseActiveTabView } from './DatabaseTabs';
import styles from './DatabaseWorkspace.module.scss';

function TabKindIcon({ kind }: { kind: DbTabKind }) {
  switch (kind) {
    case 'sql-editor':
      return <Code2 size={13} className={styles.connIcon} />;
    case 'table-structure':
      return <Columns3 size={13} className={styles.schemaIcon} />;
    case 'database-info':
      return <Info size={13} className={styles.connIcon} />;
    case 'query-history':
      return <History size={13} className={styles.dbIcon} />;
    default:
      return <Table2 size={13} className={styles.tableIcon} />;
  }
}

export function DatabaseWorkspace() {
  const isSidebarOpen = useDatabaseStore((s) => s.isSidebarOpen);
  const connections = useDatabaseStore((s) => s.connections);
  const tabs = useDatabaseStore((s) => s.tabs);
  const activeTabId = useDatabaseStore((s) => s.activeTabId);
  const errorMessage = useDatabaseStore((s) => s.errorMessage);
  const toastMessage = useDatabaseStore((s) => s.toastMessage);

  const toggleSidebar = useDatabaseStore((s) => s.toggleSidebar);
  const setSidebarOpen = useDatabaseStore((s) => s.setSidebarOpen);
  const setActiveTab = useDatabaseStore((s) => s.setActiveTab);
  const closeTab = useDatabaseStore((s) => s.closeTab);
  const clearError = useDatabaseStore((s) => s.clearError);
  const openConnectionModal = useDatabaseStore((s) => s.openConnectionModal);
  const openSqlEditorTab = useDatabaseStore((s) => s.openSqlEditorTab);
  const openQueryHistoryTab = useDatabaseStore((s) => s.openQueryHistoryTab);

  useEffect(() => {
    return eventBus.on('tab:closeActive', () => {
      const currentTabId = useDatabaseStore.getState().activeTabId;
      if (currentTabId) {
        closeTab(currentTabId);
      }
    });
  }, [closeTab]);

  const activeTab = activeTabId
    ? tabs.find((t) => t.id === activeTabId) ?? null
    : null;
  const activeConn = activeTab
    ? connections.find((c) => c.id === activeTab.connectionId) ?? null
    : null;

  const handleQuickNewQuery = () => {
    const targetConn = activeConn ?? connections[0];
    if (!targetConn) {
      openConnectionModal(null);
      return;
    }
    openSqlEditorTab(
      targetConn.id,
      activeTab?.database ||
        (targetConn.engine === 'sqlite' ? 'main' : (targetConn.database ?? '')),
      activeTab?.schema,
    );
  };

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
        {/* Global 40px Database Toolbar (DBeaver / Flutter parity) */}
        <div className={styles.globalToolbar}>
          <div className={styles.toolbarGroup}>
            <button
              type="button"
              className={styles.iconBtn}
              title="Toggle Database Sidebar"
              aria-label="Toggle Database Sidebar"
              onClick={toggleSidebar}
            >
              <Menu size={16} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              title="New SQL Query"
              aria-label="New SQL Query"
              onClick={handleQuickNewQuery}
            >
              <Code2 size={16} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              title="Riwayat Query"
              aria-label="Riwayat Query"
              onClick={() => openQueryHistoryTab(activeConn?.id)}
            >
              <History size={15} />
            </button>
          </div>

          {activeConn ? (
            <div className={styles.activeConnBadge}>
              <span>{activeConn.name}</span>
              <span className={styles.enginePill}>
                {activeConn.engine.toUpperCase()}
              </span>
            </div>
          ) : null}
        </div>

        {/* 35px Tab Bar */}
        {tabs.length > 0 ? (
          <div className={styles.tabBar} role="tablist" aria-label="Tab Database">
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
                  <TabKindIcon kind={tab.kind} />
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
        ) : null}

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
            <DatabaseActiveTabView key={activeTab.id} tab={activeTab} />
          ) : (
            <div className={styles.emptyWorkspace}>
              <Database size={56} className={styles.emptyWorkspaceIcon} />
              <span className={styles.emptyWorkspaceTitle}>RPL Studio</span>
              <span>
                {connections.length === 0
                  ? 'Kamu belum mempunyai database'
                  : 'Buka tabel atau query dari sidebar'}
              </span>
              {connections.length === 0 ? (
                <Button
                  size="sm"
                  leftIcon={<Plus size={14} />}
                  onClick={() => openConnectionModal(null)}
                >
                  Tambah Koneksi
                </Button>
              ) : null}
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
