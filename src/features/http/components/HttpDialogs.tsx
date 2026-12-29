import { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { cn } from '@/utils/cn';
import { useHttpStore } from '../store/http-store';
import {
  generateCodeSnippet,
  interpolateEnvVars,
  type SnippetLanguage,
} from '../utils/curl-and-snippets';
import { substitutePathVariables } from '../utils/url-params';
import styles from './HttpWorkspace.module.scss';

function SaveCollectionModalBody({ onClose }: { onClose: () => void }) {
  const url = useHttpStore((s) => s.url);
  const method = useHttpStore((s) => s.method);
  const saveCurrentToCollection = useHttpStore((s) => s.saveCurrentToCollection);

  const [name, setName] = useState(`${method} ${url.split('/').pop() || 'Request'}`);

  const handleSave = async () => {
    if (!name.trim()) return;
    await saveCurrentToCollection(name.trim());
    onClose();
  };

  return (
    <Modal
      open
      title="Simpan Request ke Koleksi"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!name.trim()}
            onClick={() => void handleSave()}
          >
            Simpan
          </Button>
        </>
      }
    >
      <div className={styles.modalBody}>
        <label className={styles.modalLabel} htmlFor="http-save-name">
          Nama Request
        </label>
        <input
          id="http-save-name"
          type="text"
          className={styles.kvInput}
          placeholder="Mis. Ambil Daftar Siswa"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
    </Modal>
  );
}

export function SaveCollectionModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return <SaveCollectionModalBody onClose={onClose} />;
}

export function ImportCurlModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const importCurl = useHttpStore((s) => s.importCurl);
  const [curlText, setCurlText] = useState('');

  if (!open) return null;

  const handleImport = () => {
    if (importCurl(curlText)) {
      setCurlText('');
      onClose();
    }
  };

  return (
    <Modal
      open
      title="Import dari cURL"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!curlText.trim()}
            onClick={handleImport}
          >
            Import
          </Button>
        </>
      }
    >
      <div className={styles.modalBody}>
        <label className={styles.modalLabel} htmlFor="http-curl-input">
          Tempel perintah cURL di bawah ini:
        </label>
        <textarea
          id="http-curl-input"
          className={styles.curlTextarea}
          placeholder={`curl -X POST https://api.example.com/users -H "Content-Type: application/json" -d '{"name":"Budi"}'`}
          spellCheck={false}
          value={curlText}
          onChange={(e) => setCurlText(e.target.value)}
        />
      </div>
    </Modal>
  );
}

export function CodeSnippetModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const method = useHttpStore((s) => s.method);
  const url = useHttpStore((s) => s.url);
  const pathVariables = useHttpStore((s) => s.pathVariables);
  const headers = useHttpStore((s) => s.headers);
  const bodyType = useHttpStore((s) => s.bodyType);
  const jsonBody = useHttpStore((s) => s.jsonBody);
  const formFields = useHttpStore((s) => s.formFields);
  const envVars = useHttpStore((s) => s.envVars);

  const [lang, setLang] = useState<SnippetLanguage>('rakoda');
  const [copied, setCopied] = useState(false);

  const code = useMemo(() => {
    if (!open) return '';
    const resolvedPathVars: Record<string, string> = {};
    for (const [k, v] of Object.entries(pathVariables)) {
      resolvedPathVars[k] = interpolateEnvVars(v, envVars);
    }
    const resolvedUrl = substitutePathVariables(
      interpolateEnvVars(url.trim(), envVars),
      resolvedPathVars,
    );
    return generateCodeSnippet(lang, {
      method,
      url: resolvedUrl,
      headers: headers
        .filter((h) => h.enabled && h.key.trim())
        .map((h) => ({
          key: interpolateEnvVars(h.key.trim(), envVars),
          value: interpolateEnvVars(h.value, envVars),
        })),
      bodyType,
      jsonBody: interpolateEnvVars(jsonBody, envVars),
      formFields: formFields
        .filter((f) => f.enabled && f.key.trim())
        .map((f) => ({
          key: interpolateEnvVars(f.key.trim(), envVars),
          value: interpolateEnvVars(f.value, envVars),
        })),
    });
  }, [open, lang, method, url, pathVariables, headers, bodyType, jsonBody, formFields, envVars]);

  if (!open) return null;

  const handleCopy = async () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Modal
      open
      title="Generate Kode Request"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Tutup
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Copy size={13} />}
            onClick={() => void handleCopy()}
          >
            {copied ? 'Tersalin!' : 'Salin Kode'}
          </Button>
        </>
      }
    >
      <div className={styles.modalBody}>
        <div className={styles.snippetTabs} role="tablist" aria-label="Bahasa Snippet">
          {(
            [
              { id: 'rakoda', label: 'Rakoda' },
              { id: 'javascript', label: 'JavaScript (fetch)' },
              { id: 'php', label: 'PHP (cURL)' },
            ] as Array<{ id: SnippetLanguage; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={lang === t.id}
              className={cn(
                styles.snippetTab,
                lang === t.id && styles.snippetTabActive,
              )}
              onClick={() => setLang(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <pre className={styles.snippetPre}>{code}</pre>
      </div>
    </Modal>
  );
}
