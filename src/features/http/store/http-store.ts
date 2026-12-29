import { create } from 'zustand';
import {
  loadHttpWorkspaceDataIpc,
  saveHttpWorkspaceDataIpc,
  sendHttpRequestIpc,
  wsConnectIpc,
  wsDisconnectIpc,
  wsSendIpc,
} from '../services/http-ipc';
import type { HttpState, SavedHttpRequest } from '../types/http.types';
import { interpolateEnvVars, parseCurlCommand } from '../utils/curl-and-snippets';
import {
  applyQueryParamsToUrl,
  createKvRow,
  extractPathVariableNames,
  parseQueryParamsFromUrl,
  substitutePathVariables,
} from '../utils/url-params';

const DEFAULT_URL = 'https://jsonplaceholder.typicode.com/todos/1';
const DEFAULT_WS_URL = 'wss://echo.websocket.events';

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let wsMsgCounter = 0;

function nextWsId(): string {
  wsMsgCounter += 1;
  return `ws-${Date.now()}-${wsMsgCounter}`;
}

function syncPathVarsMap(
  url: string,
  prev: Record<string, string>,
): Record<string, string> {
  const names = extractPathVariableNames(url);
  const next: Record<string, string> = {};
  for (const name of names) {
    next[name] = prev[name] ?? '';
  }
  return next;
}

export const useHttpStore = create<HttpState>((set, get) => {
  const showToast = (message: string) => {
    set({ toastMessage: message });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
    }, 1800);
  };

  const persistWorkspaceData = async () => {
    const state = get();
    if (!state.projectPath) return;
    try {
      await saveHttpWorkspaceDataIpc(state.projectPath, {
        collections: state.collections,
        envVars: state.envVars,
      });
    } catch {
      // Best-effort persistence
    }
  };

  return {
    mode: 'http',
    projectPath: '',
    isSidebarOpen: false,
    sidebarTab: 'collections',

    method: 'GET',
    url: DEFAULT_URL,
    activeRequestTab: 'params',
    activeResponseTab: 'body',

    queryParams: [],
    pathVariables: {},
    headers: [createKvRow('Accept', 'application/json', true)],
    bodyType: 'none',
    jsonBody: '{\n  \n}',
    formFields: [createKvRow('', '', true)],

    collections: [],
    envVars: [createKvRow('base_url', 'http://127.0.0.1:8000', true)],

    isSending: false,
    response: null,
    errorMessage: null,
    toastMessage: null,

    wsUrl: DEFAULT_WS_URL,
    wsStatus: 'disconnected',
    wsInput: '',
    wsMessages: [],

    setMode: (mode) => set({ mode, errorMessage: null }),
    toggleSidebar: () => set((s) => ({ isSidebarOpen: !s.isSidebarOpen })),
    setSidebarTab: (sidebarTab) => set({ sidebarTab }),

    setProjectPath: async (path) => {
      const defaultEnv = [createKvRow('base_url', 'http://127.0.0.1:8000', true)];
      if (!path) {
        void get().disconnectWs();
        set({
          projectPath: '',
          collections: [],
          envVars: defaultEnv,
          response: null,
          errorMessage: null,
        });
        return;
      }
      // Reset workspace-scoped collections & env tokens immediately so previous project secrets never leak
      set({
        projectPath: path,
        collections: [],
        envVars: defaultEnv,
        response: null,
        errorMessage: null,
      });
      try {
        const data = await loadHttpWorkspaceDataIpc(path);
        if (get().projectPath !== path) return;
        set({
          collections: data.collections ?? [],
          envVars:
            data.envVars && data.envVars.length > 0
              ? data.envVars
              : defaultEnv,
        });
      } catch {
        // Ignore if file does not exist yet
      }
    },

    setMethod: (method) => set({ method }),

    setUrl: (url) =>
      set((state) => {
        const disabledParams = state.queryParams.filter((p) => !p.enabled);
        return {
          url,
          queryParams: [...parseQueryParamsFromUrl(url), ...disabledParams],
          pathVariables: syncPathVarsMap(url, state.pathVariables),
          errorMessage: null,
        };
      }),

    setActiveRequestTab: (tab) => set({ activeRequestTab: tab }),
    setActiveResponseTab: (tab) => set({ activeResponseTab: tab }),

    addQueryParam: () =>
      set((state) => ({
        queryParams: [...state.queryParams, createKvRow('', '', true)],
      })),

    updateQueryParam: (id, patch) =>
      set((state) => {
        const nextParams = state.queryParams.map((r) =>
          r.id === id ? { ...r, ...patch } : r,
        );
        return {
          queryParams: nextParams,
          url: applyQueryParamsToUrl(state.url, nextParams),
        };
      }),

    removeQueryParam: (id) =>
      set((state) => {
        const nextParams = state.queryParams.filter((r) => r.id !== id);
        return {
          queryParams: nextParams,
          url: applyQueryParamsToUrl(state.url, nextParams),
        };
      }),

    setPathVariable: (name, value) =>
      set((state) => ({
        pathVariables: { ...state.pathVariables, [name]: value },
      })),

    addHeader: () =>
      set((state) => ({
        headers: [...state.headers, createKvRow('', '', true)],
      })),

    updateHeader: (id, patch) =>
      set((state) => ({
        headers: state.headers.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      })),

    removeHeader: (id) =>
      set((state) => ({
        headers: state.headers.filter((r) => r.id !== id),
      })),

    setBodyType: (bodyType) =>
      set((state) => {
        let nextHeaders = state.headers;
        if (bodyType === 'json') {
          const hasContentType = state.headers.some(
            (h) => h.key.trim().toLowerCase() === 'content-type',
          );
          if (!hasContentType) {
            nextHeaders = [
              ...state.headers,
              createKvRow('Content-Type', 'application/json', true),
            ];
          }
        } else {
          // Remove stale application/json Content-Type when switching to Form-Data or None
          nextHeaders = state.headers.filter(
            (h) =>
              !(
                h.key.trim().toLowerCase() === 'content-type' &&
                h.value.trim().toLowerCase() === 'application/json'
              ),
          );
        }
        return { bodyType, headers: nextHeaders };
      }),

    setJsonBody: (jsonBody) => set({ jsonBody }),

    addFormField: () =>
      set((state) => ({
        formFields: [...state.formFields, createKvRow('', '', true)],
      })),

    updateFormField: (id, patch) =>
      set((state) => ({
        formFields: state.formFields.map((r) =>
          r.id === id ? { ...r, ...patch } : r,
        ),
      })),

    removeFormField: (id) =>
      set((state) => ({
        formFields: state.formFields.filter((r) => r.id !== id),
      })),

    saveCurrentToCollection: async (name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const state = get();
      const entry: SavedHttpRequest = {
        id: `req-${Date.now()}`,
        name: trimmed,
        method: state.method,
        url: state.url,
        headers: state.headers,
        bodyType: state.bodyType,
        jsonBody: state.jsonBody,
        formFields: state.formFields,
        updatedAt: Date.now(),
      };
      set((s) => ({
        collections: [entry, ...s.collections],
        isSidebarOpen: true,
        sidebarTab: 'collections',
      }));
      await persistWorkspaceData();
      showToast(`Request "${trimmed}" disimpan ke koleksi`);
    },

    loadFromCollection: (item) => {
      set({
        mode: 'http',
        method: item.method,
        url: item.url,
        queryParams: parseQueryParamsFromUrl(item.url),
        pathVariables: syncPathVarsMap(item.url, {}),
        headers:
          item.headers.length > 0
            ? item.headers
            : [createKvRow('Accept', 'application/json', true)],
        bodyType: item.bodyType,
        jsonBody: item.jsonBody || '{\n  \n}',
        formFields:
          item.formFields.length > 0
            ? item.formFields
            : [createKvRow('', '', true)],
        errorMessage: null,
      });
      showToast(`Memuat "${item.name}"`);
    },

    deleteFromCollection: async (id) => {
      set((s) => ({
        collections: s.collections.filter((c) => c.id !== id),
      }));
      await persistWorkspaceData();
    },

    addEnvVar: () => {
      set((s) => ({ envVars: [...s.envVars, createKvRow('', '', true)] }));
      void persistWorkspaceData();
    },

    updateEnvVar: (id, patch) => {
      set((s) => ({
        envVars: s.envVars.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      }));
      void persistWorkspaceData();
    },

    removeEnvVar: (id) => {
      set((s) => ({
        envVars: s.envVars.filter((r) => r.id !== id),
      }));
      void persistWorkspaceData();
    },

    importCurl: (curlCommand) => {
      const parsed = parseCurlCommand(curlCommand);
      if (!parsed) {
        set({ errorMessage: 'Perintah cURL tidak valid atau URL tidak ditemukan.' });
        return false;
      }
      const nextHeaders =
        parsed.headers.length > 0
          ? parsed.headers.map((h) => createKvRow(h.key, h.value, true))
          : [createKvRow('Accept', 'application/json', true)];
      set({
        mode: 'http',
        method: parsed.method,
        url: parsed.url,
        queryParams: parseQueryParamsFromUrl(parsed.url),
        pathVariables: syncPathVarsMap(parsed.url, {}),
        headers: nextHeaders,
        bodyType: parsed.bodyType,
        jsonBody: parsed.jsonBody || '{\n  \n}',
        errorMessage: null,
      });
      showToast('Perintah cURL berhasil diimpor');
      return true;
    },

    sendRequest: async () => {
      const state = get();
      if (state.isSending) return;

      const envResolvedUrl = interpolateEnvVars(state.url.trim(), state.envVars);
      const envResolvedPathVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(state.pathVariables)) {
        envResolvedPathVars[k] = interpolateEnvVars(v, state.envVars);
      }
      const finalUrl = substitutePathVariables(envResolvedUrl, envResolvedPathVars);

      if (!finalUrl) {
        set({ errorMessage: 'URL tidak boleh kosong.' });
        return;
      }

      set({ isSending: true, errorMessage: null });

      try {
        const response = await sendHttpRequestIpc({
          method: state.method,
          url: finalUrl,
          headers: state.headers
            .filter((h) => h.enabled && h.key.trim().length > 0)
            .map((h) => ({
              key: interpolateEnvVars(h.key.trim(), state.envVars),
              value: interpolateEnvVars(h.value, state.envVars),
            })),
          bodyType: state.bodyType,
          rawBody:
            state.bodyType === 'json'
              ? interpolateEnvVars(state.jsonBody, state.envVars)
              : '',
          formFields:
            state.bodyType === 'form-data'
              ? state.formFields
                  .filter((f) => f.enabled && f.key.trim().length > 0)
                  .map((f) => ({
                    key: interpolateEnvVars(f.key.trim(), state.envVars),
                    value: interpolateEnvVars(f.value, state.envVars),
                  }))
              : [],
        });

        set({ response, isSending: false, errorMessage: null });
      } catch (err) {
        set({
          isSending: false,
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    },

    copyResponseBody: async () => {
      const body = get().response?.body;
      if (!body) return false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(body);
        }
        showToast('Response disalin ke clipboard');
        return true;
      } catch {
        return false;
      }
    },

    // WebSocket Tester actions
    setWsUrl: (wsUrl) => set({ wsUrl, errorMessage: null }),
    setWsInput: (wsInput) => set({ wsInput }),

    connectWs: async () => {
      const state = get();
      const resolvedUrl = interpolateEnvVars(state.wsUrl.trim(), state.envVars);
      if (!resolvedUrl) {
        set({ errorMessage: 'URL WebSocket tidak boleh kosong.' });
        return;
      }
      set({ wsStatus: 'connecting', errorMessage: null });
      try {
        await wsConnectIpc(resolvedUrl);
        set({ wsStatus: 'connected' });
      } catch (err) {
        set({
          wsStatus: 'disconnected',
          errorMessage: err instanceof Error ? err.message : String(err),
        });
      }
    },

    disconnectWs: async () => {
      try {
        await wsDisconnectIpc();
      } catch {
        // Ignore
      }
      set({ wsStatus: 'disconnected' });
    },

    sendWsMessage: async () => {
      const state = get();
      const text = state.wsInput;
      if (state.wsStatus !== 'connected' || !text.trim()) return;
      set({ wsInput: '' });
      try {
        await wsSendIpc(text);
        set((s) => ({
          wsMessages: [
            ...s.wsMessages,
            {
              id: nextWsId(),
              direction: 'out' as const,
              text,
              timestamp: Date.now(),
            },
          ].slice(-500),
        }));
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      }
    },

    clearWsMessages: () => set({ wsMessages: [] }),

    handleWsStatusEvent: (status, message) =>
      set((s) => ({
        wsStatus: status,
        wsMessages: message
          ? [
              ...s.wsMessages,
              {
                id: nextWsId(),
                direction: 'system' as const,
                text: message,
                timestamp: Date.now(),
              },
            ].slice(-500)
          : s.wsMessages,
      })),

    handleWsMessageEvent: (direction, text, timestamp) =>
      set((s) => ({
        wsMessages: [
          ...s.wsMessages,
          { id: nextWsId(), direction, text, timestamp },
        ].slice(-500),
      })),
  };
});
