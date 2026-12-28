# Arsitektur RPL Studio v2 (Tauri v2)

Dokumen ini menjelaskan arsitektur modular **RPL Studio v2** yang dirancang untuk:
1. **Performa ringan di PC spesifikasi rendah (RAM 4GB)** — Tauri v2 (native WebView) + Rust backend + virtualized web components (Monaco Editor, xterm.js).
2. **Isolasi fitur mutlak (Zero Cross-Feature Coupling)** — terinspirasi dari *Contribution Architecture* VS Code.
3. **Multi-platform (Windows, macOS, Linux, Android)** sejak hari pertama.

---

## 1. Diagram Arsitektur

```mermaid
flowchart TB
    subgraph Frontend["Frontend (React + TypeScript + SCSS + Zustand)"]
        App["src/app/bootstrap.ts\n(Composition Root)"]
        Shell["src/core/layout/WorkbenchShell\n(ActivityBar, Sidebar, Main, Panel, StatusBar)"]
        Registry["src/core/registry\n(FeatureRegistry)"]
        Bus["src/core/events & commands\n(EventBus + CommandRegistry)"]
        IPC["src/core/ipc\n(invokeCommand + Platform)"]

        F1["features/welcome"]
        F2["features/editor (soon)"]
        F3["features/explorer (soon)"]
        F4["features/classroom (soon)"]
        Shared["src/shared/\n(UI Primitives + SCSS Tokens)"]

        App -->|registers| Registry
        App -.->|imports index.tsx only| F1
        App -.->|imports index.tsx only| F2
        App -.->|imports index.tsx only| F3
        App -.->|imports index.tsx only| F4

        Shell -->|reads contributions| Registry
        F1 --> Bus
        F2 --> Bus
        F3 --> Bus
        F4 --> Bus
        F1 --> IPC
        F1 --> Shared
    end

    subgraph Backend["Backend Rust (src-tauri/)"]
        Lib["src-tauri/src/lib.rs\n(Composition Root)"]
        CoreRust["src-tauri/src/core/\n(AppError, PlatformCapabilities, AppState)"]
        RF1["features/app_info"]
        RF2["features/rakoda_runner"]
        RakodaCrate["rakoda-programming-language\n(runtime crate via Cargo Git)"]

        IPC <-->|Tauri IPC JSON| Lib
        Lib --> RF1
        Lib --> RF2
        RF1 --> CoreRust
        RF2 --> CoreRust
        RF2 --> RakodaCrate
    end
```

---

## 2. Alur Komunikasi Antar Fitur (Tanpa Saling Import)

```mermaid
sequenceDiagram
    participant Explorer as features/explorer
    participant Bus as core/events (EventBus)
    participant Editor as features/editor

    Explorer->>Bus: emit('file:openRequested', { path: 'main.rpl' })
    Bus-->>Editor: handler({ path: 'main.rpl' })
    Editor->>Editor: Buka tab Monaco & muat isi file
```

Keuntungan:
- Menghapus `features/explorer` tidak menyebabkan compile error di `features/editor`.
- Menambah fitur baru (mis. `features/classroom` atau `features/database`) cukup mendaftarkan `FeatureModule` di `src/app/bootstrap.ts`.
- Pelanggaran batas import langsung ditolak otomatis oleh `pnpm lint` (`eslint-plugin-boundaries`).

---

## 3. Struktur Folder

```text
rpl-studio/
├── AGENTS.md                     # Konstitusi engineering untuk AI & Developer
├── ARCHITECTURE.md               # Dokumen arsitektur ini
├── docs/
│   └── FEATURE_GUIDE.md          # Template & panduan menambah fitur baru
├── public/brand/                 # Logo & aset statis Rakoda
├── src/
│   ├── app/                      # Composition root (App.tsx, bootstrap.ts, main.tsx)
│   ├── core/                     # IDE Kernel (events, commands, registry, ipc, layout)
│   ├── shared/                   # UI primitives & SCSS tokens/mixins (pure)
│   └── features/                 # Vertical slices yang 100% terisolasi
│       └── welcome/              # Fitur referensi (terhubung ke Rust IPC)
└── src-tauri/
    ├── Cargo.toml                # Import `runtime` Rakoda via Git dependency
    ├── tauri.conf.json           # Konfigurasi Desktop + Android
    ├── capabilities/             # Izin keamanan Tauri v2
    ├── gen/android/              # Project Android hasil `tauri android init`
    └── src/
        ├── main.rs               # Entry point Desktop
        ├── lib.rs                # Composition root (Desktop + mobile_entry_point)
        ├── core/                 # AppError, PlatformCapabilities, AppState
        └── features/             # Rust vertical slices per domain
```

---

## 4. Matriks Kapabilitas Desktop vs Android

Backend mengirimkan `PlatformCapabilities` melalui command `app_get_info` agar UI dapat beradaptasi secara elegan:

| Fitur / Kapabilitas | Desktop (Win/Mac/Linux) | Android |
|---|---|---|
| Editor Kode (Monaco) | Penuh | Adaptif (mobile toolbar & touch) |
| Eksekusi Rakoda (`runtime` Rust) | Penuh (embedded) | Penuh (embedded) |
| File Explorer & Project | Penuh | Scoped Storage / App Storage |
| Integrated Terminal (PTY) | Penuh (`portable-pty`) | Output console (non-PTY) |
| Runtime Eksternal (Node/Python/PHP) | Penuh | Tidak didukung (`supportsExternalRuntimes: false`) |
| Classroom Live Share | Penuh (Host & Siswa) | Penuh (Siswa + QR Scanner) |
| HTTP Workspace & SQLite | Penuh | Penuh |
