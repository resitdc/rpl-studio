import { useId, useMemo, useState, type FormEvent } from 'react';
import {
  Ban,
  Bookmark,
  Braces,
  Code2,
  Copy,
  Download,
  ListChecks,
  PanelLeft,
  Plug,
  Plus,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react';
import { Select } from '@/components/ui';
import { cn } from '@/utils/cn';
import { useHttpStore } from '../store/http-store';
import type {
  HttpBodyType,
  HttpMethod,
  HttpRequestTab,
  HttpResponseTab,
  KeyValueRow,
} from '../types/http.types';
import { formatResponseSize, tokenizeJson } from '../utils/url-params';
import {
  CodeSnippetModal,
  ImportCurlModal,
  SaveCollectionModal,
} from './HttpDialogs';
import styles from './HttpWorkspace.module.scss';

const HTTP_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const METHOD_CLASS: Record<HttpMethod, string> = {
  GET: 'methodGet',
  POST: 'methodPost',
  PUT: 'methodPut',
  PATCH: 'methodPatch',
  DELETE: 'methodDelete',
};

function KeyValueTable({
  rows,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
  onAdd,
  onUpdate,
  onRemove,
}: {
  rows: KeyValueRow[];
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<Omit<KeyValueRow, 'id'>>) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className={styles.kvTable}>
      {rows.map((row) => (
        <div key={row.id} className={styles.kvRow}>
          <input
            type="checkbox"
            className={styles.kvCheckbox}
            checked={row.enabled}
            aria-label={`Aktifkan ${row.key || keyPlaceholder}`}
            onChange={(e) => onUpdate(row.id, { enabled: e.target.checked })}
          />
          <input
            type="text"
            className={styles.kvInput}
            placeholder={keyPlaceholder}
            value={row.key}
            onChange={(e) => onUpdate(row.id, { key: e.target.value })}
          />
          <input
            type="text"
            className={styles.kvInput}
            placeholder={valuePlaceholder}
            value={row.value}
            onChange={(e) => onUpdate(row.id, { value: e.target.value })}
          />
          <button
            type="button"
            className={styles.kvDeleteBtn}
            aria-label={`Hapus ${row.key || keyPlaceholder}`}
            onClick={() => onRemove(row.id)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}

      <button type="button" className={styles.addRowBtn} onClick={onAdd}>
        <Plus size={13} />
        <span>{addLabel}</span>
      </button>
    </div>
  );
}

export function HttpWorkspace() {
  const mode = useHttpStore((s) => s.mode);
  const isSidebarOpen = useHttpStore((s) => s.isSidebarOpen);
  const sidebarTab = useHttpStore((s) => s.sidebarTab);
  const collections = useHttpStore((s) => s.collections);
  const envVars = useHttpStore((s) => s.envVars);

  const method = useHttpStore((s) => s.method);
  const url = useHttpStore((s) => s.url);
  const activeRequestTab = useHttpStore((s) => s.activeRequestTab);
  const activeResponseTab = useHttpStore((s) => s.activeResponseTab);
  const queryParams = useHttpStore((s) => s.queryParams);
  const pathVariables = useHttpStore((s) => s.pathVariables);
  const headers = useHttpStore((s) => s.headers);
  const bodyType = useHttpStore((s) => s.bodyType);
  const jsonBody = useHttpStore((s) => s.jsonBody);
  const formFields = useHttpStore((s) => s.formFields);
  const isSending = useHttpStore((s) => s.isSending);
  const response = useHttpStore((s) => s.response);
  const errorMessage = useHttpStore((s) => s.errorMessage);
  const toastMessage = useHttpStore((s) => s.toastMessage);

  const wsUrl = useHttpStore((s) => s.wsUrl);
  const wsStatus = useHttpStore((s) => s.wsStatus);
  const wsInput = useHttpStore((s) => s.wsInput);
  const wsMessages = useHttpStore((s) => s.wsMessages);

  const setMode = useHttpStore((s) => s.setMode);
  const toggleSidebar = useHttpStore((s) => s.toggleSidebar);
  const setSidebarTab = useHttpStore((s) => s.setSidebarTab);
  const setMethod = useHttpStore((s) => s.setMethod);
  const setUrl = useHttpStore((s) => s.setUrl);
  const setActiveRequestTab = useHttpStore((s) => s.setActiveRequestTab);
  const setActiveResponseTab = useHttpStore((s) => s.setActiveResponseTab);
  const addQueryParam = useHttpStore((s) => s.addQueryParam);
  const updateQueryParam = useHttpStore((s) => s.updateQueryParam);
  const removeQueryParam = useHttpStore((s) => s.removeQueryParam);
  const setPathVariable = useHttpStore((s) => s.setPathVariable);
  const addHeader = useHttpStore((s) => s.addHeader);
  const updateHeader = useHttpStore((s) => s.updateHeader);
  const removeHeader = useHttpStore((s) => s.removeHeader);
  const setBodyType = useHttpStore((s) => s.setBodyType);
  const setJsonBody = useHttpStore((s) => s.setJsonBody);
  const addFormField = useHttpStore((s) => s.addFormField);
  const updateFormField = useHttpStore((s) => s.updateFormField);
  const removeFormField = useHttpStore((s) => s.removeFormField);
  const loadFromCollection = useHttpStore((s) => s.loadFromCollection);
  const deleteFromCollection = useHttpStore((s) => s.deleteFromCollection);
  const addEnvVar = useHttpStore((s) => s.addEnvVar);
  const updateEnvVar = useHttpStore((s) => s.updateEnvVar);
  const removeEnvVar = useHttpStore((s) => s.removeEnvVar);
  const sendRequest = useHttpStore((s) => s.sendRequest);
  const copyResponseBody = useHttpStore((s) => s.copyResponseBody);

  const setWsUrl = useHttpStore((s) => s.setWsUrl);
  const setWsInput = useHttpStore((s) => s.setWsInput);
  const connectWs = useHttpStore((s) => s.connectWs);
  const disconnectWs = useHttpStore((s) => s.disconnectWs);
  const sendWsMessage = useHttpStore((s) => s.sendWsMessage);
  const clearWsMessages = useHttpStore((s) => s.clearWsMessages);

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [curlModalOpen, setCurlModalOpen] = useState(false);
  const [snippetModalOpen, setSnippetModalOpen] = useState(false);
  const bodyTypeGroupId = useId();

  const pathVarEntries = Object.entries(pathVariables);

  const jsonTokens = useMemo(() => {
    if (!response?.isJson || !response.body) return null;
    return tokenizeJson(response.body);
  }, [response]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendRequest();
  };

  const handleWsSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (wsStatus === 'connected') {
      void disconnectWs();
    } else {
      void connectWs();
    }
  };

  const handleWsSendSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendWsMessage();
  };

  return (
    <div className={styles.workspaceOuter}>
      {/* Optional Left Collections & Environment Sidebar */}
      {isSidebarOpen ? (
        <aside className={styles.sidebar} aria-label="Koleksi & Environment">
          <div className={styles.sidebarTabs} role="tablist" aria-label="Tab Koleksi">
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'collections'}
              className={cn(
                styles.sidebarTabBtn,
                sidebarTab === 'collections' && styles.sidebarTabActive,
              )}
              onClick={() => setSidebarTab('collections')}
            >
              Koleksi ({collections.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab === 'env'}
              className={cn(
                styles.sidebarTabBtn,
                sidebarTab === 'env' && styles.sidebarTabActive,
              )}
              onClick={() => setSidebarTab('env')}
            >
              Env ({envVars.filter((v) => v.enabled && v.key.trim()).length})
            </button>
          </div>

          <div className={styles.sidebarBody}>
            {sidebarTab === 'collections' ? (
              collections.length === 0 ? (
                <div className={styles.emptySidebarHint}>
                  Belum ada request tersimpan. Klik tombol <strong>Simpan</strong> di
                  bar atas.
                </div>
              ) : (
                <div className={styles.collectionList}>
                  {collections.map((item) => (
                    <div
                      key={item.id}
                      className={styles.collectionItem}
                      onClick={() => loadFromCollection(item)}
                    >
                      <span
                        className={cn(
                          styles.collectionMethod,
                          styles[METHOD_CLASS[item.method]],
                        )}
                      >
                        {item.method}
                      </span>
                      <span className={styles.collectionName} title={item.url}>
                        {item.name}
                      </span>
                      <button
                        type="button"
                        className={styles.kvDeleteBtn}
                        aria-label={`Hapus koleksi ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteFromCollection(item.id);
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <div className={styles.envPane}>
                <p className={styles.envHint}>
                  Gunakan <code>{'{{nama_var}}'}</code> di URL, Header, atau Body.
                </p>
                <KeyValueTable
                  rows={envVars}
                  keyPlaceholder="Variabel"
                  valuePlaceholder="Nilai"
                  addLabel="Tambah Variabel"
                  onAdd={addEnvVar}
                  onUpdate={updateEnvVar}
                  onRemove={removeEnvVar}
                />
              </div>
            )}
          </div>
        </aside>
      ) : null}

      <div className={styles.workspace}>
        {/* Top Utility & Mode Bar */}
        <div className={styles.modeBar}>
          <div className={styles.modeLeft}>
            <button
              type="button"
              className={cn(
                styles.utilBtn,
                isSidebarOpen && styles.utilBtnActive,
              )}
              title="Koleksi & Environment Variables"
              aria-label="Koleksi & Env"
              onClick={toggleSidebar}
            >
              <PanelLeft size={13} />
              <span>Koleksi &amp; Env</span>
            </button>

            <div className={styles.modeSwitch} role="tablist" aria-label="Protokol">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'http'}
                className={cn(
                  styles.modePill,
                  mode === 'http' && styles.modePillActive,
                )}
                onClick={() => setMode('http')}
              >
                HTTP
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'websocket'}
                className={cn(
                  styles.modePill,
                  mode === 'websocket' && styles.modePillActive,
                )}
                onClick={() => setMode('websocket')}
              >
                WebSocket
              </button>
            </div>
          </div>

          {mode === 'http' ? (
            <div className={styles.modeRight}>
              <button
                type="button"
                className={styles.utilBtn}
                onClick={() => setSaveModalOpen(true)}
              >
                <Bookmark size={12} />
                <span>Simpan</span>
              </button>
              <button
                type="button"
                className={styles.utilBtn}
                onClick={() => setCurlModalOpen(true)}
              >
                <Download size={12} />
                <span>Import cURL</span>
              </button>
              <button
                type="button"
                className={styles.utilBtn}
                onClick={() => setSnippetModalOpen(true)}
              >
                <Code2 size={12} />
                <span>Kode</span>
              </button>
            </div>
          ) : null}
        </div>

        {mode === 'websocket' ? (
          /* WebSocket Tester Mode */
          <div className={styles.wsWorkspace}>
            <form className={styles.addressBar} onSubmit={handleWsSubmit}>
              <span
                className={cn(
                  styles.wsStatusBadge,
                  wsStatus === 'connected'
                    ? styles.wsStatusConnected
                    : styles.wsStatusDisconnected,
                )}
              >
                {wsStatus === 'connected'
                  ? 'Terhubung'
                  : wsStatus === 'connecting'
                    ? 'Menghubungkan...'
                    : 'Terputus'}
              </span>

              <input
                type="text"
                className={styles.urlInput}
                placeholder="wss://echo.websocket.events atau ws://127.0.0.1:8080/ws"
                aria-label="URL WebSocket"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
              />

              <button
                type="submit"
                className={cn(
                  styles.sendBtn,
                  wsStatus === 'connected' && styles.wsDisconnectBtn,
                )}
                disabled={wsStatus === 'connecting'}
              >
                {wsStatus === 'connected' ? (
                  <>
                    <Unplug size={14} />
                    <span>Putuskan</span>
                  </>
                ) : (
                  <>
                    <Plug size={14} />
                    <span>Hubungkan</span>
                  </>
                )}
              </button>
            </form>

            {errorMessage ? (
              <div className={styles.errorBanner} role="alert">
                {errorMessage}
              </div>
            ) : null}

            <form className={styles.wsComposer} onSubmit={handleWsSendSubmit}>
              <input
                type="text"
                className={styles.urlInput}
                placeholder="Ketik pesan teks atau JSON untuk dikirim ke server WebSocket..."
                aria-label="Pesan WebSocket"
                disabled={wsStatus !== 'connected'}
                value={wsInput}
                onChange={(e) => setWsInput(e.target.value)}
              />
              <button
                type="submit"
                className={styles.sendBtn}
                disabled={wsStatus !== 'connected' || !wsInput.trim()}
              >
                <Send size={13} />
                <span>Kirim WS</span>
              </button>
              <button
                type="button"
                className={styles.utilBtn}
                onClick={clearWsMessages}
              >
                Bersihkan
              </button>
            </form>

            <div className={styles.wsLogList}>
              {wsMessages.length === 0 ? (
                <div className={styles.emptyBodyHint}>
                  Hubungkan ke endpoint WebSocket untuk melihat pesan masuk &amp; keluar secara live.
                </div>
              ) : (
                wsMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      styles.wsLogRow,
                      msg.direction === 'out'
                        ? styles.wsLogOut
                        : msg.direction === 'in'
                          ? styles.wsLogIn
                          : styles.wsLogSystem,
                    )}
                  >
                    <span className={styles.wsDirection}>
                      {msg.direction === 'out'
                        ? '→ OUT'
                        : msg.direction === 'in'
                          ? '← IN'
                          : '• SYS'}
                    </span>
                    <span className={styles.wsLogText}>{msg.text}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          /* Standard HTTP Client Mode */
          <>
            <form className={styles.addressBar} onSubmit={handleSubmit}>
              <Select
                aria-label="HTTP Method"
                wrapperClassName={styles.methodSelectWrap}
                className={cn(styles.methodSelect, styles[METHOD_CLASS[method]])}
                value={method}
                onChange={(e) => setMethod(e.target.value as HttpMethod)}
              >
                {HTTP_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>

              <input
                type="text"
                className={styles.urlInput}
                placeholder="Masukkan URL endpoint (mendukung :param dan {{env_var}})..."
                aria-label="URL Request"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />

              <button
                type="submit"
                className={styles.sendBtn}
                aria-label={isSending ? 'Mengirim' : 'Kirim'}
                title={isSending ? 'Mengirim...' : 'Kirim'}
                disabled={isSending}
              >
                <Send size={14} />
                <span className={styles.sendBtnLabel}>
                  {isSending ? 'Mengirim...' : 'Kirim'}
                </span>
              </button>
            </form>

            <div className={styles.splitContainer}>
              {/* Request Panel (Top) */}
              <section className={styles.halfPane} aria-label="Request Panel">
                <div className={styles.tabBar} role="tablist" aria-label="Tab Request">
                  {(
                    [
                      { id: 'params', label: 'Params' },
                      { id: 'headers', label: 'Headers' },
                      { id: 'body', label: 'Body' },
                    ] as Array<{ id: HttpRequestTab; label: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={activeRequestTab === t.id}
                      className={cn(
                        styles.tabBtn,
                        activeRequestTab === t.id && styles.tabBtnActive,
                      )}
                      onClick={() => setActiveRequestTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className={styles.paneBody}>
                  {activeRequestTab === 'params' ? (
                    <div className={styles.paramsWrap}>
                      <div className={styles.sectionBlock}>
                        <h3 className={styles.sectionTitle}>Query Params</h3>
                        <KeyValueTable
                          rows={queryParams}
                          keyPlaceholder="Key"
                          valuePlaceholder="Value"
                          addLabel="Tambah Query Param"
                          onAdd={addQueryParam}
                          onUpdate={updateQueryParam}
                          onRemove={removeQueryParam}
                        />
                      </div>

                      {pathVarEntries.length > 0 ? (
                        <div className={styles.sectionBlock}>
                          <h3 className={styles.sectionTitle}>Path Variables</h3>
                          <div className={styles.kvTable}>
                            {pathVarEntries.map(([name, val]) => (
                              <div key={name} className={styles.pathVarRow}>
                                <span className={styles.pathVarKey}>:{name}</span>
                                <input
                                  type="text"
                                  className={styles.kvInput}
                                  placeholder={`Nilai untuk :${name}`}
                                  aria-label={`Path variable ${name}`}
                                  value={val}
                                  onChange={(e) => setPathVariable(name, e.target.value)}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {activeRequestTab === 'headers' ? (
                    <KeyValueTable
                      rows={headers}
                      keyPlaceholder="Header"
                      valuePlaceholder="Value"
                      addLabel="Tambah Header"
                      onAdd={addHeader}
                      onUpdate={updateHeader}
                      onRemove={removeHeader}
                    />
                  ) : null}

                  {activeRequestTab === 'body' ? (
                    <div className={styles.bodyPane}>
                      <div className={styles.bodyToolbar}>
                        <fieldset className={styles.bodyTypeGroup}>
                          <legend className={styles.visuallyHidden}>Tipe Body</legend>
                          {(
                            [
                              { id: 'none', label: 'None', Icon: Ban },
                              { id: 'json', label: 'JSON', Icon: Braces },
                              { id: 'form-data', label: 'Form-Data', Icon: ListChecks },
                            ] as Array<{
                              id: HttpBodyType;
                              label: string;
                              Icon: typeof Ban;
                            }>
                          ).map(({ id, label, Icon }) => {
                            const inputId = `${bodyTypeGroupId}-${id}`;
                            const isSelected = bodyType === id;
                            return (
                              <span key={id} className={styles.bodyTypeItem}>
                                <input
                                  id={inputId}
                                  type="radio"
                                  name={`http-body-type-${bodyTypeGroupId}`}
                                  value={id}
                                  className={styles.visuallyHidden}
                                  checked={isSelected}
                                  onChange={() => setBodyType(id)}
                                />
                                <label
                                  htmlFor={inputId}
                                  className={cn(
                                    styles.bodyTypeOption,
                                    isSelected && styles.bodyTypeOptionActive,
                                  )}
                                >
                                  <Icon
                                    size={13}
                                    aria-hidden="true"
                                    className={styles.bodyTypeIcon}
                                  />
                                  <span>{label}</span>
                                </label>
                              </span>
                            );
                          })}
                        </fieldset>

                        {bodyType !== 'none' ? (
                          <span className={styles.bodyContentTypeBadge}>
                            {bodyType === 'json'
                              ? 'application/json'
                              : 'x-www-form-urlencoded'}
                          </span>
                        ) : null}
                      </div>

                      {bodyType === 'none' ? (
                        <div className={styles.emptyBodyCard}>
                          <Ban
                            size={18}
                            aria-hidden="true"
                            className={styles.emptyBodyIcon}
                          />
                          <span className={styles.emptyBodyTitle}>
                            Request ini gapunya body
                          </span>
                          <span className={styles.emptyBodySub}>
                            Pilih JSON atau Form-Data untuk mengirim payload ke server.
                          </span>
                        </div>
                      ) : bodyType === 'json' ? (
                        <textarea
                          className={styles.jsonTextarea}
                          aria-label="JSON Body"
                          placeholder='{"key": "value"}'
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={jsonBody}
                          onChange={(e) => setJsonBody(e.target.value)}
                        />
                      ) : (
                        <KeyValueTable
                          rows={formFields}
                          keyPlaceholder="Field"
                          valuePlaceholder="Value"
                          addLabel="Tambah Field"
                          onAdd={addFormField}
                          onUpdate={updateFormField}
                          onRemove={removeFormField}
                        />
                      )}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Response Panel (Bottom) */}
              <section
                className={cn(styles.halfPane, styles.responsePane)}
                aria-label="Response Panel"
              >
                <div className={styles.responseHeader}>
                  <div className={styles.tabBar} role="tablist" aria-label="Tab Response">
                    {(
                      [
                        { id: 'body', label: 'Body' },
                        { id: 'headers', label: 'Headers' },
                      ] as Array<{ id: HttpResponseTab; label: string }>
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={activeResponseTab === t.id}
                        className={cn(
                          styles.tabBtn,
                          activeResponseTab === t.id && styles.tabBtnActive,
                        )}
                        onClick={() => setActiveResponseTab(t.id)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {response ? (
                    <div className={styles.metricsBar}>
                      <span
                        className={cn(
                          styles.metricBadge,
                          response.statusCode >= 200 && response.statusCode < 300
                            ? styles.metricOk
                            : styles.metricErr,
                        )}
                      >
                        Status: {response.statusCode}
                      </span>
                      <span className={cn(styles.metricBadge, styles.metricTime)}>
                        Time: {response.durationMs} ms
                      </span>
                      <span className={cn(styles.metricBadge, styles.metricSize)}>
                        Size: {formatResponseSize(response.sizeBytes)}
                      </span>
                      <button
                        type="button"
                        className={styles.copyBtn}
                        title="Salin Response"
                        aria-label="Salin Response"
                        onClick={() => void copyResponseBody()}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className={styles.paneBody}>
                  {errorMessage ? (
                    <div className={styles.errorBanner} role="alert">
                      {errorMessage}
                    </div>
                  ) : isSending ? (
                    <div className={styles.emptyBodyHint}>Mengirim request...</div>
                  ) : !response ? (
                    <div className={styles.emptyBodyHint}>
                      Tekan tombol Kirim untuk melihat response di sini.
                    </div>
                  ) : activeResponseTab === 'body' ? (
                    <pre className={styles.responsePre}>
                      {jsonTokens
                        ? jsonTokens.map((tok, idx) => (
                            <span
                              key={idx}
                              className={
                                tok.kind === 'key'
                                  ? styles.tokKey
                                  : tok.kind === 'string'
                                    ? styles.tokString
                                    : tok.kind === 'number'
                                      ? styles.tokNumber
                                      : tok.kind === 'boolean' || tok.kind === 'null'
                                        ? styles.tokKeyword
                                        : undefined
                              }
                            >
                              {tok.text}
                            </span>
                          ))
                        : response.body || '(response kosong)'}
                    </pre>
                  ) : (
                    <div className={styles.headersList}>
                      {Object.entries(response.headers).length === 0 ? (
                        <div className={styles.emptyBodyHint}>Tidak ada header response.</div>
                      ) : (
                        Object.entries(response.headers).map(([k, v]) => (
                          <div key={k} className={styles.headerItem}>
                            <span className={styles.headerKey}>{k}</span>
                            <span className={styles.headerVal}>{v}</span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {toastMessage ? (
                  <div className={styles.toast} role="status">
                    {toastMessage}
                  </div>
                ) : null}
              </section>
            </div>
          </>
        )}
      </div>

      <SaveCollectionModal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
      />
      <ImportCurlModal
        open={curlModalOpen}
        onClose={() => setCurlModalOpen(false)}
      />
      <CodeSnippetModal
        open={snippetModalOpen}
        onClose={() => setSnippetModalOpen(false)}
      />
    </div>
  );
}
