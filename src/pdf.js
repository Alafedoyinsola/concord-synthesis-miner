// The text of a PDF, read with nothing but zlib: enough for the papers journals publish. Null when it cannot be read well.
import { inflateSync } from 'node:zlib';

const GLYPHS = { space: ' ', percent: '%', plus: '+', minus: '−', hyphen: '-', endash: '–', emdash: '—', period: '.', comma: ',', colon: ':', semicolon: ';', slash: '/', parenleft: '(', parenright: ')', bracketleft: '[', bracketright: ']', equal: '=', less: '<', greater: '>', lessequal: '≤', greaterequal: '≥', plusminus: '±', multiply: '×', asteriskmath: '*', asterisk: '*', degree: '°', ring: '°', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', quoteright: '’', quoteleft: '‘', quotedblleft: '“', quotedblright: '”', quotedbl: '"', quotesingle: "'", at: '@', ampersand: '&', numbersign: '#', underscore: '_', bar: '|', question: '?', exclam: '!', similar: '~', asciitilde: '~', approxequal: '≈', proportional: '∝', infinity: '∞', arrowright: '→', bullet: '•', periodcentered: '·', dotlessi: 'ı', germandbls: 'ß', ae: 'æ', oe: 'œ', oslash: 'ø', lslash: 'ł', mu: 'µ', section: '§', copyright: '©', registered: '®',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', epsilon1: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', phi1: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Delta: 'Δ', Gamma: 'Γ', Sigma: 'Σ', Omega: 'Ω', Phi: 'Φ', Psi: 'Ψ', Lambda: 'Λ', Theta: 'Θ', Pi: 'Π' };
const MARKS = { acute: '\u0301', grave: '\u0300', caron: '\u030c', dieresis: '\u0308', circumflex: '\u0302', tilde: '\u0303', ring: '\u030a', cedilla: '\u0327', hungarumlaut: '\u030b', ogonek: '\u0328', macron: '\u0304', dotaccent: '\u0307', breve: '\u0306' };
function glyph(name) {
  if (GLYPHS[name]) return GLYPHS[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  const u = name.match(/^(?:uni|u)([0-9A-F]{4,5})/);
  if (u) return String.fromCodePoint(parseInt(u[1], 16));
  const m = name.match(/^([A-Za-z])(acute|grave|caron|dieresis|circumflex|tilde|ring|cedilla|hungarumlaut|ogonek|macron|dotaccent|breve)$/);
  return m ? (m[1] + MARKS[m[2]]).normalize('NFC') : LOST;
}
// TeX's own fonts carry their encoding inside: the codes that matter in running text
const GREEK = 'αβγδεζηθικλμνξπρστυφχψω';
const TEX = [
  [/CMSY|MSAM|[tp]xsy/, { 0: '−', 1: '·', 2: '×', 3: '*', 6: '±', 14: '°', 15: '•', 20: '≤', 21: '≥', 24: '∼', 25: '≈', 28: '≪', 29: '≫', 33: '→', 47: '∝', 49: '∞' }],
  [/CMMI|[tp]xmi/, { ...Object.fromEntries([...GREEK].map((g, i) => [11 + i, g])), 58: '.', 59: ',', 60: '<', 61: '/', 62: '>' }],
  [/CM(?:R|BX|TI|SS|B|SL)|SFRM|rtx(?:r|b|i)\b/, { 0: 'Γ', 1: 'Δ', 10: 'Ω', 11: 'ff', 12: 'fi', 13: 'fl', 14: 'ffi', 15: 'ffl', 16: 'ı', 25: 'ß', 123: '–', 124: '—' }],
];
/** Stands where a character could not be read: a lost minus sign would change a figure. */
export const LOST = '\ufffd';
// the bytes 0x80 to 0x9f of the Windows encoding
const WIN = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const win = (c) => (c >= 0x80 && c < 0xa0 ? WIN[c - 0x80] : String.fromCharCode(c));

function toUnicode(map) {
  const out = new Map(), hex = (h) => { let s = ''; for (let i = 0; i + 3 < h.length + (h.length < 4 ? 4 : 0); i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return s; };
  for (const b of map.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f\s]+)>/g)) out.set(parseInt(m[1], 16), hex(m[2].replace(/\s/g, '')));
  for (const b of map.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
      const from = parseInt(m[1], 16), to = Math.min(parseInt(m[2], 16), from + 65535);
      if (m[3]) { const s = hex(m[3]), end = s.charCodeAt(s.length - 1); for (let c = from; c <= to; c++) out.set(c, s.slice(0, -1) + String.fromCharCode(end + c - from)); }
      else [...m[4].matchAll(/<([0-9A-Fa-f]+)>/g)].forEach((x, i) => out.set(from + i, hex(x[1])));
    }
  }
  return out;
}

export function pdfText(bytes, maxPages = 40) {
  const src = Buffer.from(bytes).toString('latin1');
  if (!src.startsWith('%PDF') || /\/Encrypt\s+\d+\s+\d+\s+R/.test(src)) return null;
  const objects = new Map();
  for (const m of src.matchAll(/(?:^|[\r\n\s])(\d+)\s+\d+\s+obj\b/g)) {
    const start = m.index + m[0].length, end = src.indexOf('endobj', start);
    objects.set(Number(m[1]), src.slice(start, end < 0 ? undefined : end));
  }
  const dictOf = (body) => { const i = body.search(/\bstream\r?\n/); return i < 0 ? body : body.slice(0, i); };
  const stream = (body) => {
    const m = body?.match(/\bstream\r?\n/);
    if (!m) return '';
    const raw = body.slice(m.index + m[0].length).replace(/\r?\n?endstream\s*$/, ''), dict = body.slice(0, m.index);
    if (!/\/Filter/.test(dict)) return raw;
    if (!/FlateDecode/.test(dict) || /ASCII85|LZW|DCT|\/Predictor\s+(?:[2-9]|1\d)/.test(dict)) return '';
    try { return inflateSync(Buffer.from(raw, 'latin1'), { finishFlush: 2, maxOutputLength: 20_000_000 }).toString('latin1'); } catch { return ''; }
  };
  for (const body of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(body.slice(0, 400))) continue;
    const text = stream(body), first = Number(body.match(/\/First\s+(\d+)/)?.[1]), nums = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) if (!objects.has(nums[i])) objects.set(nums[i], text.slice(first + nums[i + 1], i + 3 < nums.length ? first + nums[i + 3] : undefined));
  }
  /** The value after a key: a dictionary in place, or the object it points to. */
  const value = (dict, key) => {
    const m = dict?.match(new RegExp(`/${key}(?![A-Za-z0-9])\\s*`));
    if (!m) return null;
    const rest = dict.slice(m.index + m[0].length), ref = rest.match(/^(\d+)\s+\d+\s+R/);
    if (ref) return objects.get(Number(ref[1])) ?? null;
    if (!rest.startsWith('<<')) return rest;
    let deep = 0;
    for (let i = 0; i < rest.length - 1; i++) { const two = rest.slice(i, i + 2); if (two === '<<') { deep++; i++; } else if (two === '>>') { deep--; i++; if (!deep) return rest.slice(0, i + 1); } }
    return rest;
  };
  const inherited = (dict, key, n = 0) => value(dict, key) ?? (n < 8 && /\/Parent\s+\d/.test(dict) ? inherited(value(dict, 'Parent') ?? '', key, n + 1) : null);
  const fonts = new Map();
  const font = (id) => {
    if (fonts.has(id)) return fonts.get(id);
    const d = objects.get(id) ?? '', wide = /\/Type0\b/.test(d), map = /\/ToUnicode/.test(d) ? toUnicode(stream(value(d, 'ToUnicode'))) : new Map(), named = new Map();
    const tex = Object.entries(TEX.find(([re]) => re.test(d.match(/\/BaseFont\s*\/(\S+)/)?.[1] ?? ''))?.[1] ?? {});
    for (const [c, g] of tex) named.set(Number(c), g);
    const diff = value(d, 'Encoding')?.match(/\/Differences\s*\[([^\]]*)\]/)?.[1];
    if (diff) { let c = 0; for (const t of diff.match(/\/[^\s/\[\]]+|\d+/g) ?? []) { if (t[0] === '/') { const g = glyph(t.slice(1)); if (g !== LOST || !named.has(c)) named.set(c, g); c++; } else c = Number(t); } }
    const read = (s) => {
      let out = '';
      if (wide) { for (let i = 0; i + 1 < s.length; i += 2) out += map.get(s.charCodeAt(i) * 256 + s.charCodeAt(i + 1)) ?? LOST; return out; }
      for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out += map.get(c) ?? named.get(c) ?? (c < 32 ? LOST : win(c)); }
      return out;
    };
    fonts.set(id, read);
    return read;
  };
  const string = (t) => {
    if (t[0] === '<') { const h = t.slice(1, -1).replace(/\s/g, ''); let s = ''; for (let i = 0; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2).padEnd(2, '0'), 16)); return s; }
    return t.slice(1, -1).replace(/\\(?:([0-7]{1,3})|\r?\n|(.))/gs, (_, o, c) => (o ? String.fromCharCode(parseInt(o, 8) & 255) : c ? ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] ?? c) : ''));
  };
  const out = [];
  const pages = [...objects.entries()].filter(([, b]) => /\/Type\s*\/Page(?![A-Za-z])/.test(dictOf(b).slice(0, 4000))).slice(0, maxPages);
  for (const [, page] of pages) {
    const at = page.match(/\/Contents\s*(?:\[([^\]]*)\]|(\d+)\s+\d+\s+R)/);
    if (!at) continue;
    let ids = at[1] ? [...at[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1])) : [Number(at[2])];
    // a reference may lead to the list of them
    if (ids.length === 1 && /^\s*\[/.test(objects.get(ids[0]) ?? '')) ids = [...objects.get(ids[0]).matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    const code = ids.map((i) => stream(objects.get(i))).join('\n');
    const names = new Map([...(value(inherited(page, 'Resources') ?? '', 'Font') ?? '').matchAll(/\/([^\s/<>\[\]]+)\s+(\d+)\s+\d+\s+R/g)].map((m) => [m[1], Number(m[2])]));
    let read = (s) => s, size = 10, y = 0, x = 0, lineX = 0, lead = 0, scale = 1, lastY = null, text = '', args = [], raised = false;
    const put = (s) => {
      if (!s) return;
      const dy = lastY === null ? 0 : y - lastY, unit = Math.abs(size * scale) || 10;
      if (lastY !== null && Math.abs(dy) > unit * 0.75 && !(raised && Math.abs(dy) < unit)) { text += '\n'; raised = false; } else if (dy > unit * 0.2 && /10$/.test(text) && /^[−–-]?\d/.test(s)) { text += '^'; raised = true; } else if (dy) raised = !raised;
      lastY = y; text += s;
    };
    const gap = () => { if (text && !/\s$/.test(text)) text += ' '; };
    const move = (dx, dy) => { lineX += dx * scale; if (!dy && dx > 0) gap(); x = lineX; y += dy * scale; };
    for (const t of code.match(/\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s/<>\[\]()]+|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+/g) ?? []) {
      if (/^[(<[\]/\d.+-]/.test(t)) { args.push(t); continue; }
      const n = (i) => Number(args.at(i)) || 0;
      if (t === 'Tf') { const id = names.get(args.at(-2)?.slice(1)); if (id) read = font(id); size = n(-1); }
      else if (t === 'BT') { x = lineX = y = 0; scale = 1; }
      else if (t === 'Tm') { const was = y; scale = Math.abs(n(-3)) || 1; lineX = x = n(-2); y = n(-1); if (Math.abs(was - y) < 0.01) gap(); }
      else if (t === 'Td') move(n(-2), n(-1));
      else if (t === 'TD') { lead = -n(-1); move(n(-2), n(-1)); }
      else if (t === 'TL') lead = n(-1);
      else if (t === 'T*') move(0, -lead);
      else if (t === 'Tj') put(read(string(args.at(-1) ?? '()')));
      else if (t === "'" || t === '"') { move(0, -lead); put(read(string(args.at(-1) ?? '()'))); }
      else if (t === 'TJ') { let s = ''; for (const a of args.slice(args.lastIndexOf('[') + 1)) { if (a[0] === '(' || a[0] === '<') s += read(string(a)); else if (Number(a) < -180 && !/\s$/.test(s)) s += ' '; } put(s); }
      args = [];
    }
    out.push(text);
  }
  const all = out.join('\n').replace(/(\p{L})-\n(?=\p{Ll})/gu, '$1').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, ' ').replace(/\s{2,}/g, ' ')
    // a sign belongs to its figure, a joined letter pair to its word
    .replace(/([−–]) (?=\d)/g, '$1').replace(/(\p{L}) ?(ﬀ|ﬁ|ﬂ|ﬃ|ﬄ) ?(?=\p{Ll})/gu, (_, a, l) => a + l.normalize('NFKD')).replace(/(\p{L}) (ff|fi|fl|ffi|ffl) (?=\p{Ll})/gu, '$1$2').replace(/(\^[−–-]?\d+)(?=[A-Za-z])/g, '$1 ').replace(/(\d)(?=(?:MPa|GPa|kPa|kHz|MHz|GHz|Hz|mm|cm|kg|mg|nm)\b)/g, '$1 ').trim();
  const w = all.split(' ');
  // letters put together wrongly do not make common words
  return w.length > 300 && w.filter((v) => /^(?:the|of|and|in|to|is|was|were|for|with)$/i.test(v)).length / w.length > 0.08 ? all : null;
}
