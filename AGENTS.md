# AGENTS.md — RPL Studio v2 (Tauri v2)

Panduan wajib untuk **AI Agent** dan **Developer** yang bekerja pada repositori **RPL Studio v2** (Tauri v2 + React + TypeScript + Vite + SCSS + Zustand + Rust).

Tujuan utama arsitektur ini: **Bulletproof React + Atomic Design UI + Zero Cross-Feature Coupling**. Menambah, mengubah, atau menghapus satu fitur **TIDAK BOLEH** mematahkan atau memaksa perubahan pada fitur lain.

---

## 1. Tech Stack & Tooling

- **Shell & Native Runtime:** Tauri v2 (Desktop: Windows, macOS, Linux + Mobile: Android)
- **Frontend:** React 19, TypeScript (`strict`, `verbatimModuleSyntax`, `erasableSyntaxOnly`), Vite, **SCSS Modules**, **Zustand**
- **Linter & Quality Gates:**
  - `oxlint` (`.oxlintrc.json`) — **melarang keras inline `style={{ ... }}`** (`react/forbid-dom-props`)
  - `eslint` (`eslint-plugin-boundaries`) — **memblokir import lintas fitur secara otomatis**
  - `vitest` + `@testing-library/react` (`pnpm test`)
- **Backend:** Rust (`src-tauri/`) dengan integrasi langsung ke crate `runtime` dari `resitdc/rakoda-programming-language`
- **Path Alias:** gunakan `@/*` (`./src/*`) untuk semua import non-relatif.
- **Package Manager:** `pnpm`

---

## 2. Aturan Isolasi Modul (WAJIB DIPATUHI)

Arsitektur frontend mengikuti standar **Bulletproof React + Atomic Design** dan **divalidasi otomatis oleh ESLint (`eslint-plugin-boundaries`)**:

| Layer | Lokasi | Boleh Import Dari | DILARANG Import Dari |
|---|---|---|---|
| **Shared** | `src/{assets,config,hooks,lib,styles,types,utils}/` | `shared` saja | `ui`, `core`, `layout`, `features/*`, `app` |
| **UI (Atomic)** | `src/components/ui/{atoms,molecules,organisms}/` & `errors/` | `shared`, `ui` | `core`, `layout`, `features/*`, `app` |
| **Core Kernel** | `src/core/{events,commands,registry,ipc}/` | `shared`, `core` | `layout`, `features/*`, `app` |
| **Layout** | `src/components/layouts/` | `shared`, `ui`, `core`, `layout` | `features/*`, `app` |
| **Feature** | `src/features/<name>/` | `shared`, `ui`, `core`, dan **dirinya sendiri** | **`features/<other>`**, `layout`, `app` |
| **App** | `src/app/` | `shared`, `ui`, `core`, `layout`, `app`, `features/*/index.tsx` | internal file fitur lain |

### Aturan Emas Antar Fitur
1. **DILARANG keras mengimpor langsung dari fitur lain** (mis. `features/editor` mengimpor `features/explorer` atau `features/classroom`).
2. **Komunikasi antar fitur HANYA boleh lewat:**
   - **Typed Event Bus** (`@/core/events` → `eventBus.emit(...)` / `eventBus.on(...)`)
   - **Command Registry** (`@/core/commands` → `commandRegistry.execute('feature.action', ...)`)
3. **Setiap fitur hanya mengekspor 1 manifest publik** di `src/features/<name>/index.tsx` bertipe `FeatureModule`.
4. **Pendaftaran fitur HANYA dilakukan di 1 tempat:** `src/app/bootstrap.ts`. Jangan pernah mengedit `workbench-layout.tsx` atau `app/index.tsx` untuk menambah sidebar, tab, panel, atau statusbar baru.

---

## 3. Aturan UI, Styling, & State

- **Atomic Design (`src/components/ui/`):**
  - `atoms/`: elemen dasar (Button, IconButton, Input, Badge, ToggleSwitch, dll.)
  - `molecules/`: kombinasi atom (Tabs, SelectField, Toast, Breadcrumb, dll.)
  - `organisms/`: blok UI kompleks reusable (CommandPalette, ModalDialog, DataGrid, dll.)
- **NO Inline `style={{ ... }}`:** Diblokir langsung oleh `oxlint`. Semua styling wajib menggunakan `*.module.scss` dan token dari `@/styles/variables` + `@/styles/mixins` serta CSS variables (`var(--color-*)`).
- **Zustand:** Setiap fitur memiliki store terpisah di `src/features/<name>/store/`. Selalu gunakan selector granular (`useStore((s) => s.field)`) agar hemat RAM/CPU di PC spek rendah.
- **IPC Calls:** Semua pemanggilan Rust wajib melalui `invokeCommand()` dari `@/core/ipc` di dalam `src/features/<name>/services/`.

---

## 4. Aturan Backend Rust (`src-tauri/`)

```text
src-tauri/src/
├── main.rs                 # Entry point desktop (tipis)
├── lib.rs                  # Composition root (Desktop + #[tauri::mobile_entry_point])
├── core/                   # AppError, PlatformCapabilities, AppState
└── features/
    └── <feature_name>/
        ├── mod.rs
        ├── models.rs       # DTO dengan #[serde(rename_all = "camelCase")]
        ├── service.rs      # Logika bisnis murni
        └── commands.rs     # #[tauri::command] dengan prefix <feature>_<action>
```

- **DILARANG** `features::<A>` mengimpor internal `features::<B>`.
- Semua command mengembalikan `AppResult<T>` (`Result<T, AppError>`).
- Gunakan `#[cfg(desktop)]` / `#[cfg(mobile)]` untuk kode spesifik platform; fitur yang tidak didukung di Android wajib mengembalikan `Err(AppError::NotSupported(...))`.

---

## 5. Checklist Wajib Sebelum Selesai

```bash
pnpm check-types        # 0 error TypeScript (tsc -b)
pnpm lint               # 0 error oxlint (no inline style) & ESLint boundaries
pnpm test               # Semua unit/component test Vitest lulus
pnpm build              # Bundle production sukses
cargo check --manifest-path src-tauri/Cargo.toml
```

Baca juga:
- [docs/FLUTTER_PARITY_SPEC.md](docs/FLUTTER_PARITY_SPEC.md) — **Wajib dibaca sebelum mem-porting fitur apa pun** (spesifikasi detail 100% dari versi Flutter: tata letak, dimensi px, warna hex, 21 template project, protokol Classroom Base32, Database, HTTP, Browser/DevTools, Runtime Manager, Settings, dan Identity).
- [ARCHITECTURE.md](ARCHITECTURE.md)
- [docs/FEATURE_GUIDE.md](docs/FEATURE_GUIDE.md)
