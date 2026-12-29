import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input } from '@/components/ui';
import {
  getDicebearAvatarUrl,
  useIdentityStore,
} from '../store/identity-store';
import styles from './IdentityDialog.module.scss';

function IdentityDialogForm({
  initialName,
  isCancellable,
}: {
  initialName: string;
  isCancellable: boolean;
}) {
  const closeDialog = useIdentityStore((s) => s.closeDialog);
  const saveIdentity = useIdentityStore((s) => s.saveIdentity);

  const [displayName, setDisplayName] = useState(initialName);

  useEffect(() => {
    if (!isCancellable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDialog();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isCancellable, closeDialog]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveIdentity(displayName);
  };

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onClick={() => {
        if (isCancellable) closeDialog();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={isCancellable ? 'Ubah Profil' : 'Selamat Datang di RPL Studio!'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.headerRow}>
          <img
            src={getDicebearAvatarUrl(displayName || initialName || '🐼')}
            alt="Avatar preview"
            className={styles.avatarPreview}
          />
          <div>
            <h2 className={styles.title}>
              {isCancellable ? 'Ubah Profil' : 'Selamat Datang di RPL Studio!'}
            </h2>
            <p className={styles.subtitle}>
              {isCancellable
                ? 'Pilih avatar dan nama baru Anda.'
                : 'Sebelum memulai, mari buat profil Anda agar teman-teman mengenali Anda di Chat Room lokal.'}
            </p>
          </div>
        </div>

        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.label} htmlFor="identity-display-name">
            Nama Tampilan:
          </label>
          <Input
            id="identity-display-name"
            autoFocus
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Masukkan nama Anda..."
          />

          <div className={styles.actions}>
            {isCancellable ? (
              <Button variant="ghost" size="sm" onClick={closeDialog}>
                Batal
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={!displayName.trim()}
            >
              Simpan &amp; Lanjutkan
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function IdentityDialog() {
  const isDialogOpen = useIdentityStore((s) => s.isDialogOpen);
  const isCancellable = useIdentityStore((s) => s.isCancellable);
  const name = useIdentityStore((s) => s.name);

  if (!isDialogOpen) return null;

  return (
    <IdentityDialogForm
      key={`${isCancellable}-${name}`}
      initialName={name}
      isCancellable={isCancellable}
    />
  );
}
