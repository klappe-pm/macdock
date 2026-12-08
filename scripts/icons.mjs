// Dock icons. Builds a macOS-shaped tile with a Lucide glyph (lucide.dev) or the project's initial,
// in the colors and size you choose, and renders it with the image tools that ship with macOS.
// Lucide is fetched only when you pick an icon, from the lucide-static package on unpkg.com.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const CDN = 'https://unpkg.com/lucide-static';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const SHAPES = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
const VALUE = /^[0-9a-zA-Z .,\-]*$/;
export const PALETTE = ['#2563eb', '#0891b2', '#0f766e', '#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#7c3aed', '#4f46e5', '#334155', '#0f172a'];
// Tile geometry from Apple's icon grid: an 824 pixel body on a 1024 pixel canvas.
const BODY = 824, OFFSET = 100, RADIUS = 185;

// Only plain shapes with geometry attributes survive. Anything else in a downloaded SVG is dropped.
export function lucideShapes(svg) {
  if (typeof svg !== 'string' || !/^\s*(?:<!--[\s\S]*?-->\s*)?<svg[\s>]/.test(svg) || svg.length > 50000) throw new Error('Not a Lucide icon');
  const shapes = [];
  for (const [, tag, attributes] of svg.matchAll(/<([a-z]+)\b([^>]*?)\/?>/g)) {
    if (tag === 'svg') continue;
    if (!SHAPES[tag]) throw new Error(`Unsupported element in icon: ${tag}`);
    const kept = {};
    for (const [, key, value] of attributes.matchAll(/([a-zA-Z0-9-]+)="([^"]*)"/g)) {
      if (SHAPES[tag].includes(key)) { if (!VALUE.test(value)) throw new Error('Unsupported value in icon'); kept[key] = value; }
    }
    shapes.push([tag, kept]);
  }
  if (!shapes.length) throw new Error('The icon has no shapes');
  return shapes;
}

export function iconOptions({ background = PALETTE[0], foreground = '#ffffff', scale = 0.56, stroke = 2, gradient = true } = {}) {
  const hex = value => (/^[0-9a-fA-F]{6}$/.test(String(value)) ? '#' + value : String(value)).toLowerCase();
  background = hex(background); foreground = hex(foreground);
  if (!COLOR.test(background) || !COLOR.test(foreground)) throw new Error('Colors must look like #2563eb');
  scale = Number(scale); stroke = Number(stroke);
  if (!(scale >= 0.3 && scale <= 0.85)) throw new Error('Icon size must be from 0.3 to 0.85 of the tile');
  if (!(stroke >= 1 && stroke <= 3)) throw new Error('Stroke width must be from 1 to 3');
  return { background, foreground, scale, stroke, gradient: gradient !== false };
}

const shade = (hex, amount) => '#' + [1, 3, 5].map(index => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(index, index + 2), 16) * (1 + amount))))).map(value => value.toString(16).padStart(2, '0')).join('');

function tile({ background, gradient }) {
  const fill = gradient ? 'url(#tile)' : background;
  return (gradient ? `<defs><linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(background, 0.18)}"/><stop offset="1" stop-color="${shade(background, -0.12)}"/></linearGradient></defs>` : '')
    + `<rect x="${OFFSET}" y="${OFFSET}" width="${BODY}" height="${BODY}" rx="${RADIUS}" fill="${fill}"/>`;
}

export function lucideIconSvg(shapes, options) {
  const { foreground, scale, stroke } = iconOptions(options);
  const size = BODY * scale, offset = (1024 - size) / 2, factor = size / 24;
  const body = shapes.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${tile(iconOptions(options))}`
    + `<g transform="translate(${offset.toFixed(2)} ${offset.toFixed(2)}) scale(${factor.toFixed(4)})" fill="none" stroke="${foreground}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>\n`;
}

export function letterIconSvg(name, options) {
  const resolved = iconOptions(options);
  const letter = (String(name).match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();
  const size = Math.round(BODY * resolved.scale * 0.95);
  // The renderer ignores dy and font weight, so the baseline is placed from the cap height.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${tile(resolved)}`
    + `<text x="512" y="${Math.round(512 + size * 0.36)}" text-anchor="middle" font-family="SF Pro Display, Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${size}" fill="${resolved.foreground}">${letter}</text></svg>\n`;
}

// macOS draws SVG text without honoring its anchor, so a letter tile is drawn with AppKit instead,
// which measures the glyph and centers it. The SVG version is kept for the control panel preview.
const LETTER = `ObjC.import('AppKit');
function run(argv) {
  const [out, letter, top, bottom, fg, fontSize] = argv;
  const color = hex => $.NSColor.colorWithSRGBRedGreenBlueAlpha(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, 1);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 1024, 1024, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  const shape = $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(${OFFSET}, ${OFFSET}, ${BODY}, ${BODY}), ${RADIUS}, ${RADIUS});
  $.NSGradient.alloc.initWithStartingColorEndingColor(color(bottom), color(top)).drawInBezierPathAngle(shape, 90);
  const font = $.NSFont.systemFontOfSizeWeight(Number(fontSize), 0.3);
  const attributes = $.NSMutableDictionary.alloc.init;
  attributes.setObjectForKey(font, 'NSFont');
  attributes.setObjectForKey(color(fg), 'NSColor');
  const text = $.NSString.stringWithString(letter), size = text.sizeWithAttributes(attributes);
  text.drawAtPointWithAttributes($.NSMakePoint(512 - size.width / 2, 512 - font.capHeight / 2 + font.descender), attributes);
  $.NSGraphicsContext.restoreGraphicsState;
  rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(out, true);
  return 'ok';
}`;

export function letterIconPng(file, name, options, execute = (command, args) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })) {
  const { background, foreground, scale, gradient } = iconOptions(options);
  const letter = (String(name).match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase();
  execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', LETTER, file, letter, gradient ? shade(background, 0.18) : background, gradient ? shade(background, -0.12) : background, foreground, String(Math.round(BODY * scale * 0.95))]);
}

// A stable background color for a name, so a project keeps its color.
export const colorFor = name => PALETTE[createHash('sha256').update(String(name)).digest()[0] % PALETTE.length];

const cacheDir = root => path.join(root, 'local/cache/lucide');
async function fetchText(url, fetcher = fetch) {
  const response = await fetcher(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(response.status === 404 ? 'Lucide has no icon by that name' : `Could not reach unpkg.com (${response.status})`);
  return response.text();
}

// The list of icon names and their tags, cached for a week. The version is pinned with it, so icons
// and the list always come from the same release.
export async function lucideCatalog(root, { fetcher = fetch, now = Date.now } = {}) {
  const file = path.join(cacheDir(root), 'catalog.json');
  try { const cached = JSON.parse(fs.readFileSync(file, 'utf8')); if (now() - cached.fetched < 7 * 864e5) return cached; } catch {}
  const meta = JSON.parse(await fetchText(`${CDN}@latest/package.json`, fetcher));
  if (!/^\d+\.\d+\.\d+$/.test(meta.version ?? '')) throw new Error('Unexpected Lucide version');
  const tags = JSON.parse(await fetchText(`${CDN}@${meta.version}/tags.json`, fetcher));
  const icons = Object.entries(tags).filter(([name]) => NAME.test(name)).map(([name, words]) => [name, Array.isArray(words) ? words.filter(word => typeof word === 'string').slice(0, 30) : []]);
  const catalog = { version: meta.version, fetched: now(), icons };
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(catalog));
  return catalog;
}

export function searchCatalog(catalog, query = '', limit = 120) {
  const words = String(query).toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return catalog.icons.slice(0, limit).map(([name]) => name);
  const scored = [];
  for (const [name, tags] of catalog.icons) {
    let score = 0;
    for (const word of words) {
      if (name === word) score += 100; else if (name.startsWith(word)) score += 40; else if (name.includes(word)) score += 20;
      else if (tags.some(tag => tag === word)) score += 10; else if (tags.some(tag => tag.includes(word))) score += 4; else { score = 0; break; }
    }
    if (score) scored.push([score, name]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1])).slice(0, limit).map(([, name]) => name);
}

export async function lucideSvg(root, name, { fetcher = fetch, version } = {}) {
  if (!NAME.test(name ?? '')) throw new Error('Lucide icon names look like rocket or chart-line');
  version ??= (await lucideCatalog(root, { fetcher })).version;
  const file = path.join(cacheDir(root), version, name + '.svg');
  try { return fs.readFileSync(file, 'utf8'); } catch {}
  const svg = await fetchText(`${CDN}@${version}/icons/${name}.svg`, fetcher);
  lucideShapes(svg);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, svg);
  return svg;
}

// Store each pixel size once. Duplicate 256px and 512px representations add weight without improving the Dock.
const SIZES = [[16, 'icon_16x16.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'], [128, 'icon_128x128.png'], [256, 'icon_256x256.png'], [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png']];

// source.svg or source.png in `folder` becomes icon.png (1024 pixels, small margin) and an ICNS file.
// Artwork made by this module already has its margin, so it is rendered at full size.
export function renderIcon(folder, icns, { fitted = false, execute = (command, args) => execFileSync(command, args, { stdio: ['ignore', 'ignore', 'pipe'] }) } = {}) {
  const sourceName = ['source.svg', 'source.png'].find(name => fs.existsSync(path.join(folder, name)));
  if (!sourceName) throw new Error(`Missing source.svg or source.png in ${folder}`);
  const source = path.join(folder, sourceName), png = path.join(folder, 'icon.png');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-icon-'));
  try {
    const iconset = path.join(work, 'icon.iconset'), scaled = path.join(work, 'fitted.png');
    try {
      if (fitted) execute('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '1024', source, '--out', png]);
      else { execute('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '944', source, '--out', scaled]); execute('/usr/bin/sips', ['--padToHeightWidth', '1024', '1024', scaled, '--out', png]); }
    } catch { throw new Error(`macOS could not render ${sourceName}; export it as a 1024 pixel source.png and retry`); }
    fs.mkdirSync(iconset);
    for (const [size, name] of SIZES) execute('/usr/bin/sips', ['--resampleHeightWidth', String(size), String(size), png, '--out', path.join(iconset, name)]);
    execute('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', icns]);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
  return { source, png, icns, sizes: SIZES.map(([size]) => size) };
}

export function writeManifest(folder, details) {
  const file = path.join(folder, 'manifest.json');
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  fs.writeFileSync(file, JSON.stringify({ ...previous, schemaVersion: 1, ...details }, null, 2) + '\n');
}

// Builds assets/<id>/ for a project from a Lucide icon or its initial. Returns the icon path to store.
export async function makeProjectIcon(root, app, { lucide, letter = false, fetcher, render = renderIcon, drawLetter = letterIconPng, ...style } = {}) {
  if (!lucide && !letter) throw new Error('Choose a Lucide icon name, or the project initial');
  const options = iconOptions({ background: colorFor(app.id), ...Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined)) });
  const folder = path.join(root, 'assets', app.id);
  fs.mkdirSync(folder, { recursive: true });
  for (const name of ['source.svg', 'source.png']) fs.rmSync(path.join(folder, name), { force: true });
  let source;
  if (lucide) {
    const svg = lucideIconSvg(lucideShapes(await lucideSvg(root, lucide, { fetcher })), options);
    fs.writeFileSync(source = path.join(folder, 'source.svg'), svg);
  } else drawLetter(source = path.join(folder, 'source.png'), app.name, options);
  render(folder, path.join(folder, 'icon.icns'), { fitted: true });
  writeManifest(folder, { projectId: app.id, source: path.basename(source), generator: lucide ? { lucide, ...options } : { letter: true, ...options }, sourceSha256: createHash('sha256').update(fs.readFileSync(source)).digest('hex') });
  return { icon: `assets/${app.id}/icon.icns` };
}
