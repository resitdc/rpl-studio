#!/usr/bin/env node
/**
 * Downloads, SHA-512 verifies, and stages the official Google Antigravity CLI
 * `android_arm64` binary as `jniLibs/arm64-v8a/libagy.so` so Android 10+
 * extracts it into `nativeLibraryDir` where SELinux permits execution.
 *
 * Usage:
 *   node scripts/prepare-android-agy.mjs          # fetch if missing/outdated
 *   node scripts/prepare-android-agy.mjs --clean  # remove staged libagy.so
 *   RPL_SKIP_AGY_BUNDLE=true node scripts/prepare-android-agy.mjs
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const MANIFEST_URL =
  'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/android_arm64.json';
const JNI_ARM64_DIR = path.join(
  REPO_ROOT,
  'src-tauri',
  'gen',
  'android',
  'app',
  'src',
  'main',
  'jniLibs',
  'arm64-v8a',
);
const TARGET_SO = path.join(JNI_ARM64_DIR, 'libagy.so');
const VERSION_FILE = path.join(JNI_ARM64_DIR, '.libagy.version');
const ACCEPTED_ENTRY_NAMES = new Set(['antigravity', 'agy']);

function isAcceptedBinaryName(rawName) {
  const base = path.posix.basename(rawName.replace(/\\/g, '/'));
  return ACCEPTED_ENTRY_NAMES.has(base);
}

/**
 * Streams a `.tar.gz` Buffer and extracts the first matching Antigravity binary
 * directly to `destPath` without buffering the uncompressed ~280 MB ELF in RAM.
 * Supports USTAR prefix, GNU LongLink ('L'), PAX extended headers ('x'), and write backpressure.
 */
async function extractBinaryFromTarGz(archiveBuffer, destPath) {
  return new Promise((resolve, reject) => {
    const gunzip = createGunzip();
    const source = Readable.from(archiveBuffer);

    let headerBuf = Buffer.alloc(0);
    let mode = 'header'; // 'header' | 'file' | 'meta' | 'skip' | 'done'
    let metaKind = ''; // 'gnu' | 'pax'
    let metaChunks = [];
    let pendingLongName = null;
    let remaining = 0;
    let padBytes = 0;
    let extracted = false;
    let outStream = null;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (outStream) {
        outStream.destroy();
        outStream = null;
      }
      source.destroy();
      gunzip.destroy();
      reject(err);
    };

    const finishSuccess = () => {
      if (settled) return;
      settled = true;
      resolve(true);
    };

    const parsePaxPath = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split('\n')) {
        const sp = line.indexOf(' ');
        if (sp === -1) continue;
        const kv = line.slice(sp + 1);
        if (kv.startsWith('path=')) {
          return kv.slice(5);
        }
      }
      return null;
    };

    const processChunk = (chunk) => {
      let offset = 0;
      while (offset < chunk.length && mode !== 'done') {
        if (mode === 'header') {
          const needed = 512 - headerBuf.length;
          const slice = chunk.subarray(offset, offset + needed);
          headerBuf = headerBuf.length === 0 ? slice : Buffer.concat([headerBuf, slice]);
          offset += slice.length;

          if (headerBuf.length < 512) break;

          let allZero = true;
          for (let i = 0; i < 512; i += 1) {
            if (headerBuf[i] !== 0) {
              allZero = false;
              break;
            }
          }
          if (allZero) {
            mode = 'done';
            break;
          }

          const baseNameRaw = headerBuf.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
          const prefixRaw = headerBuf.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
          const ustarName = prefixRaw ? `${prefixRaw}/${baseNameRaw}` : baseNameRaw;
          const sizeRaw = headerBuf.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
          const typeFlag = headerBuf[156];
          const size = sizeRaw ? parseInt(sizeRaw, 8) : 0;
          headerBuf = Buffer.alloc(0);

          if (!Number.isFinite(size) || size < 0) {
            fail(new Error(`Ukuran entri tar tidak valid: ${sizeRaw}`));
            return;
          }

          padBytes = (512 - (size % 512)) % 512;
          remaining = size;

          if (typeFlag === 76 || typeFlag === 120) {
            // GNU LongLink ('L') or PAX extended header ('x')
            metaKind = typeFlag === 76 ? 'gnu' : 'pax';
            metaChunks = [];
            mode = 'meta';
            continue;
          }

          const effectiveName = pendingLongName ?? ustarName;
          pendingLongName = null;

          const isRegularFile = typeFlag === 0 || typeFlag === 48; // '\0' or '0'
          if (isRegularFile && !extracted && isAcceptedBinaryName(effectiveName)) {
            outStream = fs.createWriteStream(destPath, { mode: 0o755 });
            outStream.on('error', fail);
            mode = 'file';
          } else {
            mode = 'skip';
          }
        } else if (mode === 'file' || mode === 'meta' || mode === 'skip') {
          if (remaining > 0) {
            const take = Math.min(remaining, chunk.length - offset);
            const slice = chunk.subarray(offset, offset + take);
            if (mode === 'file' && outStream) {
              const canContinue = outStream.write(slice);
              if (!canContinue) {
                gunzip.pause();
                outStream.once('drain', () => {
                  if (!settled) gunzip.resume();
                });
              }
            } else if (mode === 'meta') {
              metaChunks.push(Buffer.from(slice));
            }
            offset += take;
            remaining -= take;
          }

          if (remaining === 0) {
            if (mode === 'file' && outStream) {
              const closing = outStream;
              outStream = null;
              extracted = true;
              mode = 'done';
              closing.end(() => finishSuccess());
              return;
            }
            if (mode === 'meta') {
              const metaBuf = Buffer.concat(metaChunks);
              metaChunks = [];
              if (metaKind === 'gnu') {
                pendingLongName = metaBuf.toString('utf8').replace(/\0.*$/, '');
              } else if (metaKind === 'pax') {
                const paxPath = parsePaxPath(metaBuf);
                if (paxPath) pendingLongName = paxPath;
              }
            }
            if (padBytes > 0) {
              const skipPad = Math.min(padBytes, chunk.length - offset);
              offset += skipPad;
              padBytes -= skipPad;
            }
            if (padBytes === 0) {
              mode = 'header';
            }
          }
        }
      }
    };

    gunzip.on('data', processChunk);
    gunzip.on('error', fail);
    source.on('error', fail);
    gunzip.on('end', () => {
      if (settled) return;
      if (extracted && !outStream) {
        finishSuccess();
      } else if (!extracted) {
        fail(new Error('Binary `antigravity`/`agy` tidak ditemukan di dalam arsip Android.'));
      }
    });

    source.pipe(gunzip);
  });
}

async function main() {
  const args = new Set(process.argv.slice(2));

  if (args.has('--clean')) {
    fs.rmSync(TARGET_SO, { force: true });
    fs.rmSync(VERSION_FILE, { force: true });
    console.log('[android-agy] Removed staged libagy.so');
    return;
  }

  if (process.env.RPL_SKIP_AGY_BUNDLE === 'true') {
    console.log('[android-agy] RPL_SKIP_AGY_BUNDLE=true — skipping libagy.so staging.');
    return;
  }

  console.log('[android-agy] Checking latest android_arm64 Antigravity CLI manifest...');
  const manifestRes = await fetch(MANIFEST_URL, {
    headers: { 'User-Agent': 'RPL-Studio/6.0' },
  });
  if (!manifestRes.ok) {
    throw new Error(`Failed to fetch manifest (${manifestRes.status} ${manifestRes.statusText})`);
  }
  const manifest = await manifestRes.json();
  const { version, url, sha512 } = manifest;
  if (!version || !url) {
    throw new Error('Invalid Antigravity android_arm64 manifest payload.');
  }

  const cachedVersion = fs.existsSync(VERSION_FILE)
    ? fs.readFileSync(VERSION_FILE, 'utf8').trim()
    : '';
  if (cachedVersion === version && fs.existsSync(TARGET_SO)) {
    const stat = fs.statSync(TARGET_SO);
    if (stat.size > 1_000_000) {
      console.log(
        `[android-agy] Using cached libagy.so v${version} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`,
      );
      return;
    }
  }

  console.log(`[android-agy] Downloading Antigravity CLI v${version} for android_arm64...`);
  const archiveRes = await fetch(url, {
    headers: { 'User-Agent': 'RPL-Studio/6.0' },
  });
  if (!archiveRes.ok) {
    throw new Error(`Failed to download archive (${archiveRes.status} ${archiveRes.statusText})`);
  }
  const archiveBuffer = Buffer.from(await archiveRes.arrayBuffer());

  if (!sha512 || !String(sha512).trim()) {
    throw new Error('Missing SHA-512 checksum in android_arm64 Antigravity manifest.');
  }
  const actualHash = createHash('sha512').update(archiveBuffer).digest('hex');
  if (actualHash.toLowerCase() !== String(sha512).trim().toLowerCase()) {
    throw new Error('SHA-512 checksum mismatch for android_arm64 Antigravity archive.');
  }
  console.log('[android-agy] SHA-512 verified.');

  fs.mkdirSync(JNI_ARM64_DIR, { recursive: true });
  const tempSo = `${TARGET_SO}.tmp`;
  fs.rmSync(tempSo, { force: true });

  console.log('[android-agy] Extracting binary -> jniLibs/arm64-v8a/libagy.so ...');
  await extractBinaryFromTarGz(archiveBuffer, tempSo);
  fs.chmodSync(tempSo, 0o755);
  fs.renameSync(tempSo, TARGET_SO);
  fs.writeFileSync(VERSION_FILE, `${version}\n`, 'utf8');

  const finalStat = fs.statSync(TARGET_SO);
  console.log(
    `[android-agy] Ready: libagy.so v${version} (${(finalStat.size / 1024 / 1024).toFixed(1)} MB)`,
  );
}

main().catch((err) => {
  console.error('[android-agy] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
