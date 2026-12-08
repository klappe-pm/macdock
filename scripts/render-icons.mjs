#!/usr/bin/env node
// Builds a Dock icon from source artwork using only tools that ship with macOS.
// For each application, a source.svg or source.png beside its configured icon becomes a
// 1024 pixel PNG with a small transparent margin and a complete ICNS file.
// Usage: node scripts/render-icons.mjs [application-id]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readConfig } from './core.mjs';
import { renderIcon, writeManifest } from './icons.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
    // Artwork that `icon` generated already has its margin. Anything else gets one.
    let generated = false;
    try { generated = Boolean(JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')).generator); } catch {}
    const { source, png, sizes } = renderIcon(folder, app.icon, { fitted: generated });
    // Keep any notes already recorded about where the artwork came from.
    writeManifest(folder, {
      projectId: app.id, source: sourceName,
      sourceSha256: createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
      output: { png: 'icon.png', icns: path.basename(app.icon), pixels: [1024, 1024], iconSizes: sizes },
    });
    console.log(`${app.id}: wrote ${path.relative(root, png)} and ${path.relative(root, app.icon)}`);
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
