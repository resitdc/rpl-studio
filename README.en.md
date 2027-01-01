<div align="center">
  <img src="src/assets/logos/rakoda-blue.svg" alt="RPL Studio Logo" width="76" />
  <h1>RPL Studio</h1>
  <p>
    Cross-platform IDE for the <strong>Rakoda Programming Language</strong> and software engineering classes — runs on Windows, macOS, Linux, and Android.
  </p>
  <p>
    <a href="README.md">Bahasa Indonesia</a> · <strong>English</strong>
  </p>
  <p>
    <a href="https://github.com/resitdc/rpl-studio/releases">Download Latest Release</a> ·
    <a href="https://github.com/resitdc/rakoda-programming-language">Rakoda Language</a> ·
    <a href="ARCHITECTURE.md">Architecture</a>
  </p>
</div>

---

## Why RPL Studio?

When teaching or learning software engineering in vocational schools, students usually have to juggle a pile of separate tools — a code editor, XAMPP for PHP and MySQL, Postman for testing APIs, plus a database client. That quickly becomes painful on older laptops, and a non-starter for students who only have an Android phone.

RPL Studio bundles those everyday tools into a single lightweight app. The current version was rewritten from Flutter to **Tauri v2 + Rust + React** to keep the binary small, cut down memory usage, and run things like a local MySQL-compatible server and the Rakoda engine directly inside the app — including on Android.

---

## Features

### Code Editor & Workspace
- **Monaco Editor** with multi-tab editing, syntax highlighting, code formatting, auto-save, word wrap, and a **Low-End Mode** for older laptops and budget phones.
- **Mobile Symbol Bar** on Android for quick access to brackets, quotes, and operators without constantly switching keyboard layouts.
- **File Explorer & Search**: drag-and-drop files and folders, inline desktop rename, full context menu (Cut, Copy, Paste, Copy Path, Rename, Delete, attach to Antigravity), project-wide search & replace, and `.zip` project export.
- **Built-in Viewers**: open images, PDF documents, and spreadsheets (`.csv`, `.xlsx`, `.xls`) directly inside the editor area.
- **Persistent Android Storage**: when storage permission is granted, projects and recent history are stored in `Documents/RPLProjects` so they survive app reinstalls and updates.

### Rakoda & Runtime Manager
- **Native Rakoda Engine (Offline)**: the Rakoda (`.rpl`) lexer, parser, typechecker, and runtime are compiled right into the Rust backend. Runs completely offline on both desktop and Android with live syntax diagnostics.
- **Runtime Manager**: download and manage language runtimes (**PHP, Node.js, Python, Java, Go, Ruby, Rust**) inside the app, or pick runtimes already installed on your system.
- **Local Web Server**: hit Run on any `.html` file or PHP project (including WordPress) to spin up a local server and preview it right away.

### Embedded MySQL Server & Database Manager
- **Built-in MySQL Server (Pure Rust)**: toggle it on in **Runtime Manager**, then control it from the Home screen or the Workbench status bar. Works offline on desktop and Android without XAMPP.
  - Configure username, password (defaults to `root` with an empty password), TCP port, and **Auto-Start**.
  - Automatically detects port `3306` conflicts (for example with XAMPP/MariaDB) and offers a one-click switch to a free port.
  - Includes a **Live Query Log** to watch incoming queries from PHP, Laravel, or Node.js in real time.
- **Database Manager**: connects to **SQLite**, **MySQL/MariaDB** (with one-click *Auto-fill Local MySQL*), and **PostgreSQL**.
  - Visual table creator and table editor (rename/add/drop/modify columns).
  - Inline table data browsing and CRUD operations.
  - **SQL Editor** with query history, table/column suggestions, and plain-Indonesian error diagnostics with one-click fixes when you run a query.

### Postman Lite (HTTP & WebSocket)
- Send `GET`, `POST`, `PUT`, `PATCH`, and `DELETE` requests with two-way sync between the URL bar and Query Params / Path Variables (`:id`).
- Supports **None**, **JSON**, and **Form-Data** bodies, saved request collections, environment variables (`{{base_url}}`), **Import cURL**, code snippet export, and a **WebSocket Tester**.

### Integrated Browser Preview
- Preview local dev servers or external websites inside the IDE with cookie persistence and element inspection.

### Rakoda Room (Classroom Live Share)
- Run teacher-student sessions without paying for a dedicated server:
  - **LAN Mode**: share a short room code with students on the same Wi-Fi network.
  - **Online Mode**: enable **Cloudflare Quick Tunnel** directly from the Room panel for remote sessions.
- Includes **Live Code** broadcasting, **Multi-Cursor** editing, classroom chat with file attachments, and one-click **Starter Project (`.zip`)** distribution to everyone in the room.

### Antigravity AI Panel
- Built-in AI assistant powered by `agy` on the right side of the workbench, keeping one persistent chat history per project.
- Google account sign-in, quota indicator, file attachments from Explorer or Editor, and a simple two-option permission mode (**Always Allow** or **Ask Permission**).

### Integrated Terminal
- Full PTY terminal on desktop (with direct drag-to-resize height) and a built-in console runner on Android.

---

## Keyboard Shortcuts

| Action | macOS | Windows / Linux |
| :--- | :--- | :--- |
| Save file | `Cmd + S` | `Ctrl + S` |
| Close active tab | `Cmd + W` | `Ctrl + W` |
| Quit app | `Cmd + Q` | `Alt + F4` / `Ctrl + Q` |
| Select all | `Cmd + A` | `Ctrl + A` |
| Undo / Redo | `Cmd + Z` / `Cmd + Shift + Z` | `Ctrl + Z` / `Ctrl + Y` |
| Toggle Word Wrap | `Option + Z` | `Alt + Z` |
| Toggle Terminal | `Cmd + J` | `Ctrl + J` |
| Toggle Antigravity Panel | `Cmd + L` | `Ctrl + L` |
| Quick Open File | `Cmd + P` | `Ctrl + P` |
| Command Palette | `Cmd + Shift + P` | `Ctrl + Shift + P` |
| Format document | `Shift + Option + F` | `Shift + Alt + F` |

---

## Minimum Requirements

- **Desktop**: Windows 10/11 (WebView2), macOS 11+, or Linux (WebKitGTK). At least 4 GB RAM (turn on *Low-End Mode* in Settings on older hardware).
- **Android**: Android 8.0+ (ARM64), at least 3 GB RAM.

---

## Tech Stack & Project Layout

- **Frontend**: React 19, TypeScript, Vite, Zustand, SCSS Modules, Monaco Editor, xterm.js, pdfjs-dist.
- **Backend**: Tauri v2, Rust, Tokio, `rusqlite`, `mysql_async`, `tokio-postgres`, `portable-pty`, `reqwest`, and the core crates from [rakoda-programming-language](https://github.com/resitdc/rakoda-programming-language).

```text
rpl-studio/
├── src/
│   ├── app/              # Feature bootstrap & root providers
│   ├── core/             # Feature registry, event bus, commands, IPC helpers
│   ├── components/       # Atomic UI components & workbench layout
│   └── features/         # Isolated feature modules (editor, explorer, database,
│                         # mysql_server, http, browser, classroom, runtime,
│                         # terminal, antigravity, viewers, settings, welcome)
├── src-tauri/
│   └── src/
│       ├── core/         # Shared errors, macOS menu, app state
│       └── features/     # Rust commands & services per feature
├── scripts/              # Android build helpers (prepare-android-agy.mjs)
└── .github/workflows/    # CI & cross-platform release builds
```

> Note for contributors: folders under `src/features/` are strictly isolated — features must not import each other directly and should communicate via `eventBus` or `commandRegistry`. See [ARCHITECTURE.md](ARCHITECTURE.md) and [AGENTS.md](AGENTS.md) for details.

---

## Local Development & Building

### Prerequisites
- Node.js 22+ and **pnpm** 10+
- Rust toolchain (`rustup`, `cargo`)
- For Android builds: Android SDK, Android NDK (`r27`), JDK 17+, and Rust Android targets (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`).

### Desktop
```bash
git clone https://github.com/resitdc/rpl-studio.git
cd rpl-studio

pnpm install
pnpm tauri:dev
```

Build a production bundle:
```bash
pnpm tauri:build
```

### Android
```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"

# Run on a connected device or emulator
pnpm tauri:android:dev

# Build release APK
pnpm tauri:android:build
```

### Updating the Rakoda Engine
The `runtime`, `lexer`, `parser`, `typechecker`, and `errors` crates are pulled from `rakoda-programming-language` and pinned in `src-tauri/Cargo.lock`. To update to the latest commit:
```bash
cd src-tauri
cargo update -p runtime
```

If you are working on the Rakoda compiler/runtime locally at the same time, uncomment the `[patch]` block in `src-tauri/Cargo.toml`:
```toml
[patch."https://github.com/resitdc/rakoda-programming-language.git"]
runtime = { path = "../../indonesia-programming-language/crates/runtime" }
```

### Checks & Tests
```bash
pnpm check-types                                   # TypeScript strict check (tsc -b)
pnpm lint                                          # oxlint + ESLint boundaries
pnpm test                                          # Frontend tests (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml --lib   # Rust unit & integration tests
```

---

## CI/CD & Releases

GitHub Actions workflows live in `.github/workflows/`:
- `ci.yml` — runs `check-types`, `lint`, `test`, and `cargo check` on pushes and PRs to `main`.
- `build-windows.yml` — Windows installer (`.exe` / `.msi`).
- `build-macos.yml` — macOS Universal `.dmg`.
- `build-linux.yml` — Linux `.deb` and `AppImage`.
- `build-apk.yml` — Android `.apk` (plus optional Play Store `.aab` via manual dispatch).

Push a version tag to trigger a release build on GitHub Releases:
```bash
git tag v0.0.4
git push origin v0.0.4
```

> **Android Signing**: to allow in-place APK upgrades without uninstalling previous versions, set `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, and `KEY_PASSWORD` under **GitHub Settings → Secrets and variables → Actions**.
>
> **Microsoft Store (MSIX)**: `build-windows.yml` automatically produces an unsigned `.msix` package (uploaded as the `rpl-studio-windows-msix` workflow artifact) ready for Microsoft Partner Center ingestion (where Microsoft automatically signs it). After reserving the app in Partner Center, set Repository Variables `MSIX_PACKAGE_NAME`, `MSIX_PUBLISHER`, and `MSIX_PUBLISHER_DISPLAY_NAME` under **GitHub Settings → Secrets and variables → Actions → Variables**.

---

## Branches

- `main` — active version (Tauri v2 + Rust + React).
- `main-old` — archived legacy Flutter version (kept for reference).

---

## Privacy Policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

---

## License

Released under the [MIT License](LICENSE).

Created by **Restu Dwi Cahyo** ([@resitdc](https://github.com/resitdc)).
