#!/usr/bin/env node
// Builds a Dock icon from source artwork using only tools that ship with macOS.
// For each application, a source.svg or source.png beside its configured icon becomes a
// 1024 pixel PNG with a small transparent margin and a complete ICNS file.
// Usage: node scripts/render-icons.mjs [application-id]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readConfig } from './core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Store each pixel size once. Duplicate 256px and 512px representations add
// substantial weight without improving the image available to the Dock.
const sizes = [[16, 'icon_16x16.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'], [128, 'icon_128x128.png'], [256, 'icon_256x256.png'], [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png']];
const sips = (...args) => execFileSync('/usr/bin/sips', args, { stdio: ['ignore', 'ignore', 'pipe'] });

try {
  if (process.platform !== 'darwin') throw new Error('Rendering icons requires macOS');
  const selected = process.argv[2];
  const applications = readConfig(root).applications.filter(app => !selected || app.id === selected);
  if (!applications.length) throw new Error(selected ? `Unknown project: ${selected}` : 'No applications are configured');
  for (const app of applications) {
    const folder = path.dirname(app.icon);
    const sourceName = ['source.svg', 'source.png'].find(name => fs.existsSync(path.join(folder, name)));
    if (!sourceName) {
      // Building everything skips projects that bring a ready-made icon; asking for one by name is an error.
      if (selected) throw new Error(`Missing source.svg or source.png for ${app.id} in ${folder}`);
      console.log(`${app.id}: no source artwork beside its icon, skipped`); continue;
    }
    const source = path.join(folder, sourceName), png = path.join(folder, 'icon.png');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-icon-'));
    try {
      const fitted = path.join(work, 'fitted.png'), iconset = path.join(work, `${app.id}.iconset`);
      try { sips('-s', 'format', 'png', '-Z', '944', source, '--out', fitted); }
      catch { throw new Error(`macOS could not render ${sourceName} for ${app.id}; export it as a 1024 pixel source.png and retry`); }
      sips('--padToHeightWidth', '1024', '1024', fitted, '--out', png);
      fs.mkdirSync(iconset);
      for (const [size, name] of sizes) sips('--resampleHeightWidth', String(size), String(size), png, '--out', path.join(iconset, name));
      execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', app.icon]);
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
    // Keep any notes already recorded about where the artwork came from.
    const manifestFile = path.join(folder, 'manifest.json');
    let previous = {};
    try { previous = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {}
    const manifest = {
      ...previous, schemaVersion: 1, projectId: app.id, source: sourceName,
      sourceSha256: createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
      output: { png: 'icon.png', icns: path.basename(app.icon), pixels: [1024, 1024], iconSizes: sizes.map(([size]) => size) },
    };
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`${app.id}: wrote ${path.relative(root, png)} and ${path.relative(root, app.icon)}`);
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
