import { useState, type FormEvent } from 'react';
import { Globe, ServerCog, Square } from 'lucide-react';
import { Button, Input, Modal } from '@/components/ui';
import { useBrowserStore } from '../store/browser-store';
import styles from './ServerTitleBarActions.module.scss';

function PortDialogBody({
  initialPort,
  onSave,
  onCancel,
}: {
  initialPort: number;
  onSave: (port: number) => void;
  onCancel: () => void;
}) {
  const [portInput, setPortInput] = useState(String(initialPort));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number(portInput);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
      onSave(parsed);
    }
  };

  return (
    <form className={styles.portForm} onSubmit={handleSubmit}>
      <label className={styles.portLabel} htmlFor="local-server-port">
        Port Local Web Server (1–65535):
      </label>
      <Input
        id="local-server-port"
        type="number"
        min={1}
        max={65535}
        autoFocus
        value={portInput}
        onChange={(e) => setPortInput(e.target.value)}
      />
      <div className={styles.portActions}>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Batal
        </Button>
        <Button type="submit" variant="primary" size="sm">
          Simpan Port
        </Button>
      </div>
    </form>
  );
}

export function ServerTitleBarActions() {
  const workspaceRoot = useBrowserStore((s) => s.workspaceRoot);
  const activeEditorFile = useBrowserStore((s) => s.activeEditorFile);
  const detectedProjectType = useBrowserStore((s) => s.detectedProjectType);
  const preferredPort = useBrowserStore((s) => s.preferredPort);
  const isPortDialogOpen = useBrowserStore((s) => s.isPortDialogOpen);
  const serverStatus = useBrowserStore((s) => s.serverStatus);
  const isServerBusy = useBrowserStore((s) => s.isServerBusy);

  const openPortDialog = useBrowserStore((s) => s.openPortDialog);
  const closePortDialog = useBrowserStore((s) => s.closePortDialog);
  const setPreferredPort = useBrowserStore((s) => s.setPreferredPort);
  const startLocalServer = useBrowserStore((s) => s.startLocalServer);
  const stopLocalServer = useBrowserStore((s) => s.stopLocalServer);

  const isWebContext =
    detectedProjectType !== 'none' ||
    Boolean(activeEditorFile?.toLowerCase().endsWith('.html')) ||
    Boolean(activeEditorFile?.toLowerCase().endsWith('.htm')) ||
    Boolean(activeEditorFile?.toLowerCase().endsWith('.php')) ||
    serverStatus.isRunning;

  const isMobilePlatform =
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent);

  if (!workspaceRoot || !isWebContext) return null;

  return (
    <>
      <div className={styles.actions}>
        {!serverStatus.isRunning ? (
          <>
            <button
              type="button"
              className={styles.iconBtn}
              title={`Atur Port Server (saat ini: ${preferredPort})`}
              aria-label="Atur Port Server"
              onClick={openPortDialog}
            >
              <ServerCog size={14} />
            </button>
            {!isMobilePlatform ? (
              <button
                type="button"
                className={styles.startBtn}
                title="Jalankan Local Web Server"
                aria-label="Jalankan Web Server"
                disabled={isServerBusy}
                onClick={() => void startLocalServer()}
              >
                <Globe size={14} />
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            className={styles.stopBtn}
            title={`Hentikan Web Server (:${serverStatus.port ?? preferredPort})`}
            aria-label="Hentikan Web Server"
            disabled={isServerBusy}
            onClick={() => void stopLocalServer()}
          >
            <Square size={12} />
            <span className={styles.portTag}>:{serverStatus.port}</span>
          </button>
        )}
      </div>

      <Modal
        open={isPortDialogOpen}
        title="Atur Port Server"
        onClose={closePortDialog}
      >
        <PortDialogBody
          key={preferredPort}
          initialPort={preferredPort}
          onSave={(port) => {
            setPreferredPort(port);
            closePortDialog();
          }}
          onCancel={closePortDialog}
        />
      </Modal>
    </>
  );
}
