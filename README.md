<div align="center">
  <img src="src/assets/logos/rakoda-blue.svg" alt="Logo RPL Studio" width="76" />
  <h1>RPL Studio</h1>
  <p>
    IDE lintas-platform untuk <strong>Rakoda Programming Language</strong> dan pembelajaran Rekayasa Perangkat Lunak (RPL) — jalan di Windows, macOS, Linux, dan Android.
  </p>
  <p>
    <strong>Bahasa Indonesia</strong> · <a href="README.en.md">English</a>
  </p>
  <p>
    <a href="https://github.com/resitdc/rpl-studio/releases">Unduh Rilis Terbaru</a> ·
    <a href="https://github.com/resitdc/rakoda-programming-language">Rakoda Language</a> ·
    <a href="ARCHITECTURE.md">Arsitektur</a>
  </p>
</div>

---

## Kenapa RPL Studio dibuat?

Waktu belajar atau mengajar ngoding di kelas (terutama di SMK RPL), masalah klasiknya hampir selalu sama: siswa harus memasang banyak aplikasi terpisah — text editor, XAMPP untuk PHP/MySQL, Postman untuk ngetes API, sampai klien database — padahal tidak semua punya laptop berspesifikasi tinggi, dan sebagian bahkan hanya punya HP Android.

RPL Studio mencoba merangkum kebutuhan dasar itu ke dalam satu aplikasi yang ringan. Versi terbaru ini ditulis ulang dari Flutter ke **Tauri v2 + Rust + React**, jadi ukuran aplikasinya jauh lebih kecil, pemakaian RAM lebih hemat, dan backend-nya bisa menjalankan hal-hal seperti server MySQL lokal sampai engine bahasa Rakoda langsung di dalam aplikasi (termasuk di Android).

---

## Fitur Utama

### Editor & Workspace
- **Monaco Editor** dengan dukungan multi-tab, syntax highlighting, format kode, auto-save, word wrap, dan mode hemat resource (**Low-End Mode**) untuk laptop atau HP lama.
- **Keyboard Symbol Bar** di Android supaya tidak capek pindah-pindah layout keyboard saat mengetik tanda kurung, titik koma, atau kutip.
- **File Explorer & Pencarian**: drag-and-drop file/folder antar direktori, rename langsung di tempat, klik kanan (Cut, Copy, Paste, Copy Path, Rename, Delete, lampirkan ke Antigravity), cari & ganti teks lintas file, serta export project ke `.zip`.
- **Viewer Bawaan**: bisa langsung membuka gambar, dokumen PDF, dan file spreadsheet (`.csv`, `.xlsx`, `.xls`) tanpa keluar aplikasi.
- **Penyimpanan Permanen di Android**: jika izin penyimpanan diberikan, proyek dan riwayat terakhir disimpan di `Documents/RPLProjects` sehingga tidak ikut terhapus saat aplikasi di-uninstall atau di-update.

### Rakoda & Pengelola Runtime
- **Rakoda Native (Offline)**: lexer, parser, typechecker, dan runtime Rakoda (`.rpl`) tertanam langsung di binary Rust. Bisa langsung jalan offline di Desktop maupun Android, lengkap dengan penanda error sintaks di editor.
- **Pengelola Runtime**: unduh dan kelola runtime tambahan (**PHP, Node.js, Python, Java, Go, Ruby, Rust**) langsung dari aplikasi, atau pakai runtime yang sudah terpasang di sistem.
- **Web Server Lokal**: klik tombol Run di file `.html` atau proyek PHP (termasuk WordPress) untuk langsung menyalakan server lokal dan membukanya di browser bawaan.

### Embedded MySQL Server & Database Manager
- **MySQL Server Bawaan (Pure Rust)**: aktifkan lewat menu **Pengelola Runtime**, lalu kelola langsung dari halaman Home atau Status Bar. Jalan offline di Desktop dan Android tanpa perlu XAMPP.
  - Atur username, password (default `root` tanpa password), port TCP, dan opsi **Auto-Start**.
  - Deteksi otomatis jika port `3306` bentrok dengan XAMPP/MariaDB lain, lengkap dengan tombol pindah ke port kosong.
  - Dilengkapi **Live Query Log** untuk memantau query yang masuk dari PHP, Laravel, atau Node.js.
- **Database Manager**: mendukung **SQLite**, **MySQL/MariaDB** (termasuk tombol 1-klik *Isi Otomatis MySQL Lokal*), dan **PostgreSQL**.
  - Buat tabel dan edit struktur tabel secara visual.
  - Lihat, tambah, ubah, dan hapus data langsung di tabel.
  - **SQL Editor** dengan riwayat query, saran tabel/kolom, dan penjelasan error dalam bahasa Indonesia beserta tombol perbaikan otomatis saat query dijalankan.

### Postman Lite (HTTP & WebSocket)
- Kirim request `GET`, `POST`, `PUT`, `PATCH`, dan `DELETE` dengan sinkronisasi dua arah antara URL dan tabel Query Params / Path Variables (`:id`).
- Mendukung Body **None**, **JSON**, dan **Form-Data**, simpan koleksi request, environment variable (`{{base_url}}`), **Import cURL**, generate cuplikan kode, serta **WebSocket Tester**.

### Browser Preview
- Preview hasil web lokal maupun situs luar langsung di dalam workspace, mendukung cookie dan inspeksi elemen.

### Rakoda Room (Live Share Kelas)
- Kolaborasi guru dan siswa tanpa harus menyewa server sendiri:
  - **Mode LAN**: cukup bagikan kode room pendek untuk siswa di jaringan Wi-Fi yang sama.
  - **Mode Online**: aktifkan **Cloudflare Quick Tunnel** langsung dari panel Room untuk dipakai jarak jauh.
- Fitur di dalam Room: **Live Code** (siswa melihat kode guru secara real-time), **Multi-Kursor**, chat kelas dengan lampiran, dan **Kirim Starter Project** (`.zip`) ke seluruh siswa.

### Panel Antigravity AI
- Asisten AI berbasis `agy` langsung di panel kanan IDE, dengan riwayat chat tertanam per proyek (1 proyek = 1 percakapan).
- Login memakai akun Google, indikator sisa kuota, lampiran file dari Explorer/Editor, dan pengaturan izin sederhana (**Selalu Izinkan** atau **Tanya Izin**).

### Terminal Terintegrasi
- Terminal PTY penuh di Desktop (tinggi panel bisa ditarik langsung dengan mouse) dan console runner di Android.

---

## Shortcut Keyboard

| Aksi | macOS | Windows / Linux |
| :--- | :--- | :--- |
| Simpan file | `Cmd + S` | `Ctrl + S` |
| Tutup tab aktif | `Cmd + W` | `Ctrl + W` |
| Tutup aplikasi | `Cmd + Q` | `Alt + F4` / `Ctrl + Q` |
| Pilih semua teks | `Cmd + A` | `Ctrl + A` |
| Undo / Redo | `Cmd + Z` / `Cmd + Shift + Z` | `Ctrl + Z` / `Ctrl + Y` |
| Toggle Word Wrap | `Option + Z` | `Alt + Z` |
| Buka / tutup Terminal | `Cmd + J` | `Ctrl + J` |
| Buka / tutup Panel Antigravity | `Cmd + L` | `Ctrl + L` |
| Quick Open File | `Cmd + P` | `Ctrl + P` |
| Command Palette | `Cmd + Shift + P` | `Ctrl + Shift + P` |
| Format kode | `Shift + Option + F` | `Shift + Alt + F` |

---

## Kebutuhan Minimal

- **Desktop**: Windows 10/11 (WebView2), macOS 11+, atau Linux (WebKitGTK). RAM minimal 4 GB (aktifkan *Low-End Mode* di Pengaturan untuk perangkat lama).
- **Android**: Android 8.0+ (ARM64), RAM minimal 3 GB.

---

## Tech Stack & Struktur Proyek

- **Frontend**: React 19, TypeScript, Vite, Zustand, SCSS Modules, Monaco Editor, xterm.js, pdfjs-dist.
- **Backend**: Tauri v2, Rust, Tokio, `rusqlite`, `mysql_async`, `tokio-postgres`, `portable-pty`, `reqwest`, dan crate inti [rakoda-programming-language](https://github.com/resitdc/rakoda-programming-language).

```text
rpl-studio/
├── src/
│   ├── app/              # Bootstrap fitur & provider utama
│   ├── core/             # Registry, event bus, command registry, wrapper IPC
│   ├── components/       # Komponen UI (Atomic Design) & layout workbench
│   └── features/         # Modul fitur terisolasi (editor, explorer, database,
│                         # mysql_server, http, browser, classroom, runtime,
│                         # terminal, antigravity, viewers, settings, welcome)
├── src-tauri/
│   └── src/
│       ├── core/         # Error, menu macOS, shared state
│       └── features/     # Command & service Rust untuk tiap fitur
├── scripts/              # Script bantu build Android (prepare-android-agy.mjs)
└── .github/workflows/    # CI & build rilis lintas platform
```

> Catatan untuk kontributor: setiap folder di `src/features/` dibuat terisolasi (tidak boleh saling import langsung antar fitur; komunikasi lewat `eventBus` atau `commandRegistry`). Detail arsitektur ada di [ARCHITECTURE.md](ARCHITECTURE.md) dan [AGENTS.md](AGENTS.md).

---

## Menjalankan & Build Secara Lokal

### Prasyarat
- Node.js 22+ dan **pnpm** 10+
- Rust toolchain (`rustup`, `cargo`)
- Untuk build Android: Android SDK, Android NDK (`r27`), JDK 17+, dan target Rust Android (`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android`).

### Desktop (Development & Build)
```bash
git clone https://github.com/resitdc/rpl-studio.git
cd rpl-studio

pnpm install
pnpm tauri:dev
```

Untuk membuat installer produksi:
```bash
pnpm tauri:build
```

### Android
```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.1.12297006"

# Jalankan di perangkat / emulator
pnpm tauri:android:dev

# Build APK rilis
pnpm tauri:android:build
```

### Update Engine Rakoda
Crate `runtime`, `lexer`, `parser`, `typechecker`, dan `errors` diambil dari repositori `rakoda-programming-language` dan dikunci di `src-tauri/Cargo.lock`. Untuk menarik versi terbaru:
```bash
cd src-tauri
cargo update -p runtime
```

Jika sedang mengembangkan compiler/runtime Rakoda secara bersamaan di komputer lokal, buka komentar blok `[patch]` di `src-tauri/Cargo.toml`:
```toml
[patch."https://github.com/resitdc/rakoda-programming-language.git"]
runtime = { path = "../../indonesia-programming-language/crates/runtime" }
```

### Pengujian & Pengecekan Kode
```bash
pnpm check-types                                   # Cek tipe TypeScript (tsc -b)
pnpm lint                                          # oxlint + ESLint boundaries
pnpm test                                          # Unit & integration test frontend (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml --lib   # Unit & integration test Rust
```

---

## CI/CD & Rilis

Workflow GitHub Actions berada di `.github/workflows/`:
- `ci.yml` — menjalankan `check-types`, `lint`, `test`, dan `cargo check` di setiap push/PR ke `main`.
- `build-windows.yml` — installer Windows (`.exe` / `.msi`).
- `build-macos.yml` — macOS Universal `.dmg`.
- `build-linux.yml` — paket Linux `.deb` dan `AppImage`.
- `build-apk.yml` — Android `.apk` (dan opsi `.aab` untuk Play Store lewat *workflow dispatch*).

Untuk memicu build rilis otomatis ke GitHub Releases, buat dan push tag versi:
```bash
git tag v0.0.4
git push origin v0.0.4
```

> **Android Signing**: agar APK rilis bisa di-update tanpa perlu uninstall versi lama, pastikan secret `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, dan `KEY_PASSWORD` sudah terisi di **GitHub Settings → Secrets and variables → Actions**.
>
> **Microsoft Store (MSIX)**: workflow `build-windows.yml` otomatis membuat paket `.msix` (tersimpan di GitHub Actions Artifact `rpl-studio-windows-msix`) yang siap diunggah ke Partner Center. Setelah reservasi nama aplikasi di Partner Center, isi Repository Variables `MSIX_PACKAGE_NAME`, `MSIX_PUBLISHER`, dan `MSIX_PUBLISHER_DISPLAY_NAME` di **GitHub Settings → Secrets and variables → Actions → Variables**.

---

## Branch & Riwayat

- `main` — versi aktif saat ini (Tauri v2 + Rust + React).
- `main-old` — arsip versi lama berbasis Flutter (disimpan sebagai referensi).

---

## Kebijakan Privasi

Aplikasi ini tidak mengirim informasi apa pun ke sistem jaringan lain kecuali jika secara eksplisit diminta oleh pengguna (misalnya mengunduh runtime, menggunakan Postman Lite, Rakoda Room, atau Antigravity AI).

---

## Lisensi

Dirilis di bawah [Lisensi MIT](LICENSE).

Dibuat oleh **Restu Dwi Cahyo** ([@resitdc](https://github.com/resitdc)).
