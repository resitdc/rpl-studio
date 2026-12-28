import { useMemo, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { cn } from '@/utils/cn';
import { useBrowserStore } from '../store/browser-store';
import type {
  DevToolsTab,
  NetworkDetailSubTab,
  NetworkFilter,
} from '../types/browser.types';
import {
  parseHtmlToDomTree,
  type ParsedDomNode,
} from '../utils/dom-parser';
import {
  extractRequestName,
  matchesNetworkFilter,
} from '../utils/url-resolver';
import styles from './DevToolsPanel.module.scss';

const DEVTOOLS_TABS: Array<{ id: DevToolsTab; label: string }> = [
  { id: 'elements', label: 'Elements' },
  { id: 'console', label: 'Console' },
  { id: 'network', label: 'Network' },
  { id: 'application', label: 'Application' },
];

const NETWORK_FILTERS: Array<{ id: NetworkFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'fetch', label: 'Fetch/XHR' },
  { id: 'doc', label: 'Doc' },
  { id: 'css', label: 'CSS' },
  { id: 'js', label: 'JS' },
  { id: 'img', label: 'Img' },
  { id: 'media', label: 'Media' },
];

const AUTO_EXPAND_TAGS = new Set(['html', 'head', 'body']);

function DomNodeRow({ node, depth }: { node: ParsedDomNode; depth: number }) {
  const [expanded, setExpanded] = useState(
    node.kind === 'element' &&
      Boolean(node.tagName && AUTO_EXPAND_TAGS.has(node.tagName)),
  );

  const depthClass = styles[`domDepth${Math.min(10, depth)}`];

  if (node.kind === 'text') {
    return (
      <div className={cn(styles.domRow, depthClass)}>
        <span className={styles.domText}>&quot;{node.text}&quot;</span>
      </div>
    );
  }

  const hasChildren = node.children.length > 0;

  return (
    <div>
      <div
        className={cn(styles.domRow, depthClass, hasChildren && styles.domClickable)}
        onClick={() => {
          if (hasChildren) setExpanded((v) => !v);
        }}
      >
        <span className={styles.domChevron}>
          {hasChildren ? (
            expanded ? (
              <ChevronDown size={12} />
            ) : (
              <ChevronRight size={12} />
            )
          ) : null}
        </span>
        <span className={styles.domBracket}>&lt;</span>
        <span className={styles.domTag}>{node.tagName}</span>
        {node.attributes?.map((attr) => (
          <span key={attr.name} className={styles.domAttrPair}>
            {' '}
            <span className={styles.domAttrName}>{attr.name}</span>
            <span className={styles.domBracket}>=&quot;</span>
            <span className={styles.domAttrVal}>{attr.value}</span>
            <span className={styles.domBracket}>&quot;</span>
          </span>
        ))}
        <span className={styles.domBracket}>
          {hasChildren && !expanded ? '&gt;…&lt;/' : '&gt;'}
        </span>
        {hasChildren && !expanded ? (
          <>
            <span className={styles.domTag}>{node.tagName}</span>
            <span className={styles.domBracket}>&gt;</span>
          </>
        ) : null}
      </div>

      {hasChildren && expanded ? (
        <>
          {node.children.map((child) => (
            <DomNodeRow key={child.id} node={child} depth={depth + 1} />
          ))}
          <div className={cn(styles.domRow, depthClass)}>
            <span className={styles.domChevron} />
            <span className={styles.domBracket}>&lt;/</span>
            <span className={styles.domTag}>{node.tagName}</span>
            <span className={styles.domBracket}>&gt;</span>
          </div>
        </>
      ) : null}
    </div>
  );
}

interface DevToolsPanelProps {
  onSendBridgeCommand: (command: Record<string, unknown>) => void;
}

export function DevToolsPanel({ onSendBridgeCommand }: DevToolsPanelProps) {
  const isDevToolsOpen = useBrowserStore((s) => s.isDevToolsOpen);
  const activeTab = useBrowserStore((s) => s.activeDevToolsTab);
  const pageHtml = useBrowserStore((s) => s.pageHtml);
  const consoleLogs = useBrowserStore((s) => s.consoleLogs);
  const networkRequests = useBrowserStore((s) => s.networkRequests);
  const networkFilter = useBrowserStore((s) => s.networkFilter);
  const selectedNetworkId = useBrowserStore((s) => s.selectedNetworkId);
  const cookies = useBrowserStore((s) => s.cookies);
  const localStorageMap = useBrowserStore((s) => s.localStorageMap);

  const toggleDevTools = useBrowserStore((s) => s.toggleDevTools);
  const setActiveDevToolsTab = useBrowserStore((s) => s.setActiveDevToolsTab);
  const setNetworkFilter = useBrowserStore((s) => s.setNetworkFilter);
  const setSelectedNetworkId = useBrowserStore((s) => s.setSelectedNetworkId);
  const clearConsoleLogs = useBrowserStore((s) => s.clearConsoleLogs);
  const clearNetworkRequests = useBrowserStore((s) => s.clearNetworkRequests);
  const appendConsoleLog = useBrowserStore((s) => s.appendConsoleLog);

  const [consoleExpr, setConsoleExpr] = useState('');
  const [netSubTab, setNetSubTab] = useState<NetworkDetailSubTab>('headers');
  const [newCookieKey, setNewCookieKey] = useState('');
  const [newCookieVal, setNewCookieVal] = useState('');
  const [newStorageKey, setNewStorageKey] = useState('');
  const [newStorageVal, setNewStorageVal] = useState('');

  const domTree = useMemo(() => parseHtmlToDomTree(pageHtml), [pageHtml]);

  const filteredNetwork = useMemo(
    () => networkRequests.filter((r) => matchesNetworkFilter(r, networkFilter)),
    [networkRequests, networkFilter],
  );

  const selectedRequest = useMemo(
    () =>
      selectedNetworkId
        ? networkRequests.find((r) => r.id === selectedNetworkId) ?? null
        : null,
    [networkRequests, selectedNetworkId],
  );

  const handleToggle = () => {
    const willOpen = !isDevToolsOpen;
    toggleDevTools();
    if (willOpen) {
      // Fix Flutter bug #3: immediately extract snapshot on open without requiring reload
      onSendBridgeCommand({ kind: 'requestSnapshot' });
    }
  };

  const handleSelectTab = (tab: DevToolsTab) => {
    setActiveDevToolsTab(tab);
    onSendBridgeCommand({ kind: 'requestSnapshot' });
  };

  const handleConsoleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const code = consoleExpr.trim();
    if (!code) return;
    appendConsoleLog({ level: 'input', text: `> ${code}` });
    onSendBridgeCommand({ kind: 'eval', code });
    setConsoleExpr('');
  };

  const handleAddCookie = (e: FormEvent) => {
    e.preventDefault();
    const key = newCookieKey.trim();
    if (!key) return;
    onSendBridgeCommand({ kind: 'setCookie', key, value: newCookieVal });
    setNewCookieKey('');
    setNewCookieVal('');
  };

  const handleAddStorage = (e: FormEvent) => {
    e.preventDefault();
    const key = newStorageKey.trim();
    if (!key) return;
    onSendBridgeCommand({ kind: 'setStorage', key, value: newStorageVal });
    setNewStorageKey('');
    setNewStorageVal('');
  };

  return (
    <section
      className={cn(styles.panel, isDevToolsOpen && styles.panelExpanded)}
      aria-label="DevTools"
    >
      <div className={styles.header}>
        <button
          type="button"
          className={styles.toggleBtn}
          aria-label={isDevToolsOpen ? 'Tutup DevTools' : 'Buka DevTools'}
          onClick={handleToggle}
        >
          {isDevToolsOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          <span className={styles.headerTitle}>DEVTOOLS</span>
        </button>

        <div className={styles.tabs} role="tablist" aria-label="Tab DevTools">
          {DEVTOOLS_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isDevToolsOpen && activeTab === t.id}
              className={cn(
                styles.tabBtn,
                isDevToolsOpen && activeTab === t.id && styles.tabBtnActive,
              )}
              onClick={() => handleSelectTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {isDevToolsOpen ? (
        <div className={styles.body}>
          {/* 1. ELEMENTS */}
          {activeTab === 'elements' ? (
            <div className={styles.tabPane}>
              <div className={styles.subToolbar}>
                <span className={styles.subTitle}>DOM Tree</span>
                <button
                  type="button"
                  className={styles.miniBtn}
                  title="Refresh DOM"
                  aria-label="Refresh DOM"
                  onClick={() => onSendBridgeCommand({ kind: 'requestSnapshot' })}
                >
                  <RefreshCw size={12} />
                  <span>Refresh</span>
                </button>
              </div>
              <div className={styles.scrollArea}>
                {domTree.length === 0 ? (
                  <p className={styles.emptyHint}>
                    Buka halaman lokal (Local HTTP Server) untuk melihat struktur DOM secara live.
                  </p>
                ) : (
                  domTree.map((node) => (
                    <DomNodeRow key={node.id} node={node} depth={0} />
                  ))
                )}
              </div>
            </div>
          ) : null}

          {/* 2. CONSOLE */}
          {activeTab === 'console' ? (
            <div className={styles.tabPane}>
              <div className={styles.subToolbar}>
                <span className={styles.subTitle}>Console ({consoleLogs.length})</span>
                <button
                  type="button"
                  className={styles.miniBtn}
                  aria-label="Bersihkan Console"
                  onClick={clearConsoleLogs}
                >
                  <Trash2 size={12} />
                  <span>Clear</span>
                </button>
              </div>

              <div className={styles.scrollArea}>
                {consoleLogs.length === 0 ? (
                  <p className={styles.emptyHint}>Belum ada log console.</p>
                ) : (
                  consoleLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className={cn(
                        styles.consoleLine,
                        entry.level === 'error' && styles.logError,
                        entry.level === 'warn' && styles.logWarn,
                        entry.level === 'input' && styles.logInput,
                      )}
                    >
                      {entry.text}
                    </div>
                  ))
                )}
              </div>

              <form className={styles.consolePrompt} onSubmit={handleConsoleSubmit}>
                <span className={styles.promptArrow}>&gt;</span>
                <input
                  type="text"
                  className={styles.promptInput}
                  placeholder="Enter JavaScript code..."
                  aria-label="Evaluasi JavaScript"
                  value={consoleExpr}
                  onChange={(e) => setConsoleExpr(e.target.value)}
                />
              </form>
            </div>
          ) : null}

          {/* 3. NETWORK */}
          {activeTab === 'network' ? (
            <div className={styles.tabPane}>
              <div className={styles.subToolbar}>
                <div className={styles.filterPills}>
                  {NETWORK_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={cn(
                        styles.pill,
                        networkFilter === f.id && styles.pillActive,
                      )}
                      onClick={() => setNetworkFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={styles.miniBtn}
                  aria-label="Bersihkan Network"
                  onClick={clearNetworkRequests}
                >
                  <Trash2 size={12} />
                </button>
              </div>

              <div className={styles.networkSplit}>
                <div className={styles.networkTableWrap}>
                  <div className={styles.networkTableHeader}>
                    <span className={styles.colName}>Name</span>
                    <span className={styles.colMethod}>Method</span>
                    <span className={styles.colStatus}>Status</span>
                  </div>
                  <div className={styles.scrollArea}>
                    {filteredNetwork.length === 0 ? (
                      <p className={styles.emptyHint}>Belum ada request terekam.</p>
                    ) : (
                      filteredNetwork.map((req) => (
                        <button
                          key={req.id}
                          type="button"
                          className={cn(
                            styles.networkRow,
                            selectedNetworkId === req.id && styles.networkRowActive,
                          )}
                          onClick={() => setSelectedNetworkId(req.id)}
                        >
                          <span className={styles.colName} title={req.url}>
                            {extractRequestName(req.url)}
                          </span>
                          <span className={styles.colMethod}>{req.method}</span>
                          <span
                            className={cn(
                              styles.colStatus,
                              req.statusCode >= 400 && styles.statusErr,
                              req.statusCode >= 200 &&
                                req.statusCode < 300 &&
                                styles.statusOk,
                            )}
                          >
                            {req.status}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {selectedRequest ? (
                  <div className={styles.networkDetail}>
                    <div className={styles.detailTabs}>
                      {(['headers', 'payload', 'response'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={cn(
                            styles.detailTab,
                            netSubTab === st && styles.detailTabActive,
                          )}
                          onClick={() => setNetSubTab(st)}
                        >
                          {st === 'headers'
                            ? 'Headers'
                            : st === 'payload'
                              ? 'Payload'
                              : 'Response'}
                        </button>
                      ))}
                    </div>

                    <div className={styles.scrollArea}>
                      {netSubTab === 'headers' ? (
                        <div className={styles.headersSection}>
                          <h4 className={styles.detailHeading}>General</h4>
                          <div className={styles.kvLine}>
                            <strong>Request URL:</strong> {selectedRequest.url}
                          </div>
                          <div className={styles.kvLine}>
                            <strong>Request Method:</strong> {selectedRequest.method}
                          </div>
                          <div className={styles.kvLine}>
                            <strong>Status:</strong> {selectedRequest.status}
                          </div>
                          <div className={styles.kvLine}>
                            <strong>Content-Type:</strong> {selectedRequest.contentType}
                          </div>

                          <h4 className={styles.detailHeading}>Response Headers</h4>
                          {Object.entries(selectedRequest.responseHeaders).length ===
                          0 ? (
                            <div className={styles.kvMuted}>(tidak ada)</div>
                          ) : (
                            Object.entries(selectedRequest.responseHeaders).map(
                              ([k, v]) => (
                                <div key={k} className={styles.kvLine}>
                                  <strong>{k}:</strong> {v}
                                </div>
                              ),
                            )
                          )}

                          <h4 className={styles.detailHeading}>Request Headers</h4>
                          {Object.entries(selectedRequest.requestHeaders).length ===
                          0 ? (
                            <div className={styles.kvMuted}>(tidak ada)</div>
                          ) : (
                            Object.entries(selectedRequest.requestHeaders).map(
                              ([k, v]) => (
                                <div key={k} className={styles.kvLine}>
                                  <strong>{k}:</strong> {v}
                                </div>
                              ),
                            )
                          )}
                        </div>
                      ) : netSubTab === 'payload' ? (
                        <pre className={styles.codeBlock}>
                          {selectedRequest.payload || '(tidak ada payload)'}
                        </pre>
                      ) : (
                        <pre className={styles.codeBlock}>
                          {selectedRequest.response || '(response kosong)'}
                        </pre>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* 4. APPLICATION (Cookies & LocalStorage CRUD) */}
          {activeTab === 'application' ? (
            <div className={styles.tabPane}>
              <div className={styles.subToolbar}>
                <span className={styles.subTitle}>Cookies &amp; Local Storage</span>
                <button
                  type="button"
                  className={styles.miniBtn}
                  onClick={() => onSendBridgeCommand({ kind: 'requestSnapshot' })}
                >
                  <RefreshCw size={12} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className={styles.scrollArea}>
                <div className={styles.appSection}>
                  <h4 className={styles.detailHeading}>Cookies</h4>
                  <form className={styles.kvAddRow} onSubmit={handleAddCookie}>
                    <input
                      type="text"
                      className={styles.kvInput}
                      placeholder="Name"
                      aria-label="Cookie Name"
                      value={newCookieKey}
                      onChange={(e) => setNewCookieKey(e.target.value)}
                    />
                    <input
                      type="text"
                      className={styles.kvInput}
                      placeholder="Value"
                      aria-label="Cookie Value"
                      value={newCookieVal}
                      onChange={(e) => setNewCookieVal(e.target.value)}
                    />
                    <button
                      type="submit"
                      className={styles.miniBtn}
                      aria-label="Tambah Cookie"
                    >
                      <Plus size={12} />
                    </button>
                  </form>
                  {Object.entries(cookies).length === 0 ? (
                    <div className={styles.kvMuted}>Belum ada cookie.</div>
                  ) : (
                    Object.entries(cookies).map(([k, v]) => (
                      <div key={k} className={styles.storageRow}>
                        <span className={styles.storageKey}>{k}</span>
                        <span className={styles.storageVal}>{v}</span>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          aria-label={`Hapus cookie ${k}`}
                          onClick={() =>
                            onSendBridgeCommand({ kind: 'deleteCookie', key: k })
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className={styles.appSection}>
                  <h4 className={styles.detailHeading}>Local Storage</h4>
                  <form className={styles.kvAddRow} onSubmit={handleAddStorage}>
                    <input
                      type="text"
                      className={styles.kvInput}
                      placeholder="Key"
                      aria-label="LocalStorage Key"
                      value={newStorageKey}
                      onChange={(e) => setNewStorageKey(e.target.value)}
                    />
                    <input
                      type="text"
                      className={styles.kvInput}
                      placeholder="Value"
                      aria-label="LocalStorage Value"
                      value={newStorageVal}
                      onChange={(e) => setNewStorageVal(e.target.value)}
                    />
                    <button
                      type="submit"
                      className={styles.miniBtn}
                      aria-label="Tambah Local Storage"
                    >
                      <Plus size={12} />
                    </button>
                  </form>
                  {Object.entries(localStorageMap).length === 0 ? (
                    <div className={styles.kvMuted}>Local Storage kosong.</div>
                  ) : (
                    Object.entries(localStorageMap).map(([k, v]) => (
                      <div key={k} className={styles.storageRow}>
                        <span className={styles.storageKey}>{k}</span>
                        <span className={styles.storageVal}>{v}</span>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          aria-label={`Hapus storage ${k}`}
                          onClick={() =>
                            onSendBridgeCommand({ kind: 'deleteStorage', key: k })
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
