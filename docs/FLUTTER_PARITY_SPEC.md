# RPL Studio — Exhaustive Flutter Parity Specification (`docs/FLUTTER_PARITY_SPEC.md`)

> **Dokumen Memori Permanen (Source of Truth):** Hasil audit baris-demi-baris seluruh 48 file kode RPL Studio versi Flutter (`main` branch).
> Wajib dibaca sebelum membangun atau mem-porting fitur apa pun di **RPL Studio v2 (Tauri v2)** agar tata letak, warna, interaksi, protokol jaringan, dan detail fiturnya benar-benar konsisten.

---

## 1. Visual Design System & Exact IDE Color Palette

Meskipun `ThemeProvider` mendefinisikan theme Light/Dark, seluruh layar IDE & Welcome versi Flutter menggunakan palet **VS Code Dark+** berikut:

| Peran UI | Hex | Penggunaan |
|---|---|---|
| Main Canvas / Editor / Active Tab | `#1E1E1E` | Welcome, ProjectScreen, Editor, Terminal bg, Active Tab, PDF Viewer, Dialogs |
| Side Panel / Cards / Dialogs / Tab Bar | `#252526` | Explorer, Search, Classroom, Recent Cards, Action Cards, Tab Bar bg, Modal |
| Inactive Tab / Sub-headers / Mobile Keybar | `#2D2D2D` | Inactive tabs, Live Code header, Mobile symbol toolbar |
| Toolbars / AppBars / DB Sub-headers | `#2D2D30` | Settings AppBar, Runtime AppBar, Database toolbar & cards |
| Top Title Bar | `#323233` | ProjectScreen Title Bar (`34px`) |
| Activity Bar / Address Bar / Snackbars | `#333333` | ActivityBar (`44px`), Browser Address Bar (`48px`), Icon boxes, Snackbars |
| Borders / Dividers / Search Inputs | `#3C3C3C` | Panel dividers (`1px`), Terminal top border, Card borders, Search input fill |
| Hover Surface | `#2A2D2E` / `#2A2A2E` | Tree row hover, Search match hover, Template card hover |
| Brand Primary Blue | `#2568E7` | Logo tint, Active tab top border (`2px`), Status bar bg, Primary buttons, Focus border |
| Accent Teal (Run / RPL / PHP / Tags) | `#4EC9B0` | Run icon, Open Project card, `.rpl` icon, Template tags, HTTP active tab underline |
| Accent Yellow (Runtime / Folder / QR) | `#DCDCAA` / `#E2C08D` | Runtime Manager card, Folder icon (`#E2C08D`), Edit Row button |
| Accent Sky Blue (Settings / Attrs) | `#9CDCFE` | Settings card, DevTools attribute names, SQL Editor button |
| Destructive Red / Errors | `#E53935` / `#FF6B6B` / `#F48771` | Exit/Delete buttons, Error text (`#F48771`), Error banner bg `#5A1D1D` |
| Search Match Highlight | `#623A18` | Background highlight di belakang teks hasil pencarian (bold white) |
| Inactive Icons / Gutter Line Numbers | `#858585` / `#6E7681` | ActivityBar inactive icons, Editor gutter `#6E7681`, active line `#C6C6C6` |
| Active Row / Selection | `#37373D` / `#094771` | Explorer selected row (`#37373D`), PlutoGrid/Network active row (`#094771`) |
| Fonts | `Inter` (UI), `JetBrains Mono` / `monospace` (Code) | UI body `12–13px`, Code default `13px` (`height: 1.6`), Terminal default `12px` |

---

## 2. Layout Hierarchy, Exact Dimensions & Responsive Breakpoints

### 2.1 Window & Breakpoints
- **Desktop Initial Window:** `1200 x 800`, centered, lalu `maximize()`.
- **Main Responsive Breakpoint:** `width < 600px` (`isMobile`).
  - **Activity Bar (`44px`):** Tetap di kiri pada Desktop **dan** Mobile (tidak pakai bottom nav bar atau Flutter Drawer).
  - **Side Panel (`240px` + `1px` `#3C3C3C` border):**
    - Desktop (`>= 600px`): inline di dalam `Row` (mendorong area editor ke kanan).
    - Mobile (`< 600px`): overlay melayang di atas editor (`left: 0, width: 241, elevation: 16`) dengan backdrop scrim `Colors.black45` yang bisa diklik untuk menutup.
  - **Live Code Split Pane:**
    - Desktop (`>= 600px`): Horizontal split 50/50 (Editor kiri, Live Code kanan, divider kiri `1px #3C3C3C`). Minimized strip: lebar `40px` vertikal.
    - Mobile (`< 600px`): Vertical split 50/50 (Editor atas, Live Code bawah, divider atas `1px #3C3C3C`). Minimized strip: tinggi `35px` horizontal.
  - **Mobile Keyboard Symbol Bar:** Muncul di atas keyboard virtual saat `isMobile && keyboardOpen` (`height: 40px`, bg `#2D2D2D`), berisi 16 tombol simbol monospace `16px`: `< > { } [ ] ( ) = " ' \` ; : , .` (mengirim ke PTY terminal jika terminal fokus, atau ke editor aktif).

### 2.2 Exact Pixel Dimensions
| Elemen | Dimensi |
|---|---|
| Top Title Bar (`ProjectScreen`) | `height: 34px`, bg `#323233`, padding horizontal `8px` |
| Activity Bar | `width: 44px`, bg `#333333`, item `44 x 44px`, active left border `2px` putih |
| Side Panel (Explorer / Search / Room) | `width: 240px` + `1px` border |
| Editor Tab Bar | `height: 35px`, bg `#252526`, active top border `2px #2568E7` |
| Bottom Terminal Panel | Minimized `29px` (`1px` border + `28px` header); Expanded = `terminalHeight` (default `170px`, range `150–500px`) |
| Editor Status Bar | `height: 22px`, bg `#2568E7`, padding horizontal `10px` |
| Welcome Content Container | `maxWidth: 600px`, padding `32px x 40px`, 2x2 Action Grid (`childAspectRatio: 1.6`, gap `12px`) |
| CreateProjectDialog | `maxWidth: 560px`, `maxHeight: 620px` (atau `85vh` jika layar `< 700px`), radius `16px` |
| Browser Address Bar / DevTools Header | Address bar `48px` (`#333333`), DevTools header `35px` (`#252526`), split 60/40 |
| Database Sidebar / Toolbar / Tab Bar | Sidebar `240px` desktop (`280px` overlay mobile), toolbar `40px`, tab bar `35px`, pagination `28px` |

---

## 3. Welcome Screen & Identity Onboarding

### 3.1 Identity (`IdentityService` + `IdentityDialog`)
- **Storage:** `identity_uuid` (auto-generated UUID v4), `identity_name`, `identity_avatar` (seed untuk Dicebear `https://api.dicebear.com/9.x/adventurer/png?seed=<encoded>`, default `'🐼'`).
- **First Launch:** Jika belum punya nama, muncul modal non-dismissible `"Selamat Datang di RPL Studio!"` dengan input `"Nama Tampilan:"` dan tombol `"Simpan & Lanjutkan"`. (Saat disimpan, `name` juga dipakai sebagai seed `avatar`).
- **Profile Edit:** Bisa diubah ulang lewat kartu `"Profil Anda"` di layar Pengaturan (`"Ubah Profil"`, bisa dibatalkan).

### 3.2 Welcome Screen (`WelcomeScreen`)
1. **Header:** Logo `rakoda-white.svg` (`64x64`, tint `#2568E7`), judul `'RPL STUDIO'` (`28px` bold, `letterSpacing: 4`), subjudul `'IDE Resmi Rakoda Programming Language'`.
2. **2x2 Action Cards:**
   - **Buat Project** (`#2568E7`, `'Buat project baru'`) → `CreateProjectDialog`
   - **Buka Project** (`#4EC9B0`, `'Buka folder project'`) → Native folder picker → `ProjectScreen`
   - **Pengelola Runtime** (`#DCDCAA`, `'Kelola bahasa & SDK'`) → `RuntimeManagerScreen`
   - **Pengaturan** (`#9CDCFE`, `'Pengaturan aplikasi'`) → `SettingsScreen`
3. **Recent Projects (`'PROJECT TERAKHIR'`, max 10, sorted `lastOpened` desc):**
   - Setiap item: icon box `36x36` `#333333`, nama project, path + waktu relatif (`Baru saja`, `Nm yang lalu`, `Nj yang lalu`, `Nh yang lalu`, `Nw yang lalu`), tombol **Export ke ZIP** (skip dotfile & `build*`, simpan `<name>_<epoch>.zip`), dan tombol **Hapus dari recent**.

### 3.3 Create Project Wizard (2 Langkah — 21 Template)
- **Step 1 (Pilih Template):** Search input (`'Cari template...'`) + Filter Chips (`Semua`, `Rakoda`, `HTML`, `PHP`, `Node.js`, `Python`, `Java`). **Runtime Gating:** Kategori & template yang membutuhkan runtime (`php`, `node`, `python`, `java`) otomatis disembunyikan bila runtime-nya belum terpasang (`Rakoda` & `HTML` selalu tampil).
- **Step 2 (Konfigurasi):** Nama Project, Lokasi (default `<Documents>/RPLProjects` + Browse), toggle **JavaScript / TypeScript** (untuk React/Vue/Next/Express/Nest), toggle **MySQL / SQLite** (untuk WordPress).
- **Daftar Lengkap 21 Template:**
  - **Rakoda:** `Kosong (Rakoda)` (`main.rpl`)
  - **HTML (semua aset CSS/JS offline bundled):** `Kosong (HTML)`, `Bootstrap (HTML)` (v5.3.3), `Tailwind (HTML)`, `Bulma (HTML)`, `Foundation (HTML)`, `Semantic UI (HTML)`
  - **PHP:** `Kosong (PHP)`, `WordPress` (unduh `wordpress.org/latest.zip` + opsi SQLite otomatis mengunduh `wp-sqlite-db` & bikin `wp-config.php` dengan `WP_HOME`/`WP_SITEURL` dinamis), `CodeIgniter 4` (v4.4.7), `CodeIgniter 3` (v3.1.13), `Laravel 12` (11.x zip + `README_FIRST.md`), `Laravel 10` (10.x zip + `README_FIRST.md`)
  - **Node.js:** `Kosong (Node.js)`, `React`, `Vue 3`, `Next.js`, `Express` (generator manual JS/TS lengkap dengan `package.json`), `NestJS`
  - **Python:** `Kosong (Python)` (`main.py`)
  - **Java:** `Kosong (Java)` (`Main.java`)

---

## 4. IDE Workbench (`ProjectScreen`)

### 4.1 Activity Bar (Urutan Persis Atas → Bawah)
1. **Explorer** (`WorkspaceType.editor`, side panel `FileExplorer` + Drag-and-Drop file import)
2. **Search** (`WorkspaceType.editor`, side panel `SearchPanel` dengan Search & Replace All)
3. **Browser** (`WorkspaceType.browser` — full workspace)
4. **HTTP Client** (`WorkspaceType.http` — full workspace)
5. **Database** (`WorkspaceType.database` — full workspace dengan sidebar internal)
6. **Room** (`WorkspaceType.editor`, side panel `ClassroomPanel`)
7. *(Spacer)*
8. **Settings** (bawah — navigasi ke layar Pengaturan)

> Klik icon aktif pada panel sidebar akan menutup/toggle sidebar.

### 4.2 Top Title Bar (`34px`)
- **Kiri:** Tombol Back (`'Kembali ke Welcome'`) → dialog `'Konfirmasi Keluar'` (memutus Room bila terhubung).
- **Tengah:** Nama project (atau input `'Cari di file ini...'` `260x24` saat local search aktif).
- **Kanan (saat di Editor & ada tab terbuka):**
  - **Undo**, **Redo**, **Simpan** (aktif biru `#2568E7` jika file `isModified`)
  - **Atur Port Server** (muncul saat file `.html` atau project PHP web & server belum jalan; default port `8000`, range `1–65535`)
  - **Run / Stop Server:**
    - Jika konteks web server (`.html` atau project PHP dengan `wp-config.php`/`artisan`/`spark`/`index.php` dan bukan script): menyalakan static HTTP server / PHP built-in server (`-S 0.0.0.0:<port> -t <root>`), mencetak URL Lokal & LAN ke terminal, otomatis pindah ke tab **Browser** (`http://localhost:<port>/...`).
    - Jika konteks kode biasa: membuka terminal, mencetak `>_ run <file>`, menjalankan `.rpl` via Rust `runtime::execute_string` atau bahasa lain via `CodeExecutorService` (jika >1 versi runtime terpasang, tampil dialog `'Pilih Versi <LANG>'`). Setelah selesai, menjalankan **Auto-Detect Image Popup** (mendeteksi gambar baru `.png/.jpg/.webp/.gif/.bmp` yang dibuat di folder file, lalu menampilkan dialog `'Output Gambar'` dengan tombol `'Buka di Tab'`).

### 4.3 File Explorer (`FileExplorer`)
- **Header (`32px`):** `'EXPLORER'` + 4 tombol: **New File**, **New Folder**, **Import File**, **Refresh**.
- **Tree Rules:** Folder di atas lalu file (alfabetis), sembunyikan dotfile (`.`), lazy load saat expand, highlight seleksi `#37373D`, hover `#2A2D2E`.
- **File Watcher:** Memantau perubahan folder dengan debounce `300ms` (otomatis nonaktif di Low-End Mode).
- **Context Menu (Klik kanan Desktop / Long-press Bottom Sheet Mobile):** **Rename** dan **Delete** (dengan dialog konfirmasi).
- **Klik File Khusus:**
  - `.db`, `.sqlite`, `.sqlite3` → otomatis mendaftarkan koneksi SQLite dan membuka workspace **Database**.
  - `.pdf` → `PdfViewerWidget` (dark `#1E1E1E`, toolbar `'Halaman X dari Y'`, Prev/Next).
  - `.csv`, `.xls`, `.xlsx` → `SpreadsheetViewerWidget` (tabel grid multi-sheet).
  - `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp` → `InteractiveViewer` (zoom `0.1x–10x`).
  - Binary tak didukung (`zip, tar, gz, exe, dll, so, dylib`) → diabaikan.
- **Auto-Open saat Project Dibuka:** Prioritas `main.rpl`, `index.html`, `index.php`, `main.py`, `app.py`, `index.js`, `index.ts`, `main.js`, `main.ts`, `Main.java`, `README_FIRST.md`, `README.md`, `wp-config.php`, `wp-config-sample.php`.

### 4.4 Code Editor, Tabs, Status Bar & Syntax Rakoda
- **EditorTabBar (`35px`):** Auto-scroll tab aktif ke tengah, icon bahasa per ekstensi, dirty dot `#E8E8E8` jika `isModified`, tombol close (konfirmasi `'Simpan Perubahan?'` jika modified; jika tab terakhir ditutup → konfirmasi keluar ke Welcome). Di Low-End Mode, maksimal 2 tab terbuka bersamaan.
- **Syntax Themes (6 tema):** `VS2015` (default), `Monokai`, `Monokai Sublime`, `Dracula`, `GitHub`, `Atom One Dark` — root background selalu `#1E1E1E`.
- **Syntax Rakoda (`.rpl` & `.rpl.html`):**
  - Keywords: `jika`, `tidak`, `maka`, `selama`, `ulangi`, `dalam`, `selesai`, `coba`, `tangkap`, `lempar`, `impor`, `gabung`, `pakai`, `buat`, `fungsi`, `kembalikan`, `adalah`, `bukan`, `ini`, `dan`, `atau`
  - Literals: `benar`, `salah`, `kosong`
  - Built-ins: `cetak`, `tampilkan`, `baca`, `panjang`, `string`, `angka`, `waktu`, `kripto`, `json`, `list`, `db`, `web`, `matematika`
  - Comments: `// ...`
  - Strings: `"..."` dan `` `...` `` (dengan escape `\.`)
  - Embedded `.rpl.html`: HTML + blok `<?rpl ... ?>` dan `{{ ... }}`
- **Fitur Editor:**
  - Auto-close HTML tags (`.html`, `.xml`, `.rpl`, mengecualikan 14 void elements: `area, base, br, col, embed, hr, img, input, link, meta, param, source, track, wbr`).
  - Auto-save debounce `500ms` (bila `isAutoSave` aktif).
  - Shortcuts: `Ctrl/Cmd+S` (Simpan), `Ctrl/Cmd+=` & `Ctrl/Cmd+-` (Zoom font `8–48px`), `Ctrl/Cmd+]` & `Ctrl/Cmd+[` (Indent/Outdent 2 spasi), `Alt+Up/Down` (Pindah baris), `Alt+Shift+Up/Down` (Duplikasi baris), `Ctrl/Cmd+Shift+K` (Hapus baris), `Ctrl/Cmd+W` (Tutup tab), `Ctrl/Cmd+J` (Toggle terminal).
  - *(Keunggulan Tauri v2: pakai Monaco Editor sehingga buka file besar seperti `bootstrap.js` langsung virtualized 60 FPS tanpa perlu mematikan syntax highlighting!)*
- **Status Bar (`22px`, `#2568E7`):** Kiri = Bahasa + `UTF-8`; Kanan = `Ln X, Col Y` + indikator modified dot.

### 4.5 Global Search Panel (`SearchPanel`)
- Input `'Search'` + chevron toggle input `'Replace'` + tombol `'Replace All'`.
- Rekursif melewati dotfile/dotdir, `['build', 'ios', 'android', 'macos', 'node_modules']`, dan file biner.
- Menampilkan ringkasan `'X hasil di Y file'`, tree per file dengan badge jumlah match, highlight match `#623A18`, klik baris langsung membuka file dan melompat ke nomor baris tersebut.

### 4.6 Integrated Terminal & Local HTTP Server
- **Terminal:** Single instance di bawah editor (`height: 29px` minimized, `settings.terminalHeight` expanded), tombol **Copy Output** dan **Clear**.
  - Desktop: Real PTY (`portable-pty` + `xterm.js`), auto-inject PATH semua runtime terpasang (`node`, `php`, `python`, `java`), auto-detect URL `http://(localhost|127.0.0.1):\d+` lalu muncul snackbar `'Web Server terdeteksi berjalan di ...'` dengan tombol `'BUKA BROWSER'`.
  - Mobile/Fallback: Output console + command runner aman.
- **Local HTTP Server:**
  - Static server: `GET` only, CORS `*`, `Cache-Control: no-cache`, guard `..` → `403`, auto `/index.html`, port default `8000` (fallback ephemeral `0`).
  - PHP Server: `php -d opcache.enable=0 -d opcache.enable_cli=0 -d error_reporting=22527 -S 0.0.0.0:<port> -t <root>` + auto-create WordPress MU-plugin `wp-content/mu-plugins/rpl_studio_compat.php` (menonaktifkan View Transitions API di WebView).

---

## 5. Runtime Manager

- **Manifest URL:** `https://raw.githubusercontent.com/resitdc/rakoda-runtime/main/manifest/runtime.json` (`GET`, timeout `10s`).
- **Schema JSON:** `{ "<runtimeKey>": { "latest": "...", "versions": { "<ver>": { "<os>": { "<arch>": { "url": "...", "sha256": "...", "size": 0 } } } } } }` (`os`: `windows|macos|linux|android`, `arch`: `x64|arm64`).
- **UI:** Flat list kartu `#1A1A20` (radius `16px`) untuk semua kombinasi runtime × versi (sorted descending). Setiap kartu punya accent color per bahasa (`node #68A063`, `php #777BB4`, `python #3776AB`, `ruby #CC342D`, `go #00ADD8`, `rust #DEA584`, `java #ED8B00`), badge versi, status kompatibilitas OS/Arch, tombol **Unduh** (dengan progress bar unduh & ekstrak), badge hijau **Terpasang**, dan tombol **Hapus** (dengan dialog konfirmasi).
- **Install Path:** `<AppSupportDir>/runtimes/<language>-<version>/`.
- **PHP Auto-Config:** Otomatis mencari/menyalin `php.ini`, mengaktifkan 17 ekstensi (`mysqli, pdo_mysql, pgsql, pdo_pgsql, sqlite3, pdo_sqlite, curl, mbstring, openssl, fileinfo, gd, zip, intl, exif, sodium, ftp, bz2`), `extension_dir = "ext"`, dan menonaktifkan `opcache`.
- **Code Execution (`CodeExecutorService`):** Timeout `10 detik`, working directory = folder file, menjalankan temp file dengan argumen khusus (`php -d opcache...`, `go run`, `kt -script`, dll.).

---

## 6. Browser Workspace & DevTools Panel

### 6.1 Browser Workspace
- **Address Bar (`48px`, `#333333`):** Tombol Back, Forward, Reload + URL input (`#252526`, border `#434343`, hint `'Cari atau masukkan alamat website...'`).
- **Smart URL Resolution:** `rpl://browser` (halaman start gelap dengan logo Rakoda pulsing & kotak pencarian Google), `localhost`/`127.0.0.1`/`0.0.0.0` → prepend `http://`, domain bertitik tanpa spasi → prepend `https://`, teks lain → pencarian Google.
- **Loading bar:** `2px` `#2568E7` di bawah address bar.
- **Vertical Split:** WebView (60%) + DevTools (40% saat expanded, `35px` saat minimized).

### 6.2 DevTools Panel (4 Tab)
1. **Elements:** Interactive collapsible DOM tree (auto-expand `html`, `head`, `body`) dengan syntax color tag `#569CD6`, attr `#9CDCFE`, value `#CE9178`, text `#D4D4D4`.
2. **Console:** Toolbar Clear, log list dengan warna per level (`[ERROR]` `#F48771`, `[WARN]` `#CCA700`, `> ` `#9CDCFE`, `< ` `#D4D4D4`), dan JS eval prompt (`Enter JavaScript code...`).
3. **Network:** Filter pills (`All`, `Fetch/XHR`, `Doc`, `CSS`, `JS`, `Img`, `Media`), tabel `Name | Method | Status`, detail panel (50/50 di desktop `>= 600px`, full view di mobile `< 600px`) dengan sub-tab `Headers` (`General`, `Response Headers`, `Request Headers`), `Payload`, dan `Response`. *(Catatan perbaikan dari bug Flutter: pastikan kita meng-update row `Pending` daripada menduplikasi row, membaca `contentType` dengan key yang benar, dan langsung mengekstrak data saat DevTools dibuka tanpa harus reload.)*
4. **Application:** Tabel CRUD **Cookies** (`Name | Value | Actions`) dan **Local Storage** (`Key | Value | Actions`) dengan inline add, inline edit, dan delete.

---

## 7. HTTP Workspace (Postman-Like Client)

- **Top Address Bar (`#252526`):** Dropdown HTTP Method berwarna (`GET` green, `POST` orange, `PUT` blue, `PATCH` purpleAccent, `DELETE` red) + URL input (default `https://jsonplaceholder.typicode.com/todos/1`) + tombol `'Kirim'` (`#2568E7`).
- **50/50 Vertical Split:**
  - **Request Panel (Atas):** 3 tab (underline aktif `#4EC9B0`):
    1. **Params:** Query Params (checkbox + Key + Value + Delete, sinkron 2 arah dengan URL) + Path Variables (`:param` otomatis diekstrak dari path URL — *perbaikan dari bug Flutter: abaikan angka port seperti `:8080`!*).
    2. **Headers:** Key-Value table (default `Accept: application/json`).
    3. **Body:** Radio `'None'` (`'Request ini gapunya body'`), `'JSON'` (multiline monospace + auto header `Content-Type: application/json`), `'Form-Data'` (key-value table).
  - **Response Panel (Bawah):** 2 tab (`Body`, `Headers`) + kanan bar menampilkan `Status: 200` (hijau 2xx / merah), `Time: X ms` (oranye), `Size: X B` (biru), dan tombol **Copy Response**. Body otomatis pretty-print JSON dengan syntax highlighting mengikuti tema editor.

---

## 8. Classroom / Live Share (Kompatibilitas Wajib dengan `rakoda-extension-room` VSCode!)

### 8.1 Protokol Jaringan
- **Transport:** Raw **TCP** newline-delimited UTF-8 JSON (`json + "\n"`), port ephemeral (`0`).
- **Custom Room Discovery (UDP Broadcast):** Port **`45222`**. Student kirim `FIND:<roomCode>` ke `255.255.255.255:45222` (4x interval `200ms`, timeout `2s`); Host balas `FOUND:<tcpPort>`.
- **Prioritas Interface IP Lokal:** WiFi (`wi-fi/wifi/wlan/en0`) score `0` → Ethernet (`eth/ethernet/en`) score `1` → Default `50` → Virtual (`virtual/vmware/vbox/wsl/vethernet`) score `100`.

### 8.2 Algoritma Base32 Room Code (WAJIB IDENTIK!)
- **Alphabet (Crockford 32-char, tanpa `I, L, O, U`):** `"0123456789ABCDEFGHJKMNPQRSTVWXYZ"`
- **Encode `(ip, port)`:** 4 byte IPv4 + 2 byte big-endian port = 6 byte (12 hex char) → `BigInt` → konversi basis 32 → jika panjang `> 5`, sisipkan `-` di tengah (`len / 2`).
- **Decode `code`:** Hapus `-` & spasi, uppercase, koreksi typo (`O→0`, `I→1`, `L→1`, `U→V`) → `BigInt` → pad 12 hex char → 4 oktet IPv4 + 2 byte port.

### 8.3 Daftar `eventType` JSON
1. `join` (Student → Host): `{ uuid, name, avatar, text: "", eventType: "join" }`
2. `students_list` (Host → All): `{ eventType: "students_list", students: [{ uuid, name, avatar }] }`
3. `chat` (Bidirectional): `{ uuid, name, avatar, text, fileName?, fileBase64?, eventType: "chat" }` (lampiran max **20 MB**, disimpan lokal ke `<project>/.rpl_studio/chat.db` SQLite).
4. `live_code` (Host → All, saat `isLiveCodeSharingEnabled`): `{ uuid, name, avatar, text: code, fileName, selectionStart, selectionEnd, eventType: "live_code" }`.
5. `hide_live_code` (Host → All): menyembunyikan split Live Code di siswa.
6. `request_code_stream` (Host → All): `uuid` berisi `targetStudentUuid`, `text` berisi `"true"` / `"false"`.
7. `student_live_code` (Student → Host): sama seperti `live_code`, tampil di host dengan label `"Siswa: <name>"`.
8. `terminal_output` (Host → All): `{ ..., text: output, eventType: "terminal_output" }` → membuka terminal siswa dan mencetak teks berwarna Cyan ANSI (`\x1b[36m`).

### 8.4 Classroom Panel UI (`300px`, `#252526`)
- **Lobby (Disconnected):** Mode default Join (`Masukkan Kode Room...` + `'Gabung ke Room'`), toggle ke Host (`Nama Room (Opsional)` + `'Buat Room Baru'`).
- **Active Room:** Header kode room (hijau `#69F0AE` + tombol copy) + badge `HOST` + switch `Live Code` (khusus Host) + tombol Logout.
- **2 Tab:** `Siswa (N)` (daftar avatar Dicebear + dot Online; Host bisa klik siswa untuk menonton kode siswa secara live!) dan `Chat (N)` (bubble chat, download lampiran, tombol attach max 20MB, Enter kirim / Shift+Enter baris baru, tombol kirim bulat `#00A884`).

---

## 9. Database Workspace & Explorer

- **Engines:** `SQLite`, `MySQL` (default `127.0.0.1:3306`, user `root`), `PostgreSQL` (default `localhost:5432`, db `postgres`).
- **Persistence:** `<project>/.rpl_studio/connections.json` dan `<project>/.rpl_studio/query_history.json`.
- **Sidebar (`240px` desktop / `280px` overlay mobile):** Tree 4 level: `Connection` → `Database` → (`Schema` khusus Postgres) → `Table`. Context menu (long-press / klik kanan): `Query History`, `Open SQL Editor`, `Refresh`, `Create Table` (db/schema), `View Data` & `Drop Table` (table), `Edit Connection` & `Delete Connection` (connection).
- **5 Jenis Tab di Database Workspace:**
  1. **Table Data:** Sub-tab `Data | Structure`, tombol CRUD berbasis dialog (**Insert Row**, **Edit Row**, **Delete Row** — saat baris dipilih), `Refresh`, data grid read-only dengan pagination (`LIMIT 100`, atau `20` di Low-End Mode — *perbaiki bug tombol Next di Low-End Mode!*).
  2. **Table Structure:** Menampilkan schema kolom (`PRAGMA table_info` / `DESCRIBE` / `information_schema.columns`).
  3. **SQL Editor:** Editor SQL (`180px`) dengan autocompletion nama tabel & kolom + tombol `Run`, menampilkan hasil grid atau `Affected rows`, otomatis mencatat ke Query History.
  4. **Database Info:** Kartu daftar database/schema/tabel + tombol `'Buat Tabel'` (dialog visual nama tabel + daftar kolom dengan chip `Primary Key`, `Not Null`, `Auto Increment`, `Unique`) + `'SQL Editor'`.
  5. **Query History:** Daftar riwayat query (terbaru di atas) + waktu relatif + tombol `'Clear History'`.

---

## 10. Settings (`SettingsScreen` & `SettingsState`)

| Key (`SharedPreferences`) | Default | Kontrol UI |
|---|---|---|
| `setting_low_end_mode` | `false` | Switch — Mode Ringan (nonaktif animasi, max 2 tab, hapus WebView inactive, cap terminal 70 baris, cap query 20 baris) |
| `setting_auto_save` | `false` | Switch — Auto Save (debounce `500ms`) |
| `setting_auto_close_html_tags` | `true` | Switch — Auto Close HTML Tags |
| `setting_word_wrap` | `false` | *(Di Tauri/Monaco bisa langsung diekspos sebagai Switch!)* |
| `setting_editor_font_size` | `13.0` | Slider `10–30 px` |
| `setting_editor_theme` | `'VS2015'` | Dropdown (`VS2015`, `Monokai`, `Monokai Sublime`, `Dracula`, `GitHub`, `Atom One Dark`) |
| `setting_terminal_font_size` | `12.0` | Shortcut `Ctrl/Cmd +/-` (`8–48 px`) |
| `setting_terminal_height` | `170.0` | Slider `150–500 px` |
