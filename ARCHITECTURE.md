# Arsitektur RPL Studio v2 (Tauri v2)

Dokumen ini menjelaskan arsitektur modular **RPL Studio v2** yang menggabungkan:
1. **Bulletproof React + Atomic Design UI** (`atoms/`, `molecules/`, `organisms/`, `layouts/`, `features/`, `styles/`).
2. **Zero Cross-Feature Coupling** melalui *Contribution Registry* + *Typed Event Bus* + *ESLint Boundaries*.
3. **Multi-platform Native (Windows, macOS, Linux, Android)** dengan Tauri v2 + Rust backend + `runtime` Rakoda terintegrasi langsung.

---

## 1. Diagram Arsitektur

```mermaid
flowchart TB
    subgraph Frontend["Frontend (React + TS + SCSS + Zustand)"]
        App["src/app/bootstrap.ts\n(Composition Root)"]
        Layout["src/components/layouts/workbench-layout.tsx\n(ActivityBar, Sidebar, Main, Panel, StatusBar)"]
        Registry["src/core/registry\n(FeatureRegistry)"]
        Bus["src/core/events & commands\n(EventBus + CommandRegistry)"]
        IPC["src/core/ipc\n(invokeCommand)"]
        UI["src/components/ui/\n(Atomic Design: atoms / molecules / organisms)"]

        F1["features/welcome"]
        F2["features/explorer (soon)"]
        F3["features/editor (soon)"]
        F4["features/classroom (soon)"]

        App -->|registers| Registry
        App -.->|imports index.tsx only| F1
        App -.->|imports index.tsx only| F2
        App -.->|imports index.tsx only| F3
        App -.->|imports index.tsx only| F4

        Layout -->|reads contributions| Registry
        F1 --> Bus
        F2 --> Bus
        F3 --> Bus
        F4 --> Bus
        F1 --> IPC
        F1 --> UI
    end

    subgraph Backend["Backend Rust (src-tauri/)"]
        Lib["src-tauri/src/lib.rs\n(Desktop + Android Entry)"]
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

## 2. Struktur Folder

```text
rpl-studio/
├── AGENTS.md                         # Konstitusi engineering AI & Developer
├── ARCHITECTURE.md                   # Dokumen arsitektur ini
├── docs/FEATURE_GUIDE.md             # Panduan step-by-step membuat fitur baru
├── .oxlintrc.json                    # Linter cepat + larangan inline style
├── eslint.config.js                  # Enforcer batas isolasi antar fitur
├── src/
│   ├── main.tsx                      # React root mount
│   ├── app/                          # App, AppProvider (ErrorBoundary), bootstrap.ts
│   ├── assets/logos/                 # Aset SVG Rakoda
│   ├── components/
│   │   ├── errors/                   # AppErrorBoundary & fallback UI
│   │   ├── layouts/                  # WorkbenchLayout & layout-store.ts
│   │   └── ui/                       # Atomic Design (atoms / molecules / organisms)
│   ├── config/                       # Konfigurasi & konstanta aplikasi
│   ├── core/                         # IDE Kernel (events, commands, registry, ipc)
│   ├── features/                     # Isolated Vertical Slices + __tests__/
│   │   └── welcome/                  # Fitur referensi terhubung ke Rust IPC
│   ├── hooks/                        # Shared custom hooks
│   ├── lib/                          # Adapter library eksternal
│   ├── styles/                       # _variables.scss, _mixins.scss, _utilities.scss, main.scss
│   ├── testing/                      # Vitest setup-tests.ts
│   ├── types/                        # Shared global types
│   └── utils/                        # Pure utility helpers
└── src-tauri/
    ├── Cargo.toml                    # Import `runtime` Rakoda via Git dependency
    ├── tauri.conf.json               # Konfigurasi Desktop + Android
    ├── gen/android/                  # Project Android hasil `tauri android init`
    └── src/
        ├── main.rs                   # Entry point Desktop
        ├── lib.rs                    # Composition root (Desktop + mobile_entry_point)
        ├── core/                     # AppError, PlatformCapabilities, AppState
        └── features/                 # Rust vertical slices per domain
```

---

## 3. Matriks Kapabilitas Desktop vs Android

| Fitur / Kapabilitas | Desktop (Win/Mac/Linux) | Android |
|---|---|---|
| Editor Kode (Monaco) | Penuh | Adaptif (mobile toolbar & touch) |
| Eksekusi Rakoda (`runtime` Rust) | Penuh (embedded) | Penuh (embedded) |
| File Explorer & Project | Penuh | Scoped / App Storage |
| Integrated Terminal (PTY) | Penuh (`portable-pty`) | Output console (non-PTY) |
| Runtime Eksternal (Node/Python/PHP) | Penuh | Tidak didukung (`supportsExternalRuntimes: false`) |
| Classroom Live Share | Penuh (Host & Siswa) | Penuh (Siswa + QR Scanner) |
| HTTP Workspace & SQLite | Penuh | Penuh |
