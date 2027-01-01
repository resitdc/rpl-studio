#!/usr/bin/env node
/**
 * Builds an unsigned Microsoft Store-ready MSIX package from the compiled
 * Tauri Windows x64 binary (`rpl-studio.exe`) and Windows Store tile icons.
 *
 * Microsoft Partner Center accepts unsigned `.msix` packages and automatically
 * re-signs them with Microsoft's trusted Store certificate during certification.
 *
 * Environment variables (set via GitHub Repository Variables once registered
 * in Microsoft Partner Center -> Product management -> Product Identity):
 *   - MSIX_PACKAGE_NAME           (default: "Rakoda.RPLStudio")
 *   - MSIX_PUBLISHER              (default: "CN=Restu Dwi Cahyo")
 *   - MSIX_PUBLISHER_DISPLAY_NAME (default: "Restu Dwi Cahyo")
 *   - MSIX_OUTPUT_DIR             (default: "msix-assets")
 *   - MSIX_EXE_PATH               (default: "src-tauri/target/x86_64-pc-windows-msvc/release/rpl-studio.exe")
 *
 * Flags:
 *   --stage-only   Generate the staging folder + AppxManifest.xml without
 *                  running Windows `makeappx.exe` (useful for local verification).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const stageOnly = process.argv.includes('--stage-only');

const pkgJson = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'),
);
const rawVersion = String(pkgJson.version ?? '0.0.1');
const msixVersion = toMsixVersion(rawVersion);

const packageName = (process.env.MSIX_PACKAGE_NAME || 'Rakoda.RPLStudio').trim();
const publisher = (process.env.MSIX_PUBLISHER || 'CN=Restu Dwi Cahyo').trim();
const publisherDisplayName = (
  process.env.MSIX_PUBLISHER_DISPLAY_NAME || 'Restu Dwi Cahyo'
).trim();
const displayName = 'RPL Studio';
const description =
  'Cross-platform IDE for Rakoda Programming Language and Software Engineering education.';

const exePath = path.resolve(
  repoRoot,
  process.env.MSIX_EXE_PATH ||
    'src-tauri/target/x86_64-pc-windows-msvc/release/rpl-studio.exe',
);
const iconsDir = path.join(repoRoot, 'src-tauri', 'icons');
const stagingDir = path.join(repoRoot, 'src-tauri', 'target', 'msix-staging');
const assetsDir = path.join(stagingDir, 'Assets');
const outputDir = path.resolve(
  repoRoot,
  process.env.MSIX_OUTPUT_DIR || 'msix-assets',
);
const outputFile = path.join(
  outputDir,
  `RPL-Studio-v${rawVersion}-win-x64.msix`,
);

function toMsixVersion(semver) {
  const core = semver.split('-')[0].split('+')[0];
  const parts = core.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length < 3 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 65535)) {
    throw new Error(`Invalid semver for MSIX 4-part version: "${semver}"`);
  }
  // Microsoft Store reserves the 4th (revision) segment and expects ".0".
  return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function buildAppxManifestXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity
    Name="${escapeXml(packageName)}"
    Publisher="${escapeXml(publisher)}"
    Version="${escapeXml(msixVersion)}"
    ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>${escapeXml(displayName)}</DisplayName>
    <PublisherDisplayName>${escapeXml(publisherDisplayName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="en-US" />
    <Resource Language="id-ID" />
  </Resources>
  <Applications>
    <Application
      Id="RPLStudio"
      Executable="rpl-studio.exe"
      EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${escapeXml(displayName)}"
        Description="${escapeXml(description)}"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile
          Square71x71Logo="Assets\\Square71x71Logo.png"
          Square310x310Logo="Assets\\Square310x310Logo.png" />
      </uap:VisualElements>
    </Application>
  </Applications>
  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
`;
}

function findMakeAppx() {
  const kitsBinRoot = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (!fs.existsSync(kitsBinRoot)) {
    return null;
  }
  const versions = fs
    .readdirSync(kitsBinRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+\.\d+/.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  for (const ver of versions) {
    const candidate = path.join(kitsBinRoot, ver, 'x64', 'makeappx.exe');
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  const fallback = path.join(kitsBinRoot, 'x64', 'makeappx.exe');
  return fs.existsSync(fallback) ? fallback : null;
}

const requiredIcons = [
  'StoreLogo.png',
  'Square44x44Logo.png',
  'Square71x71Logo.png',
  'Square150x150Logo.png',
  'Square310x310Logo.png',
];

fs.rmSync(stagingDir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });

for (const iconName of requiredIcons) {
  const src = path.join(iconsDir, iconName);
  if (!fs.existsSync(src)) {
    throw new Error(`Required MSIX icon missing: ${src}`);
  }
  fs.copyFileSync(src, path.join(assetsDir, iconName));
}

fs.writeFileSync(
  path.join(stagingDir, 'AppxManifest.xml'),
  buildAppxManifestXml(),
  'utf8',
);

if (!stageOnly) {
  if (!fs.existsSync(exePath)) {
    throw new Error(`Compiled Windows binary not found: ${exePath}`);
  }
  fs.copyFileSync(exePath, path.join(stagingDir, 'rpl-studio.exe'));

  // Copy WebView2Loader.dll alongside the executable if present
  const webviewDll = path.join(path.dirname(exePath), 'WebView2Loader.dll');
  if (fs.existsSync(webviewDll)) {
    fs.copyFileSync(webviewDll, path.join(stagingDir, 'WebView2Loader.dll'));
  }
}

console.log(`Staged MSIX layout in ${stagingDir}`);
console.log(`  Identity Name:      ${packageName}`);
console.log(`  Identity Publisher: ${publisher}`);
console.log(`  Identity Version:   ${msixVersion}`);

if (stageOnly) {
  console.log('Skipping makeappx.exe (--stage-only).');
  process.exit(0);
}

if (process.platform !== 'win32') {
  throw new Error(
    'makeappx.exe can only run on Windows. Pass --stage-only on macOS/Linux.',
  );
}

const makeAppx = findMakeAppx();
if (!makeAppx) {
  throw new Error(
    'Could not locate Windows SDK makeappx.exe under C:\\Program Files (x86)\\Windows Kits\\10\\bin',
  );
}

fs.mkdirSync(outputDir, { recursive: true });
console.log(`Packing MSIX with ${makeAppx} -> ${outputFile}`);
execFileSync(makeAppx, ['pack', '/o', '/d', stagingDir, '/p', outputFile], {
  stdio: 'inherit',
});
console.log(`Created MSIX package: ${outputFile}`);
