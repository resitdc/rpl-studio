# AGENTS.md — RPL Studio v2 (Tauri v2)

Panduan wajib untuk **AI Agent** dan **Developer** yang bekerja pada repositori **RPL Studio v2** (Tauri v2 + React + TypeScript + Vite + SCSS + Zustand + Rust).

Tujuan utama arsitektur ini: **Zero Cross-Feature Coupling**. Menambah, mengubah, atau menghapus satu fitur **TIDAK BOLEH** mematahkan atau memaksa perubahan pada fitur lain.

---

## 1. Tech Stack

- **Shell & Native Runtime:** Tauri v2 (Desktop: Windows, macOS, Linux + Mobile: Android)
- **Frontend:** React 19, TypeScript (strict), Vite, **SCSS Modules**, **Zustand**
- **Backend:** Rust (`src-tauri/`) dengan integrasi langsung ke crate `runtime` dari `resitdc/rakoda-programming-language`
- **Package Manager:** `pnpm` (jangan gunakan `npm` atau `yarn`)

---

## 2. Aturan Isolasi Modul (WAJIB DIPATUHI)

Arsitektur frontend dibagi menjadi 4 layer tegas dan **divalidasi otomatis oleh ESLint (`eslint-plugin-boundaries`)**:

| Layer | Lokasi | Boleh Import Dari | DILARANG Import Dari |
|---|---|---|---|
| **Shared** | `src/shared/` | `shared` saja | `core`, `features/*`, `app` |
| **Core** | `src/core/` | `shared`, `core` | `features/*`, `app` |
| **Feature** | `src/features/<name>/` | `shared`, `core`, dan **dirinya sendiri** | **`features/<other>`**, `app` |
| **App** | `src/app/` | `shared`, `core`, `app`, `features/*/index.{ts,tsx}` | internal file fitur lain |

### Aturan Emas Antar Fitur
1. **DILARANG keras mengimpor langsung dari fitur lain** (mis. `features/editor` mengimpor `features/explorer` atau `features/classroom`).
2. **Komunikasi antar fitur HANYA boleh lewat:**
   - **Typed Event Bus** (`@core/events` → `eventBus.emit(...)` / `eventBus.on(...)`)
   - **Command Registry** (`@core/commands` → `commandRegistry.execute('feature.action', ...)`)
3. **Setiap fitur hanya mengekspor 1 manifest publik** di `src/features/<name>/index.tsx` (atau `index.ts`) bertipe `FeatureModule`.
4. **Pendaftaran fitur HANYA dilakukan di 1 tempat:** `src/app/bootstrap.ts`. Jangan pernah mengedit `WorkbenchShell.tsx` atau `App.tsx` untuk menambahkan sidebar, tab, panel, atau statusbar baru.

---

## 3. Aturan Backend Rust (`src-tauri/`)

Struktur backend mengikuti pola **Vertical Slice** yang sama:

```text
src-tauri/src/
├── main.rs                 # Entry point desktop (jangan tambah logika di sini)
├── lib.rs                  # Thin composition root (daftar plugin, state, command)
├── core/                   # Error terstruktur (AppError), PlatformCapabilities, AppState
└── features/
    └── <feature_name>/
        ├── mod.rs
        ├── models.rs       # Request/Response DTO (serde camelCase)
        ├── service.rs      # Logika bisnis murni (mudah di-unit-test)
        └── commands.rs     # Adapter tipis #[tauri::command]
```

### Aturan Rust:
- **DILARANG** `features::<A>` mengimpor internal `features::<B>`. Shared logic hanya boleh hidup di `crate::core`.
- Semua command Tauri **WAJIB** mengembalikan `AppResult<T>` (`Result<T, AppError>`) — jangan mengembalikan `Result<T, String>` mentah.
- Penamaan command Tauri wajib pakai prefix nama fitur: `<feature>_<action>` (contoh: `rakoda_execute`, `explorer_read_dir`, `classroom_start_host`).
- Semua DTO JSON ke/dari frontend wajib memakai `#[serde(rename_all = "camelCase")]`.
- **Desktop vs Android:** Gunakan `#[cfg(desktop)]` / `#[cfg(mobile)]` untuk kode spesifik platform (mis. PTY terminal, process spawning eksternal). Fitur yang tidak didukung di Android harus mengembalikan `Err(AppError::NotSupported(...))` secara bersih, bukan crash/panic.

---

## 4. Aturan Frontend (React, Zustand, SCSS)

- **State Management (Zustand):**
  - Setiap fitur memiliki store sendiri di `src/features/<name>/store/`.
  - Gunakan selector granular (`useStore((s) => s.field)`) agar tidak memicu re-render massal — penting untuk performa di PC RAM 4GB!
- **Styling (SCSS Modules):**
  - Gunakan `*.module.scss` per komponen. Jangan menulis global CSS di dalam folder fitur.
  - Gunakan CSS variables (`var(--color-bg-surface)`, dll.) dan token dari `@shared/styles/tokens` serta mixin dari `@shared/styles/mixins`. Jangan hardcode warna hex di dalam komponen fitur.
- **IPC Calls:**
  - Semua pemanggilan Rust **WAJIB** melalui `invokeCommand()` dari `@core/ipc` dan dibungkus di `src/features/<name>/services/`. Komponen React tidak boleh memanggil `invoke()` dari `@tauri-apps/api` secara langsung.

---

## 5. Checklist Sebelum Menyelesaikan Tugas

Setiap kali selesai menambah/mengubah kode, jalankan verifikasi berikut:

```bash
pnpm typecheck          # Pastikan 0 error TypeScript
pnpm lint               # Pastikan 0 pelanggaran ESLint & architectural boundaries
pnpm build              # Pastikan bundle frontend sukses
cargo check --manifest-path src-tauri/Cargo.toml   # Pastikan Rust backend kompilasi bersih
```

Untuk panduan langkah demi langkah membuat fitur baru, baca [docs/FEATURE_GUIDE.md](docs/FEATURE_GUIDE.md) dan [ARCHITECTURE.md](ARCHITECTURE.md).
