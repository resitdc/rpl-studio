# Panduan Menambah Fitur Baru (`docs/FEATURE_GUIDE.md`)

Ikuti panduan ini setiap kali ingin menambahkan fitur baru (`explorer`, `editor`, `terminal`, `classroom`, `database`, `http`, dll.) agar kode tetap rapi dan 100% terisolasi.

---

## 1. Struktur Folder Fitur Frontend

Buat folder baru di `src/features/<nama-fitur>/`:

```text
src/features/<nama-fitur>/
├── index.tsx                 # WAJIB: Satu-satunya entry point publik (export FeatureModule)
├── components/               # Komponen React + *.module.scss (NO inline style)
├── store/                    # Zustand store khusus fitur ini (kebab-case: <nama>-store.ts)
├── services/                 # Wrapper pemanggilan IPC (@/core/ipc)
└── types/                    # TypeScript interfaces/types lokal fitur
```

### Contoh `src/features/explorer/index.tsx`

```tsx
import { FolderTree } from 'lucide-react';
import type { FeatureModule } from '@/core/registry';
import { ExplorerSidebar } from './components/ExplorerSidebar';

export const explorerFeature: FeatureModule = {
  id: 'explorer',
  name: 'File Explorer',
  sidebarViews: [
    {
      id: 'explorer.tree',
      title: 'Explorer',
      icon: <FolderTree size={18} />,
      order: 10,
      component: ExplorerSidebar,
    },
  ],
};
```

Lalu daftarkan di **satu-satunya tempat**: `src/app/bootstrap.ts`:

```ts
import { explorerFeature } from '@/features/explorer';

const enabledFeatures = [welcomeFeature, explorerFeature];
```

---

## 2. Backend Rust (`src-tauri/`)

1. Buat `src-tauri/src/features/<nama_fitur>/` (`mod.rs`, `models.rs`, `service.rs`, `commands.rs`).
2. Ekspos di `src-tauri/src/features/mod.rs` dan daftarkan di `src-tauri/src/lib.rs`.
3. Gunakan prefix `<nama_fitur>_<aksi>` dan kembalikan `AppResult<T>`.
4. Guard fitur khusus desktop dengan `#[cfg(desktop)]` dan fallback `Err(AppError::NotSupported(...))` pada `#[cfg(mobile)]`.

---

## 3. Komunikasi Antar Fitur

- **Jangan pernah** import dari `src/features/<fitur-lain>/`.
- Tambah kontrak event di `StudioEventMap` (`src/core/events/eventBus.ts`), lalu gunakan `eventBus.emit(...)` dan `eventBus.on(...)`, atau `commandRegistry.execute(...)`.

---

## 4. Verifikasi Wajib

```bash
pnpm check-types
pnpm lint
pnpm test
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```
