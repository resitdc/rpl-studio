import { create } from 'zustand';
import { sendHttpRequestIpc } from '../services/http-ipc';
import type { HttpState } from '../types/http.types';
import {
  applyQueryParamsToUrl,
  createKvRow,
  extractPathVariableNames,
  parseQueryParamsFromUrl,
  substitutePathVariables,
} from '../utils/url-params';

const DEFAULT_URL = 'https://jsonplaceholder.typicode.com/todos/1';

let toastTimer: ReturnType<typeof setTimeout> | null = null;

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

export const useHttpStore = create<HttpState>((set, get) => ({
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

  isSending: false,
  response: null,
  errorMessage: null,
  toastMessage: null,

  setMethod: (method) => set({ method }),

  setUrl: (url) =>
    set((state) => ({
      url,
      queryParams: parseQueryParamsFromUrl(url),
      pathVariables: syncPathVarsMap(url, state.pathVariables),
      errorMessage: null,
    })),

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

  sendRequest: async () => {
    const state = get();
    if (state.isSending) return;

    const finalUrl = substitutePathVariables(state.url.trim(), state.pathVariables);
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
          .map((h) => ({ key: h.key.trim(), value: h.value })),
        bodyType: state.bodyType,
        rawBody: state.bodyType === 'json' ? state.jsonBody : '',
        formFields:
          state.bodyType === 'form-data'
            ? state.formFields
                .filter((f) => f.enabled && f.key.trim().length > 0)
                .map((f) => ({ key: f.key.trim(), value: f.value }))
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
      set({ toastMessage: 'Response disalin ke clipboard' });
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        set({ toastMessage: null });
      }, 1800);
      return true;
    } catch {
      return false;
    }
  },
}));
