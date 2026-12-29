import type { KeyValueRow } from '../types/http.types';

let rowCounter = 0;
export function createKvRow(key = '', value = '', enabled = true): KeyValueRow {
  rowCounter += 1;
  return { id: `kv-${rowCounter}`, enabled, key, value };
}

/** Splits URL into `[baseWithoutQuery, queryString]`. */
function splitUrlQuery(url: string): [string, string] {
  const qIdx = url.indexOf('?');
  if (qIdx === -1) return [url, ''];
  return [url.slice(0, qIdx), url.slice(qIdx + 1)];
}

export function parseQueryParamsFromUrl(url: string): KeyValueRow[] {
  const [, query] = splitUrlQuery(url);
  if (!query) return [];
  const rows: KeyValueRow[] = [];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKey = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawVal = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    try {
      rows.push(createKvRow(decodeURIComponent(rawKey), decodeURIComponent(rawVal), true));
    } catch {
      rows.push(createKvRow(rawKey, rawVal, true));
    }
  }
  return rows;
}

function encodeQuerySegmentPreservingEnv(raw: string): string {
  // Keep `{{var}}` environment placeholders unencoded so send-time interpolation works.
  return raw
    .split(/(\{\{[^{}]+\}\})/g)
    .map((part) => (/^\{\{[^{}]+\}\}$/.test(part) ? part : encodeURIComponent(part)))
    .join('');
}

export function applyQueryParamsToUrl(
  url: string,
  params: KeyValueRow[],
): string {
  const [base] = splitUrlQuery(url);
  const active = params.filter((p) => p.enabled && p.key.trim().length > 0);
  if (active.length === 0) return base;
  const qs = active
    .map(
      (p) =>
        `${encodeQuerySegmentPreservingEnv(p.key.trim())}=${encodeQuerySegmentPreservingEnv(p.value)}`,
    )
    .join('&');
  return `${base}?${qs}`;
}

/**
 * Extracts `:param` variables ONLY from the URL pathname (strictly after host:port),
 * preventing port numbers like `http://127.0.0.1:8080/users/:id` from matching `:8080`.
 */
export function extractPathVariableNames(url: string): string[] {
  const [base] = splitUrlQuery(url);
  const withoutScheme = base.replace(/^https?:\/\//i, '');
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx === -1) return [];
  const pathname = withoutScheme.slice(slashIdx);

  const names: string[] = [];
  const regex = /\/:([a-zA-Z_][a-zA-Z0-9_]*)/g;
  let match = regex.exec(pathname);
  while (match) {
    const name = match[1];
    if (name && !names.includes(name)) {
      names.push(name);
    }
    match = regex.exec(pathname);
  }
  return names;
}

export function substitutePathVariables(
  url: string,
  values: Record<string, string>,
): string {
  const [base, query] = splitUrlQuery(url);
  const schemeMatch = /^(https?:\/\/)/i.exec(base);
  const scheme = schemeMatch?.[1] ?? '';
  const rest = base.slice(scheme.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx === -1) return url;

  const hostPart = rest.slice(0, slashIdx);
  const pathPart = rest.slice(slashIdx).replace(
    /\/:([a-zA-Z_][a-zA-Z0-9_]*)/g,
    (full, name: string) => {
      const val = values[name];
      return val !== undefined && val !== '' ? `/${encodeURIComponent(val)}` : full;
    },
  );

  return query ? `${scheme}${hostPart}${pathPart}?${query}` : `${scheme}${hostPart}${pathPart}`;
}

export type JsonTokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'plain';

export interface JsonToken {
  kind: JsonTokenKind;
  text: string;
}

const JSON_TOKEN_REGEX =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

export function tokenizeJson(text: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  let lastIndex = 0;
  JSON_TOKEN_REGEX.lastIndex = 0;
  let match = JSON_TOKEN_REGEX.exec(text);

  while (match) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    let kind: JsonTokenKind = 'number';
    if (raw.startsWith('"')) {
      kind = raw.endsWith(':') ? 'key' : 'string';
    } else if (raw === 'true' || raw === 'false') {
      kind = 'boolean';
    } else if (raw === 'null') {
      kind = 'null';
    }
    tokens.push({ kind, text: raw });
    lastIndex = match.index + raw.length;
    match = JSON_TOKEN_REGEX.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push({ kind: 'plain', text: text.slice(lastIndex) });
  }
  return tokens;
}

export function formatResponseSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
