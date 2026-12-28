import { useState, type FormEvent } from 'react';
import { Button, Input, Modal } from '@/components/ui';
import { useExplorerStore } from '../store/explorer-store';
import type { ExplorerDialogState } from '../types/explorer.types';
import styles from './ExplorerDialog.module.scss';

type ActiveDialog = Exclude<ExplorerDialogState, null>;

function ExplorerDialogContent({ dialog }: { dialog: ActiveDialog }) {
  const errorMessage = useExplorerStore((s) => s.errorMessage);
  const closeDialog = useExplorerStore((s) => s.closeDialog);
  const submitCreateFile = useExplorerStore((s) => s.submitCreateFile);
  const submitCreateDir = useExplorerStore((s) => s.submitCreateDir);
  const submitRename = useExplorerStore((s) => s.submitRename);
  const submitDelete = useExplorerStore((s) => s.submitDelete);

  const [value, setValue] = useState(() =>
    dialog.kind === 'rename' ? dialog.entry.name : '',
  );
  const [submitting, setSubmitting] = useState(false);

  const title =
    dialog.kind === 'create-file'
      ? 'File Baru'
      : dialog.kind === 'create-dir'
        ? 'Folder Baru'
        : dialog.kind === 'rename'
          ? 'Rename'
          : 'Hapus';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (dialog.kind === 'create-file') {
        await submitCreateFile(dialog.parentPath, value);
      } else if (dialog.kind === 'create-dir') {
        await submitCreateDir(dialog.parentPath, value);
      } else if (dialog.kind === 'rename') {
        await submitRename(dialog.entry.path, value);
      } else if (dialog.kind === 'delete') {
        await submitDelete(dialog.entry.path);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={title}
      onClose={closeDialog}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={closeDialog} disabled={submitting}>
            Batal
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={submitting || (dialog.kind !== 'delete' && !value.trim())}
            onClick={(e) => void handleSubmit(e)}
          >
            {dialog.kind === 'delete'
              ? 'Hapus'
              : dialog.kind === 'rename'
                ? 'Rename'
                : 'Buat'}
          </Button>
        </>
      }
    >
      <form className={styles.form} onSubmit={(e) => void handleSubmit(e)}>
        {dialog.kind === 'delete' ? (
          <p className={styles.confirmText}>
            Hapus <strong className={styles.highlight}>{dialog.entry.name}</strong>?
            {dialog.entry.isDir ? ' Semua isi di dalam folder ini akan ikut terhapus.' : ''}
          </p>
        ) : (
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={
              dialog.kind === 'create-file'
                ? 'contoh: main.rpl'
                : dialog.kind === 'create-dir'
                  ? 'contoh: src'
                  : 'Nama baru'
            }
            hasError={Boolean(errorMessage)}
          />
        )}
        {errorMessage ? <p className={styles.errorText}>{errorMessage}</p> : null}
      </form>
    </Modal>
  );
}

export function ExplorerDialog() {
  const dialog = useExplorerStore((s) => s.dialog);
  if (!dialog) return null;

  const dialogKey =
    dialog.kind === 'create-file' || dialog.kind === 'create-dir'
      ? `${dialog.kind}:${dialog.parentPath}`
      : `${dialog.kind}:${dialog.entry.path}`;

  return <ExplorerDialogContent key={dialogKey} dialog={dialog} />;
}
