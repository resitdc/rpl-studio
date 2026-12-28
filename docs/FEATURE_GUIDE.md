# Panduan Menambah Fitur Baru (`docs/FEATURE_GUIDE.md`)

Ikuti panduan ini setiap kali ingin menambahkan fitur baru (misalnya `explorer`, `editor`, `terminal`, `classroom`, `database`, atau `http`) agar kode tetap rapi dan 100% terisolasi.

---

## 1. Struktur Folder Fitur Frontend

Buat folder baru di `src/features/<nama-fitur>/`:

```text
src/features/<nama-fitur>/
├── index.tsx                 # WAJIB: Satu-satunya entry point publik (export FeatureModule)
├── components/               # Komponen React + *.module.scss
├── store/                    # Zustand store khusus fitur ini
├── services/                 # Wrapper pemanggilan IPC (@core/ipc)
└── types/                    # TypeScript interfaces/types lokal fitur
```

### Contoh `src/features/explorer/index.tsx`

```tsx
import { FolderTree } from 'lucide-react';
import type { FeatureModule } from '@core/registry';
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
  commands: [
    {
      id: 'explorer.refresh',
      title: 'Refresh Explorer',
      category: 'Explorer',
      handler: () => {
        // panggil store lokal fitur ini
      },
    },
  ],
};
```

Lalu daftarkan di **satu-satunya tempat**: `src/app/bootstrap.ts`:

```ts
import { explorerFeature } from '@features/explorer';

const enabledFeatures = [welcomeFeature, explorerFeature];
```

---

## 2. Jika Fitur Membutuhkan Backend Rust (`src-tauri/`)

1. Buat folder `src-tauri/src/features/<nama_fitur>/`:
   - `mod.rs`
   - `models.rs` (DTO dengan `#[serde(rename_all = "camelCase")]`)
   - `service.rs` (logika bisnis murni, kembalikan `AppResult<T>`)
   - `commands.rs` (fungsi `#[tauri::command]` dengan prefix `<nama_fitur>_<aksi>`)
2. Ekspos modul di `src-tauri/src/features/mod.rs`.
3. Daftarkan command-nya di `tauri::generate_handler![...]` pada `src-tauri/src/lib.rs`.
4. Jika command hanya berlaku di Desktop (mis. PTY), beri guard `#[cfg(desktop)]` dan fallback `Err(AppError::NotSupported(...))` di `#[cfg(mobile)]`.

---

## 3. Jika Fitur Perlu Berkomunikasi Dengan Fitur Lain

1. **Jangan pernah mengimpor file dari `src/features/<fitur-lain>/`!**
2. Tambahkan kontrak event baru di `StudioEventMap` pada `src/core/events/eventBus.ts`.
3. Fitur pengirim memanggil `eventBus.emit('nama:event', payload)`.
4. Fitur penerima berlangganan di `onInit` (atau `useEffect`) dengan `eventBus.on('nama:event', handler)` dan membersihkan listener di `onDispose`.

---

## 4. Verifikasi Wajib

```bash
pnpm typecheck
pnpm lint
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```
