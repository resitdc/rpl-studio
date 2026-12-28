import { useMemo, type FormEvent } from 'react';
import { Copy, Plus, Send, Trash2 } from 'lucide-react';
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
  const sendRequest = useHttpStore((s) => s.sendRequest);
  const copyResponseBody = useHttpStore((s) => s.copyResponseBody);

  const pathVarEntries = Object.entries(pathVariables);

  const jsonTokens = useMemo(() => {
    if (!response?.isJson || !response.body) return null;
    return tokenizeJson(response.body);
  }, [response]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendRequest();
  };

  return (
    <div className={styles.workspace}>
      {/* Top Address Bar */}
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
          placeholder="Masukkan URL endpoint (mis. https://api.example.com/users/:id)..."
          aria-label="URL Request"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />

        <button
          type="submit"
          className={styles.sendBtn}
          disabled={isSending}
        >
          <Send size={14} />
          <span>{isSending ? 'Mengirim...' : 'Kirim'}</span>
        </button>
      </form>

      {/* 50/50 Vertical Split */}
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
                <div className={styles.radioRow} role="radiogroup" aria-label="Tipe Body">
                  {(
                    [
                      { id: 'none', label: 'None' },
                      { id: 'json', label: 'JSON' },
                      { id: 'form-data', label: 'Form-Data' },
                    ] as Array<{ id: HttpBodyType; label: string }>
                  ).map((opt) => (
                    <label key={opt.id} className={styles.radioLabel}>
                      <input
                        type="radio"
                        name="http-body-type"
                        checked={bodyType === opt.id}
                        onChange={() => setBodyType(opt.id)}
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>

                {bodyType === 'none' ? (
                  <div className={styles.emptyBodyHint}>
                    Request ini gapunya body
                  </div>
                ) : bodyType === 'json' ? (
                  <textarea
                    className={styles.jsonTextarea}
                    aria-label="JSON Body"
                    placeholder='{"key": "value"}'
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
    </div>
  );
}
