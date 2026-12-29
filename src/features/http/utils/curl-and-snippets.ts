import type {
  HttpBodyType,
  HttpMethod,
  KeyValueRow,
} from '../types/http.types';

export type SnippetLanguage = 'rakoda' | 'javascript' | 'php';

export interface ParsedCurlRequest {
  method: HttpMethod;
  url: string;
  headers: Array<{ key: string; value: string }>;
  bodyType: HttpBodyType;
  jsonBody: string;
}

export interface SnippetRequestInput {
  method: HttpMethod;
  url: string;
  headers: Array<{ key: string; value: string }>;
  bodyType: HttpBodyType;
  jsonBody: string;
  formFields: Array<{ key: string; value: string }>;
}

/**
 * Replaces `{{varName}}` placeholders with enabled environment variables.
 */
export function interpolateEnvVars(
  input: string,
  envVars: KeyValueRow[],
): string {
  if (!input || !input.includes('{{')) return input;
  const map = new Map<string, string>();
  for (const row of envVars) {
    if (row.enabled && row.key.trim()) {
      map.set(row.key.trim(), row.value);
    }
  }
  return input.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (full, name: string) =>
    map.has(name) ? (map.get(name) ?? '') : full,
  );
}

function tokenizeShell(command: string): string[] {
  const cleaned = command.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let cur = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cleaned.length) {
        cur += cleaned[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
    } else if (ch === '\\' && i + 1 < cleaned.length) {
      cur += cleaned[i + 1];
      i += 1;
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

const VALID_METHODS = new Set<HttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

/**
 * Parses a standard `curl` CLI command into HTTP Client fields.
 */
export function parseCurlCommand(curlText: string): ParsedCurlRequest | null {
  const tokens = tokenizeShell(curlText);
  if (tokens.length === 0) return null;

  let startIdx = 0;
  if (tokens[0]?.toLowerCase() === 'curl') {
    startIdx = 1;
  }

  let method: HttpMethod | null = null;
  let url = '';
  const headers: Array<{ key: string; value: string }> = [];
  const dataParts: string[] = [];
  const skippedValueFlags = new Set([
    '-e',
    '--referer',
    '-x',
    '--proxy',
    '-u',
    '--user',
    '-A',
    '--user-agent',
    '-b',
    '--cookie',
    '-o',
    '--output',
    '-m',
    '--max-time',
    '--connect-timeout',
    '--resolve',
  ]);

  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok === '-X' || tok === '--request') {
      const m = (tokens[i + 1] ?? '').toUpperCase() as HttpMethod;
      if (VALID_METHODS.has(m)) method = m;
      i += 1;
    } else if (tok === '-H' || tok === '--header') {
      const raw = tokens[i + 1] ?? '';
      const colonIdx = raw.indexOf(':');
      if (colonIdx > 0) {
        headers.push({
          key: raw.slice(0, colonIdx).trim(),
          value: raw.slice(colonIdx + 1).trim(),
        });
      }
      i += 1;
    } else if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--data-urlencode'
    ) {
      dataParts.push(tokens[i + 1] ?? '');
      i += 1;
    } else if (tok === '--url') {
      url = tokens[i + 1] ?? '';
      i += 1;
    } else if (skippedValueFlags.has(tok)) {
      i += 1;
    } else if (!url && (tok.startsWith('http://') || tok.startsWith('https://'))) {
      url = tok;
    }
  }

  const bodyData = dataParts.length > 1 ? dataParts.join('&') : (dataParts[0] ?? '');

  if (!url) return null;

  const resolvedMethod: HttpMethod = method ?? (bodyData ? 'POST' : 'GET');
  let formattedBody = bodyData;
  if (bodyData) {
    try {
      formattedBody = JSON.stringify(JSON.parse(bodyData), null, 2);
    } catch {
      formattedBody = bodyData;
    }
  }

  return {
    method: resolvedMethod,
    url,
    headers,
    bodyType: bodyData ? 'json' : 'none',
    jsonBody: formattedBody,
  };
}

function escapeSingleQuote(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function escapeDoubleQuote(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function generateCodeSnippet(
  lang: SnippetLanguage,
  req: SnippetRequestInput,
): string {
  const activeHeaders = req.headers.filter((h) => h.key.trim().length > 0);

  if (lang === 'rakoda') {
    const lines: string[] = [
      `// Request ${req.method} menggunakan modul web Rakoda`,
      `buat url = "${escapeDoubleQuote(req.url)}"`,
    ];
    if (req.bodyType === 'json' && req.jsonBody.trim()) {
      lines.push(`buat payload = ${req.jsonBody.trim()}`);
      lines.push(`buat respon = web.kirim(url, payload)`);
    } else if (req.method === 'GET') {
      lines.push(`buat respon = web.ambil(url)`);
    } else {
      lines.push(`buat respon = web.kirim(url, {})`);
    }
    lines.push(`cetak(respon)`);
    return lines.join('\n');
  }

  if (lang === 'javascript') {
    const headersObj: Record<string, string> = {};
    for (const h of activeHeaders) {
      headersObj[h.key] = h.value;
    }
    const opts: string[] = [`  method: '${req.method}',`];
    if (Object.keys(headersObj).length > 0) {
      opts.push(
        `  headers: ${JSON.stringify(headersObj, null, 2).replace(/\n/g, '\n  ')},`,
      );
    }
    if (req.bodyType === 'json' && req.jsonBody.trim()) {
      opts.push(`  body: JSON.stringify(${req.jsonBody.trim()}),`);
    } else if (req.bodyType === 'form-data') {
      const pairs = req.formFields
        .filter((f) => f.key.trim().length > 0)
        .map((f) => [f.key, f.value]);
      opts.push(`  body: new URLSearchParams(${JSON.stringify(pairs)}),`);
    }
    return [
      `const response = await fetch('${escapeSingleQuote(req.url)}', {`,
      ...opts,
      `});`,
      `const data = await response.json();`,
      `console.log(data);`,
    ].join('\n');
  }

  // PHP cURL snippet
  const phpLines: string[] = [
    `<?php`,
    `$ch = curl_init('${escapeSingleQuote(req.url)}');`,
    `curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);`,
    `curl_setopt($ch, CURLOPT_CUSTOMREQUEST, '${req.method}');`,
  ];
  if (activeHeaders.length > 0) {
    const hdrList = activeHeaders
      .map((h) => `'${escapeSingleQuote(`${h.key}: ${h.value}`)}'`)
      .join(', ');
    phpLines.push(`curl_setopt($ch, CURLOPT_HTTPHEADER, [${hdrList}]);`);
  }
  if (req.bodyType === 'json' && req.jsonBody.trim()) {
    phpLines.push(
      `curl_setopt($ch, CURLOPT_POSTFIELDS, '${escapeSingleQuote(req.jsonBody.trim())}');`,
    );
  } else if (req.bodyType === 'form-data') {
    const queryParts = req.formFields
      .filter((f) => f.key.trim().length > 0)
      .map((f) => `'${escapeSingleQuote(f.key)}' => '${escapeSingleQuote(f.value)}'`)
      .join(', ');
    phpLines.push(`curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query([${queryParts}]));`);
  }
  phpLines.push(`$response = curl_exec($ch);`);
  phpLines.push(`curl_close($ch);`);
  phpLines.push(`echo $response;`);
  return phpLines.join('\n');
}
