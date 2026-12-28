# RPL Studio

IDE resmi lintas-platform (Windows, macOS, Linux, Android) untuk **Rakoda Programming Language**, dibangun dengan Flutter dan Rust (`flutter_rust_bridge`).

## Integrasi Rust (`rakoda-programming-language`)

Bridge Rust berada di direktori `rust/` (`rust_lib_rpl_studio`) dan mengambil crate `runtime` langsung dari repositori inti [rakoda-programming-language](https://github.com/resitdc/rakoda-programming-language) melalui Cargo Git dependency:

```toml
runtime = { git = "https://github.com/resitdc/rakoda-programming-language.git", branch = "main" }
```

Versi commit yang dipakai dikunci di `rust/Cargo.lock` agar build lokal maupun CI/CD selalu konsisten.

### Memperbarui versi Rakoda Runtime
Setelah ada pembaruan di repositori `rakoda-programming-language`:
```bash
cd rust
cargo update -p runtime
```

### Pengembangan Lokal Bersamaan (Co-development)
Jika ingin menguji perubahan lokal di `crates/runtime` tanpa push terlebih dahulu, aktifkan blok `[patch]` di `rust/Cargo.toml`:
```toml
[patch."https://github.com/resitdc/rakoda-programming-language.git"]
runtime = { path = "../../indonesia-programming-language/crates/runtime" }
```

## Menjalankan Secara Lokal

```bash
flutter pub get
flutter run
```

## CI/CD & Rilis

Workflow build otomatis tersedia di `.github/workflows/`:
- `build-windows.yml` — Windows Installer (Inno Setup `.exe`)
- `build-macos.yml` — macOS `.dmg`
- `build-linux.yml` — Linux `.tar.gz`
- `build-apk.yml` — Android `.apk`

Trigger rilis otomatis dengan membuat dan push tag (`v*` atau `studio-v*`):
```bash
git tag v5.2.0
git push origin v5.2.0
```

> **Catatan Android Signing:** Untuk menandatangani APK rilis, pastikan repository secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, dan `KEY_ALIAS` sudah ditambahkan di GitHub Settings → Secrets and variables → Actions.
