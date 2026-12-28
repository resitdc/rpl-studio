# RPL Studio v2 (Tauri v2)

IDE resmi lintas-platform (**Windows, macOS, Linux, Android**) untuk **Rakoda Programming Language**, dibangun ulang dengan arsitektur modular di atas **Tauri v2 + React + TypeScript + Vite + SCSS + Zustand + Rust**.

> Baca [ARCHITECTURE.md](ARCHITECTURE.md), [AGENTS.md](AGENTS.md), dan [docs/FEATURE_GUIDE.md](docs/FEATURE_GUIDE.md) sebelum mulai berkontribusi atau menambah fitur baru.

## Pengembangan Lokal

### Prasyarat
- Node.js 22+ & `pnpm`
- Rust toolchain (`rustup`)
- Untuk Android: Android SDK + NDK (`ANDROID_HOME` & `NDK_HOME`) + target Rust Android

### Menjalankan Desktop
```bash
pnpm install
pnpm tauri:dev
```

### Menjalankan Android
```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/<versi-ndk>"
pnpm tauri:android:dev
```

### Validasi Kualitas & Batas Arsitektur
```bash
pnpm typecheck
pnpm lint
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```

## Memperbarui Runtime Rakoda
Backend Rust mengambil crate `runtime` langsung dari `resitdc/rakoda-programming-language`:
```bash
cd src-tauri
cargo update -p runtime
```
