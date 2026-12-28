# RPL Studio v2 (Tauri v2)

IDE resmi lintas-platform (**Windows, macOS, Linux, Android**) untuk **Rakoda Programming Language**, dibangun ulang dengan arsitektur **Bulletproof React + Atomic Design UI + Tauri v2 + Rust**.

> Baca [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md), dan [docs/FEATURE_GUIDE.md](docs/FEATURE_GUIDE.md) sebelum mulai menambah fitur baru.

## Pengembangan Lokal

```bash
pnpm install
pnpm tauri:dev
```

### Android
```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"
pnpm tauri:android:dev
```

### Validasi Kualitas
```bash
pnpm check-types   # TypeScript strict (tsc -b)
pnpm lint          # oxlint (no inline style) + ESLint boundaries
pnpm test          # Vitest + Testing Library
pnpm build         # Production build
cargo check --manifest-path src-tauri/Cargo.toml
```
