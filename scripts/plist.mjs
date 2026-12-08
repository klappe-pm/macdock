// Apple's plist XML includes dates and bookmark data that JSON cannot represent.
// Preserve those types, and large integers, when rewriting the owned array key.
const TYPE = Symbol('plist-type');
const typed = (type, value) => ({ [TYPE]: type, value });
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_all, entity) => {
  if (entity.startsWith('#')) return String.fromCodePoint(entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity];
});
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

export function parsePlist(xml) {
  const tokens = xml.match(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<[^>]+>|[^<]+/g) ?? [];
  let index = 0;
  const skip = () => { while (/^\s*$|^<\?|^<!/.test(tokens[index] ?? 'END')) index++; };
  function node() {
    skip();
    const opening = tokens[index++];
    const tag = opening?.match(/^<([a-z]+)(?:\s[^>]*)?\s*(\/?)>$/);
    if (!tag) throw new Error('Invalid plist XML element');
    const [, name, empty] = tag;
    if (empty) {
      if (name === 'true' || name === 'false') return name === 'true';
      if (name === 'array') return [];
      if (name === 'dict') return {};
      if (name === 'string' || name === 'key') return '';
      if (name === 'data') return typed('data', '');
      throw new Error('Unsupported empty plist element');
    }
    if (name === 'plist') { const value = node(); skip(); if (tokens[index++] !== '</plist>') throw new Error('Invalid plist root'); return value; }
    if (name === 'array' || name === 'dict') {
      const value = name === 'array' ? [] : {};
      skip();
      while (tokens[index] !== `</${name}>`) {
        if (index >= tokens.length) throw new Error('Unclosed plist container');
        if (name === 'array') value.push(node());
        else {
          if (!/^<key(?:\s*\/?)>/.test(tokens[index])) throw new Error('Invalid plist dictionary key');
          const key = node(), entry = node();
          Object.defineProperty(value, key, { value: entry, writable: true, enumerable: true, configurable: true });
        }
        skip();
      }
      index++; return value;
    }
    const text = tokens[index]?.startsWith('</') ? '' : tokens[index++];
    if (text === undefined || text.startsWith('<') || tokens[index++] !== `</${name}>`) throw new Error('Invalid plist scalar');
    if (name === 'string' || name === 'key') return decode(text);
    if (name === 'data' || name === 'date') return typed(name, text.trim());
    if (name === 'integer') { const value = Number(text); return Number.isSafeInteger(value) ? value : typed(name, text.trim()); }
    if (name === 'real') return typed(name, text.trim());
    if (name === 'true' || name === 'false') return name === 'true';
    throw new Error('Unsupported plist XML element');
  }
  const value = node(); skip();
  if (index !== tokens.length) throw new Error('Unexpected trailing plist content');
  return value;
}

export function plistValue(value) {
  if (value?.[TYPE]) return `<${value[TYPE]}>${escape(value.value)}</${value[TYPE]}>`;
  if (Array.isArray(value)) return '<array>' + value.map(plistValue).join('') + '</array>';
  if (typeof value === 'string') return '<string>' + escape(value) + '</string>';
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>';
  if (typeof value === 'number' && Number.isFinite(value)) return `<${Number.isInteger(value) ? 'integer' : 'real'}>${value}</${Number.isInteger(value) ? 'integer' : 'real'}>`;
  if (value && typeof value === 'object') return '<dict>' + Object.entries(value).map(([key, entry]) => '<key>' + escape(key) + '</key>' + plistValue(entry)).join('') + '</dict>';
  throw new Error('Unsupported plist value');
}
