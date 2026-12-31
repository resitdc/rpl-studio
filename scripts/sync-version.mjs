#!/usr/bin/env node
/**
 * Syncs application version across:
 *   - package.json
 *   - src-tauri/tauri.conf.json
 *   - src-tauri/Cargo.toml
 *   - src-tauri/Cargo.lock
 *
 * Usage:
 *   node scripts/sync-version.mjs v0.0.5
 *   node scripts/sync-version.mjs studio-v0.0.5
 *   node scripts/sync-version.mjs 0.0.5
 *   GITHUB_REF_NAME=v0.0.5 node scripts/sync-version.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const rawInput = (process.argv[2] ?? process.env.GITHUB_REF_NAME ?? '').trim();
if (!rawInput) {
  console.error('Usage: node scripts/sync-version.mjs <version-or-tag>');
  process.exit(1);
}

const version = rawInput.replace(/^studio-v/i, '').replace(/^v/i, '');
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`Invalid semver version derived from "${rawInput}": "${version}"`);
  process.exit(1);
}

function updateJsonVersion(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const next = raw.replace(
    /("version"\s*:\s*")[^"]+(")/,
    `$1${version}$2`,
  );
  if (next === raw && !raw.includes(`"version": "${version}"`)) {
    throw new Error(`Could not find "version" field in ${relPath}`);
  }
  if (next !== raw) {
    fs.writeFileSync(fullPath, next, 'utf8');
    console.log(`Updated ${relPath} -> ${version}`);
  } else {
    console.log(`Unchanged ${relPath} (${version})`);
  }
}

function updateCargoToml(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const next = raw.replace(
    /(\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m,
    `$1${version}$2`,
  );
  if (next === raw && !raw.includes(`version = "${version}"`)) {
    throw new Error(`Could not find [package] version in ${relPath}`);
  }
  if (next !== raw) {
    fs.writeFileSync(fullPath, next, 'utf8');
    console.log(`Updated ${relPath} -> ${version}`);
  } else {
    console.log(`Unchanged ${relPath} (${version})`);
  }
}

function updateCargoLock(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  if (!fs.existsSync(fullPath)) return;
  const raw = fs.readFileSync(fullPath, 'utf8');
  const next = raw.replace(
    /(\[\[package\]\]\r?\nname = "rpl-studio"\r?\nversion = ")[^"]+(")/,
    `$1${version}$2`,
  );
  if (next === raw && !raw.includes(`name = "rpl-studio"\nversion = "${version}"`) && !raw.includes(`name = "rpl-studio"\r\nversion = "${version}"`)) {
    throw new Error(`Could not find rpl-studio package entry in ${relPath}`);
  }
  if (next !== raw) {
    fs.writeFileSync(fullPath, next, 'utf8');
    console.log(`Updated ${relPath} -> ${version}`);
  } else {
    console.log(`Unchanged ${relPath} (${version})`);
  }
}

updateJsonVersion('package.json');
updateJsonVersion('src-tauri/tauri.conf.json');
updateCargoToml('src-tauri/Cargo.toml');
updateCargoLock('src-tauri/Cargo.lock');
