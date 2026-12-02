const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../js/texel-maps.js');
const DL = require('../js/dither-lab.js');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

const nodeDigest = (data) => crypto.createHash('sha256').update(data).digest('hex');

let sharedReport = null;
function getReport() {
  if (!sharedReport) sharedReport = DL.compare({ seed: 7 });
  return sharedReport;
}

/* ------------------------------------------------------------------ */
/* module shape                                                        */
/* ------------------------------------------------------------------ */

test('module: DitherLab exports the documented API surface', () => {
  for (const name of [
    'VERSION', 'TOOL', 'DITHERS', 'LAB_HASH_KEYS', 'OPT_DEFAULTS',
    'utf8', 'sha256', 'sha256Hex', 'hex',
    'bayerRank', 'bayerThreshold', 'bayerMatrix', 'bayerRanks',
    'scanlineThreshold', 'thresholdSet', 'toneRamp',
    'normalizeOptions', 'compare', 'cellMetrics',
    'stableStringify', 'buildPayload', 'digestPayload',
    'csvCell', 'exportJSON', 'exportCSV', 'exportMarkdown', 'verify', 'brief',
    'parseParams', 'applyHash', 'serializeHash', 'own',
    'selfTests', 'SHA256_KATS'
  ]) {
    assert.ok(DL[name] !== undefined, 'missing export ' + name);
  }
});

test('module: the four dithers mirror the application list', () => {
  assert.deepEqual(DL.DITHERS.map((d) => d.id), ['bayer-2x2', 'bayer-4x4', 'bayer-8x8', 'scanline-halftone']);
  assert.deepEqual(DL.DITHERS.map((d) => d.name), ['Bayer 2x2', 'Bayer 4x4', 'Bayer 8x8', 'Scanline halftone']);
});

test('module: VERSION and TOOL are stable identifiers', () => {
  assert.match(DL.VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(DL.TOOL, 'texelforge-calibration-brief');
});

test('module: loading never needs the DOM and runs with no TexelMaps global', () => {
  const src = fs.readFileSync(path.join(root, 'js/dither-lab.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\b(document|window|navigator)\./.test(code), 'no DOM access outside the comment');
  const box = { self: {} };
  vm.runInNewContext(src + '\n;self.DitherLab;', box);
  assert.ok(box.self.DitherLab && box.self.DitherLab.sha256Hex('a').length === 64, 'digest works without TexelMaps');
});

test('module: utf8 encodes ascii, multibyte and surrogate pairs', () => {
  assert.deepEqual([...DL.utf8('abc')], [97, 98, 99]);
  assert.deepEqual([...DL.utf8('é')], [0xc3, 0xa9]);
  assert.deepEqual([...DL.utf8('€')], [0xe2, 0x82, 0xac]);
  assert.deepEqual([...DL.utf8('\u{1f600}')], [0xf0, 0x9f, 0x98, 0x80]);
  assert.deepEqual([...DL.utf8('a\u{1f600}z')], [97, 0xf0, 0x9f, 0x98, 0x80, 122]);
});

/* ------------------------------------------------------------------ */
/* SHA-256                                                             */
/* ------------------------------------------------------------------ */

test('sha256: the four pinned known-answer vectors match', () => {
  for (const [msg, want] of DL.SHA256_KATS) assert.equal(DL.sha256Hex(msg), want, msg.slice(0, 24));
});

test('sha256: the empty digest is the canonical e3b0c442 value', () => {
  assert.equal(DL.sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(DL.sha256Hex(new Uint8Array(0)), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('sha256: the million-a vector matches the FIPS answer', () => {
  assert.equal(
    DL.sha256Hex(new Uint8Array(1000000).fill(97)),
    'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'
  );
});

for (const n of [1, 2, 3, 54, 55, 56, 57, 62, 63, 64, 65, 66, 118, 119, 120, 127, 128, 129, 191, 192]) {
  test('sha256: length ' + n + ' stays bit-exact with the reference', () => {
    const s = 'x'.repeat(n);
    assert.equal(DL.sha256Hex(s), nodeDigest(s));
  });
}

test('sha256: every length from 0 to 200 matches the reference', () => {
  for (let n = 0; n <= 200; n++) {
    const s = 'x'.repeat(n);
    assert.equal(DL.sha256Hex(s), nodeDigest(s), 'len ' + n);
  }
});

test('sha256: random binary buffers match the reference', () => {
  let a = 12345;
  const rng = () => (a = (a * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let i = 0; i < 100; i++) {
    const len = Math.floor(rng() * 512);
    const bytes = Uint8Array.from({ length: len }, () => Math.floor(rng() * 256));
    assert.equal(DL.sha256Hex(bytes), nodeDigest(Buffer.from(bytes)), 'buffer ' + i + ' len ' + len);
  }
});

test('sha256: string and byte encodings of the same text agree', () => {
  const s = 'TexelForge calibration brief, seed 7';
  assert.equal(DL.sha256Hex(s), nodeDigest(s));
  assert.equal(DL.sha256Hex(s), DL.sha256Hex(DL.utf8(s)));
});

test('sha256: unicode text matches the reference through the local encoder', () => {
  for (const s of ['TexelForge × seed 7', 'café', '日本語', 'a\u{1f600}b', 'Ωμέγα']) {
    assert.equal(DL.sha256Hex(s), nodeDigest(s), JSON.stringify(s));
  }
});

test('sha256: output is 64 lowercase hex characters and deterministic', () => {
  const d = DL.sha256Hex('probe');
  assert.match(d, /^[0-9a-f]{64}$/);
  assert.equal(DL.sha256Hex('probe'), d);
});

test('sha256: accepts ArrayBuffer and typed-array views', () => {
  const bytes = DL.utf8('view check');
  const buf = bytes.buffer.slice(0);
  assert.equal(DL.sha256Hex(buf), DL.sha256Hex(bytes));
  assert.equal(DL.sha256Hex(new DataView(buf)), DL.sha256Hex(bytes));
  const padded = new Uint8Array(bytes.length + 8);
  padded.set(bytes, 4);
  assert.equal(DL.sha256Hex(padded.subarray(4, 4 + bytes.length)), DL.sha256Hex(bytes));
});

test('sha256: raw digest returns 32 bytes', () => {
  const out = DL.sha256(DL.utf8('abc'));
  assert.equal(out.length, 32);
  assert.equal(DL.hex(out), nodeDigest('abc'));
});

/* ------------------------------------------------------------------ */
/* Bayer matrices                                                      */
/* ------------------------------------------------------------------ */

test('bayer: the 2x2 and 4x4 matrices match the classic tables', () => {
  assert.deepEqual(DL.bayerRanks(2), [[0, 2], [3, 1]]);
  assert.deepEqual(DL.bayerRanks(4), [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]);
});

for (const n of [2, 4, 8]) {
  test('bayer: ' + n + 'x' + n + ' ranks are a permutation of 0..' + (n * n - 1), () => {
    const seen = new Set();
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) seen.add(DL.bayerRank(x, y, n));
    assert.equal(seen.size, n * n);
    assert.equal(Math.min(...seen), 0);
    assert.equal(Math.max(...seen), n * n - 1);
  });
}

for (const n of [2, 4, 8]) {
  test('bayer: ' + n + 'x' + n + ' thresholds are centered on 0.5', () => {
    let sum = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) sum += DL.bayerThreshold(x, y, n);
    assert.ok(Math.abs(sum / (n * n) - 0.5) < 1e-12);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const t = DL.bayerThreshold(x, y, n);
      assert.ok(t > 0 && t < 1, 'in (0,1)');
      assert.equal(t, (DL.bayerRank(x, y, n) + 0.5) / (n * n));
    }
  });
}

for (const n of [2, 4, 8]) {
  test('bayer: ' + n + 'x' + n + ' rank matches the texel-maps threshold floor', () => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      assert.equal(DL.bayerRank(x, y, n), Math.floor(T.bayer(x, y, n) * n * n), `${x},${y}`);
    }
  });
}

test('bayer: out-of-range coordinates wrap like the shader mask', () => {
  for (const n of [2, 4, 8]) {
    for (const [x, y] of [[n, 0], [0, n], [n + 1, n + 2], [-1, 0], [0, -1], [2 * n + 3, 5 * n]]) {
      assert.equal(DL.bayerRank(x, y, n), DL.bayerRank(x % n === 0 ? 0 : ((x % n) + n) % n, ((y % n) + n) % n, n));
    }
  }
});

test('bayer: non-power-of-two n rounds up instead of clipping', () => {
  assert.deepEqual(DL.bayerRanks(3), DL.bayerRanks(4));
  assert.deepEqual(DL.bayerMatrix(6), DL.bayerMatrix(8));
});

test('bayer: degenerate n falls back to 2', () => {
  assert.deepEqual(DL.bayerRanks(NaN), DL.bayerRanks(2));
  assert.deepEqual(DL.bayerRanks(0), DL.bayerRanks(2));
  assert.deepEqual(DL.bayerRanks(-4), DL.bayerRanks(2));
  assert.deepEqual(DL.bayerRanks(Infinity), DL.bayerRanks(2));
});

test('bayer: 16x16 is a permutation of 0..255', () => {
  const flat = DL.bayerRanks(16).flat().sort((a, b) => a - b);
  assert.deepEqual(flat, Array.from({ length: 256 }, (_, i) => i));
});

test('bayer: matrix rows hold normalized thresholds matching bayerThreshold', () => {
  for (const n of [2, 4, 8]) {
    const m = DL.bayerMatrix(n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      assert.equal(m[y][x], DL.bayerThreshold(x, y, n));
    }
  }
});

test('bayer: fractional coordinates truncate toward zero like texel indices', () => {
  assert.equal(DL.bayerRank(1.9, 2.1, 4), DL.bayerRank(1, 2, 4));
  assert.equal(DL.bayerRank(-1.9, 0, 4), DL.bayerRank(3, 0, 4));
});

/* Direct transcription of the fragment-shader bit interleave, kept here so a
   shader edit that drifts from the lab model fails loudly. */
function glslBayerRank(x, y, bits) {
  const n = 1 << bits;
  const xx = x & (n - 1), yy = y & (n - 1), a = xx ^ yy;
  let v = 0;
  for (let i = 0; i < 3; i++) {
    if (i >= bits) break;
    const sh = 2 * (bits - 1 - i);
    v |= ((yy >> i) & 1) << sh;
    v |= ((a >> i) & 1) << (sh + 1);
  }
  return v;
}

for (const [bits, n] of [[1, 2], [2, 4], [3, 8]]) {
  test('bayer: ' + n + 'x' + n + ' rank matches the shader xor interleave bit for bit', () => {
    assert.match(inline[0], /int a = x \^ y;/, 'shader still uses the x xor y interleave');
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      assert.equal(DL.bayerRank(x, y, n), glslBayerRank(x, y, bits), `(${x},${y})`);
    }
  });
}

test('bayer: the shader offset makes thresholds straddle zero', () => {
  for (const n of [2, 4, 8]) {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const glsl = (glslBayerRank(x, y, Math.log2(n)) + 0.5) / (n * n) - 0.5;
      assert.ok(Math.abs(DL.bayerThreshold(x, y, n) - (glsl + 0.5)) < 1e-12);
    }
  }
});

/* ------------------------------------------------------------------ */
/* scanline                                                            */
/* ------------------------------------------------------------------ */

test('scanline: the triangle wave stays in (0, 1] and depends only on the row', () => {
  for (let y = 0; y < 32; y++) {
    const t = DL.scanlineThreshold(y, 6);
    assert.ok(t > 0 && t <= 1, 'row ' + y);
  }
});

test('scanline: repeats its period and starts at the pattern edge', () => {
  for (const p of [4, 6, 8, 12]) {
    for (let y = 0; y < 24; y++) {
      assert.ok(Math.abs(DL.scanlineThreshold(y, p) - DL.scanlineThreshold(y + p, p)) < 1e-12, `p=${p} y=${y}`);
    }
  }
});

test('scanline: degenerate periods never produce NaN', () => {
  for (const p of [NaN, 0, -2, Infinity]) {
    for (let y = 0; y < 8; y++) assert.ok(Number.isFinite(DL.scanlineThreshold(y, p)), 'p=' + p);
  }
});

test('scanline: matches the texel-maps dither mode', () => {
  const values = new Float32Array(64).fill(0.43);
  const idx = T.ditherToPalette(values, 8, 4, 1, 3, 6);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    assert.equal(idx[y * 8 + x], T.quantize(0.43, DL.scanlineThreshold(y, 6), 4, 1), `x${x} y${y}`);
  }
});

test('scanline: thresholdSet for mode 3 samples 64 rows', () => {
  const ts = DL.thresholdSet(3, 6);
  assert.equal(ts.length, 64);
  for (const t of ts) assert.ok(t > 0 && t <= 1);
  const expected = Array.from({ length: 64 }, (_, y) => DL.scanlineThreshold(y, 6));
  assert.deepEqual(ts, expected);
});

test('thresholdSet: bayer modes return every matrix cell', () => {
  for (const d of [0, 1, 2]) {
    const n = 2 << d;
    const ts = DL.thresholdSet(d, 6);
    assert.equal(ts.length, n * n);
    const mean = ts.reduce((a, b) => a + b, 0) / ts.length;
    assert.ok(Math.abs(mean - 0.5) < 1e-12);
    assert.deepEqual([...ts].sort((a, b) => a - b), Array.from({ length: n * n }, (_, i) => (i + 0.5) / (n * n)));
  }
});

test('thresholdSet: hostile dither indices clamp into range', () => {
  assert.deepEqual(DL.thresholdSet(9, 6), DL.thresholdSet(3, 6));
  assert.deepEqual(DL.thresholdSet(-1, 6), DL.thresholdSet(0, 6));
  assert.deepEqual(DL.thresholdSet(NaN, 6), DL.thresholdSet(0, 6));
});

test('scanline: equals the shader triangle wave shifted up by a half', () => {
  for (const p of [4, 6, 8]) {
    for (let y = 0; y < 3 * p; y++) {
      const ph = ((y + 0.5) / p) % 1;
      const glsl = Math.abs(ph * 2 - 1) - 0.5;
      assert.ok(Math.abs(DL.scanlineThreshold(y, p) - (glsl + 0.5)) < 1e-12, `p=${p} y=${y}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* tone ramp                                                           */
/* ------------------------------------------------------------------ */

test('toneRamp: defaults to 32 steps with continuous equal to the input', () => {
  const r = DL.toneRamp({ dither: 2, levels: 5, spread: 1 });
  assert.equal(r.points.length, 32);
  assert.equal(r.steps, 32);
  assert.equal(r.cells, 64);
  for (const p of r.points) {
    assert.equal(p.continuous, p.v);
    assert.ok(p.v >= 0 && p.v <= 1);
    assert.ok(p.dithered >= 0 && p.dithered <= 1);
  }
  assert.equal(r.points[0].v, 0);
  assert.equal(r.points[31].v, 1);
});

test('toneRamp: dithered response is non-decreasing in the mean', () => {
  for (const d of [0, 1, 2, 3]) {
    const r = DL.toneRamp({ dither: d, levels: 5, spread: 1, scanPeriod: 6 });
    for (let i = 1; i < r.points.length; i++) {
      assert.ok(r.points[i].dithered >= r.points[i - 1].dithered - 1e-9, `d=${d} step ${i}`);
    }
  }
});

test('toneRamp: endpoints quantize to the ramp ends', () => {
  const r = DL.toneRamp({ dither: 2, levels: 5, spread: 1 });
  assert.ok(r.points[0].dithered < 0.05, 'low end stays low');
  assert.ok(r.points[31].dithered > 0.95, 'high end stays high');
});

test('toneRamp: spread zero is a clean step function at quantizer knots', () => {
  const r = DL.toneRamp({ dither: 2, levels: 5, spread: 0 });
  for (const p of r.points) {
    const q = Math.round(p.v * 4) / 4;
    assert.ok(Math.abs(p.dithered - q) < 1e-9, `v=${p.v} -> ${p.dithered} vs ${q}`);
  }
});

test('toneRamp: more levels track the continuous line more closely', () => {
  const err = (levels) => {
    const r = DL.toneRamp({ dither: 2, levels, spread: 1 });
    return r.points.reduce((s, p) => s + Math.abs(p.dithered - p.continuous), 0) / r.points.length;
  };
  assert.ok(err(16) < err(4), 'finer ramp hugs the diagonal');
  assert.ok(err(4) < err(2), 'four beats two');
});

test('toneRamp: bayer-8x8 keeps the mean closest to the ramp', () => {
  const bias = (d) => {
    const r = DL.toneRamp({ dither: d, levels: 5, spread: 1 });
    return Math.abs(r.points.reduce((s, p) => s + (p.dithered - p.continuous), 0) / r.points.length);
  };
  assert.ok(bias(2) <= bias(0) + 1e-9, '8x8 at least as centered as 2x2');
});

test('toneRamp: scanline mode uses 64 row samples', () => {
  const r = DL.toneRamp({ dither: 3, levels: 4, spread: 1, scanPeriod: 6 });
  assert.equal(r.cells, 64);
  assert.equal(r.ditherId, 'scanline-halftone');
});

test('toneRamp: honors a custom step count and reports the dither id', () => {
  const r = DL.toneRamp({ dither: 1, levels: 5, spread: 1, steps: 17 });
  assert.equal(r.points.length, 17);
  assert.equal(r.ditherId, 'bayer-4x4');
  assert.equal(r.points[0].v, 0);
  assert.equal(r.points[16].v, 1);
});

test('toneRamp: hostile options coerce instead of throwing', () => {
  for (const o of [null, undefined, 3, 'x', { dither: NaN, levels: Infinity, spread: NaN, steps: -3 }]) {
    const r = DL.toneRamp(o);
    assert.ok(r.points.length >= 2);
    for (const p of r.points) assert.ok(Number.isFinite(p.dithered));
  }
});

test('toneRamp: a mid value centers between quantizer stops', () => {
  const r = DL.toneRamp({ dither: 2, levels: 5, spread: 1 });
  const mid = r.points.reduce((best, p) => (Math.abs(p.v - 0.5) < Math.abs(best.v - 0.5) ? p : best));
  assert.ok(Math.abs(mid.dithered - 0.5) < 0.1, `v=${mid.v} dithered=${mid.dithered}`);
});

/* ------------------------------------------------------------------ */
/* normalizeOptions                                                    */
/* ------------------------------------------------------------------ */

test('options: defaults fill every field', () => {
  const o = DL.normalizeOptions();
  assert.deepEqual(o, {
    size: 64, seed: 7, strength: 4, aoRadius: 6,
    levels: 5, spread: 1, scanPeriod: 6,
    light: 0.9, elev: 0.75, exposure: 1, palette: 0
  });
});

test('options: NaN, Infinity and non-numeric inputs fall back to defaults', () => {
  const o = DL.normalizeOptions({ seed: NaN, strength: Infinity, aoRadius: 'x', levels: NaN, spread: Infinity, scanPeriod: 'z', light: NaN, elev: Infinity, exposure: 'q', palette: NaN });
  assert.deepEqual(o, DL.normalizeOptions());
});

test('options: negative seeds clamp to zero and uint32 max is kept', () => {
  assert.equal(DL.normalizeOptions({ seed: -1 }).seed, 0);
  assert.equal(DL.normalizeOptions({ seed: -400 }).seed, 0);
  assert.equal(DL.normalizeOptions({ seed: 4294967295 }).seed, 4294967295);
});

test('options: fractional ints round and out-of-range values clamp', () => {
  const o = DL.normalizeOptions({ levels: 99, palette: 17, scanPeriod: 0.5, exposure: 999 });
  assert.equal(o.levels, 64);
  assert.equal(o.palette, 15);
  assert.equal(o.scanPeriod, 2);
  assert.equal(o.exposure, 16);
});

test('options: sizes clamp to the power-of-two grid', () => {
  for (const [size, want] of [[0, 8], [3, 8], [48, 64], [1000, 512], [-8, 8], [64.5, 64], [NaN, 64], [Infinity, 64], [33, 64]]) {
    assert.equal(DL.normalizeOptions({ size }).size, want, 'size ' + size);
  }
  for (const size of [8, 16, 32, 128, 256, 512]) {
    assert.equal(DL.normalizeOptions({ size }).size, size, 'size ' + size);
  }
});

test('options: non-object inputs produce defaults', () => {
  for (const bad of [null, undefined, 5, 'x', true, []]) {
    assert.deepEqual(DL.normalizeOptions(bad), DL.normalizeOptions(), String(bad));
  }
});

test('options: inherited and proto fields are not read as input', () => {
  const proto = { seed: 13 };
  const o = Object.create(proto);
  o.strength = 9;
  const out = DL.normalizeOptions(o);
  assert.equal(out.strength, 9, 'own field honored');
  assert.equal(out.seed, 7, 'inherited seed ignored');
});

test('options: numeric strings coerce to numbers', () => {
  const o = DL.normalizeOptions({ seed: '17', levels: '9' });
  assert.equal(o.seed, 17);
  assert.equal(o.levels, 9);
});

/* ------------------------------------------------------------------ */
/* comparator                                                          */
/* ------------------------------------------------------------------ */

test('comparator: the report holds 16 cells covering every pairing', () => {
  const report = getReport();
  assert.equal(report.cells.length, 16);
  const seen = new Set(report.cells.map((c) => c.pattern + ':' + c.dither));
  assert.equal(seen.size, 16);
  for (let p = 0; p < 4; p++) for (let d = 0; d < 4; d++) assert.ok(seen.has(p + ':' + d));
  assert.equal(report.size, 64);
});

test('comparator: deterministic end to end', () => {
  const a = DL.compare({ seed: 7 });
  const b = DL.compare({ seed: 7 });
  assert.deepEqual(a.cells, b.cells);
});

test('comparator: different seeds produce different reports', () => {
  const a = DL.compare({ seed: 7 });
  const b = DL.compare({ seed: 8 });
  assert.notDeepEqual(a.cells.map((c) => c.meanLuma), b.cells.map((c) => c.meanLuma));
});

test('comparator: seam and interior jumps match a direct synthesis', () => {
  const report = getReport();
  for (let p = 0; p < 4; p++) {
    const stats = T.synthesize({ pattern: p, size: 64, seed: 7, strength: 4, aoRadius: 6 }).stats;
    for (let d = 0; d < 4; d++) {
      const c = report.cells.find((x) => x.pattern === p && x.dither === d);
      assert.equal(c.seamJump, stats.seamJump, `${p},${d} seam`);
      assert.equal(c.interiorJump, stats.interiorJump, `${p},${d} interior`);
      assert.equal(c.unitError, stats.normalUnitError);
      assert.equal(c.aoMean, stats.aoMean);
      assert.equal(c.roughnessMean, stats.roughnessMean);
    }
  }
});

for (let p = 0; p < 4; p++) {
  for (let d = 0; d < 4; d++) {
    test('comparator cell ' + p + ',' + d + ' is finite, pure and measured', () => {
      const c = getReport().cells.find((x) => x.pattern === p && x.dither === d);
      assert.ok(c, 'cell exists');
      for (const k of ['meanLuma', 'bias', 'mse', 'psnrDb', 'seamJump', 'interiorJump', 'seamRatio', 'unitError', 'aoMean', 'roughnessMean', 'purity']) {
        assert.ok(Number.isFinite(c[k]), k + ' finite');
      }
      assert.equal(c.purity, 1, 'palette purity is 100%');
      assert.ok(c.distinctColors >= 1 && c.distinctColors <= 5, 'distinct colors inside the five-stop ramp');
      assert.ok(c.seamJump >= 0 && c.interiorJump >= 0);
      assert.ok(c.mse >= 0 && c.mse <= 1);
      assert.ok(c.psnrDb > 0 && c.psnrDb <= 99);
      assert.equal(c.patternId, T.PATTERNS[p].id);
      assert.equal(c.ditherId, DL.DITHERS[d].id);
      assert.ok(c.unitError < 1e-5, 'unit normals hold');
      assert.ok(c.aoMean > 0 && c.aoMean <= 1);
      assert.ok(c.roughnessMean >= 0 && c.roughnessMean <= 1);
      assert.ok(Math.abs(c.bias) < 0.05, 'mean bias under five percent');
    });
  }
}

test('comparator: the four dithers on one pattern share the luma mean but not the indices', () => {
  const report = getReport();
  for (let p = 0; p < 4; p++) {
    const means = [0, 1, 2, 3].map((d) => report.cells.find((c) => c.pattern === p && c.dither === d).meanLuma);
    for (const m of means) assert.equal(m, means[0], 'same shaded input');
    const mses = [0, 1, 2, 3].map((d) => report.cells.find((c) => c.pattern === p && c.dither === d).mse);
    assert.ok(new Set(mses).size > 1, 'dither choice changes the error');
  }
});

test('comparator: more quantization levels lower the reconstruction error', () => {
  const coarse = DL.compare({ seed: 7, levels: 2 });
  const fine = DL.compare({ seed: 7, levels: 16 });
  const mseSum = (r) => r.cells.reduce((s, c) => s + c.mse, 0);
  assert.ok(mseSum(fine) < mseSum(coarse));
});

test('comparator: spread zero is deterministic and bias near zero on flat fields', () => {
  const o = DL.normalizeOptions({ seed: 7 });
  const maps = T.synthesize({ pattern: 0, size: 64, seed: 7, strength: 4, aoRadius: 6 });
  const shaded = T.shade(maps, o.light, o.elev);
  const idx = T.ditherToPalette(shaded, 64, 5, 0, 2, 6);
  const cell = DL.cellMetrics(0, 2, maps, shaded, idx, o);
  assert.ok(Number.isFinite(cell.psnrDb));
  assert.equal(cell.purity, 1);
});

test('comparator: honors a smaller grid', () => {
  const r = DL.compare({ seed: 3, size: 16 });
  assert.equal(r.size, 16);
  assert.equal(r.cells.length, 16);
  for (const c of r.cells) assert.equal(c.purity, 1);
});

test('comparator: light angle and exposure flow into the shaded luma', () => {
  const a = DL.compare({ seed: 7, light: 0 });
  const b = DL.compare({ seed: 7, light: Math.PI });
  assert.notDeepEqual(a.cells.map((c) => c.meanLuma), b.cells.map((c) => c.meanLuma));
  const bright = DL.compare({ seed: 7, exposure: 1.8 });
  const dark = DL.compare({ seed: 7, exposure: 0.4 });
  assert.ok(bright.cells[0].meanLuma >= dark.cells[0].meanLuma);
});

test('comparator: hostile options are normalized before synthesis', () => {
  const r = DL.compare({ seed: NaN, strength: Infinity, levels: 'junk', size: 33 });
  assert.equal(r.size, 64);
  for (const c of r.cells) assert.equal(c.purity, 1);
});

/* ------------------------------------------------------------------ */
/* stable stringify, payload, digest                                   */
/* ------------------------------------------------------------------ */

test('stringify: key order never changes the digest', () => {
  const a = { x: 1, y: [3, 2], z: { b: 2, a: 1 } };
  const b = { z: { a: 1, b: 2 }, y: [3, 2], x: 1 };
  assert.equal(DL.stableStringify(a), DL.stableStringify(b));
  assert.equal(DL.digestPayload(a), DL.digestPayload(b));
});

test('stringify: arrays keep order and nested objects sort', () => {
  assert.equal(DL.stableStringify({ b: [2, 1], a: 1 }), '{"a":1,"b":[2,1]}');
  assert.equal(DL.stableStringify([{ y: 2, x: 1 }]), '[{"x":1,"y":2}]');
});

test('stringify: primitive edge cases serialize safely', () => {
  assert.equal(DL.stableStringify(null), 'null');
  assert.equal(DL.stableStringify(undefined), 'null');
  assert.equal(DL.stableStringify(NaN), 'null');
  assert.equal(DL.stableStringify(Infinity), 'null');
  assert.equal(DL.stableStringify('x"'), '"x\\""');
});

test('stringify: a circular structure degrades to null instead of blowing the stack', () => {
  const c = { a: 1 };
  c.self = c;
  assert.doesNotThrow(() => DL.stableStringify(c));
  assert.equal(DL.stableStringify(c), '{"a":1,"self":null}');
  const shared = { z: 1 };
  assert.equal(DL.stableStringify({ a: shared, b: shared }), '{"a":{"z":1},"b":{"z":1}}', 'shared non-circular refs still serialize');
});

test('stringify: verify still rejects a forged payload with a planted cycle', () => {
  const b = DL.brief({ seed: 7 });
  const forged = JSON.parse(JSON.stringify(b.payload));
  forged.cycle = forged;
  assert.equal(DL.verify(forged, b.digest).ok, false);
});

test('payload: carries matrices, ramps, cells and the normalized options', () => {
  const b = DL.brief({ seed: 7 });
  const p = b.payload;
  assert.equal(p.tool, DL.TOOL);
  assert.equal(p.version, DL.VERSION);
  assert.equal(p.cells.length, 16);
  assert.equal(p.matrices.bayer2.length, 2);
  assert.equal(p.matrices.bayer4.length, 4);
  assert.equal(p.matrices.bayer8.length, 8);
  for (const id of ['bayer-2x2', 'bayer-4x4', 'bayer-8x8', 'scanline-halftone']) {
    assert.ok(p.toneRamps[id], 'ramp ' + id);
    assert.equal(p.toneRamps[id].dithered.length, 32);
  }
  assert.deepEqual(p.options.seed, 7);
});

test('payload: every cell carries rounded metrics', () => {
  const p = DL.brief({ seed: 7 }).payload;
  for (const c of p.cells) {
    assert.equal(c.purity, 1);
    for (const k of ['meanLuma', 'bias', 'mse', 'psnrDb', 'seamJump', 'interiorJump', 'seamRatio', 'aoMean', 'roughnessMean']) {
      assert.ok(Number.isFinite(c[k]), k);
      assert.equal(c[k], Math.round(c[k] * 1e6) / 1e6, k + ' rounded to 6');
    }
    assert.equal(c.unitError, getReport().cells.find((x) => x.patternId === c.pattern && x.ditherId === c.dither).unitError, 'unit error unrounded for precision');
  }
});

test('digest: a 64-hex fingerprint stamps the canonical payload', () => {
  const b = DL.brief({ seed: 7 });
  assert.match(b.digest, /^[0-9a-f]{64}$/);
  assert.equal(b.digest, nodeDigest(DL.stableStringify(b.payload)), 'pure JS digest equals the reference');
});

test('digest: any option change produces a different fingerprint', () => {
  const base = DL.brief({ seed: 7 }).digest;
  for (const o of [{ seed: 8 }, { levels: 6 }, { spread: 0.5 }, { strength: 5 }, { aoRadius: 8 }, { palette: 2 }, { scanPeriod: 8 }, { light: 1.2 }, { exposure: 1.4 }]) {
    assert.notEqual(DL.brief(o).digest, base, JSON.stringify(o));
  }
});

test('digest: normalized-away changes keep the fingerprint', () => {
  assert.equal(DL.brief({ seed: 7, size: 33 }).digest, DL.brief({ seed: 7 }).digest, 'size 33 normalizes to 64');
  assert.equal(DL.brief({ seed: 7, junk: 1 }).digest, DL.brief({ seed: 7 }).digest, 'unknown fields drop');
});

/* ------------------------------------------------------------------ */
/* exporters                                                           */
/* ------------------------------------------------------------------ */

test('csvCell: formula triggers get a quote prefix', () => {
  assert.equal(DL.csvCell('=1+1'), "'=1+1");
  assert.equal(DL.csvCell('=CMD()'), "'=CMD()");
  assert.equal(DL.csvCell('+2'), "'+2");
  assert.equal(DL.csvCell('-3'), '-3');
  assert.equal(DL.csvCell('@SUM(A1:A9)'), "'@SUM(A1:A9)");
  assert.equal(DL.csvCell('\t=1'), "'\t=1");
  assert.equal(DL.csvCell(' =x'), "' =x");
});

test('csvCell: commas, quotes and newlines get CSV quoting', () => {
  assert.equal(DL.csvCell('a,b'), '"a,b"');
  assert.equal(DL.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(DL.csvCell('x\ny'), '"x\ny"');
  assert.equal(DL.csvCell('plain'), 'plain');
});

test('csvCell: numbers, null and undefined serialize without escapes', () => {
  assert.equal(DL.csvCell(0), '0');
  assert.equal(DL.csvCell(-1.5), '-1.5', 'plain negative numbers stay numeric');
  assert.equal(DL.csvCell(null), '');
  assert.equal(DL.csvCell(undefined), '');
});

test('csvCell: a formula carrying quotes is prefixed and quoted, never live', () => {
  const out = DL.csvCell('=HYPERLINK("http://x")');
  const field = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
  assert.ok(field.startsWith("'"), 'field begins with the quote prefix');
  assert.ok(!/^[=+\-@\t\r]/.test(field), 'first parsed char is not a trigger');
});

test('exportCSV: provenance header, column row and 16 data rows', () => {
  const b = DL.brief({ seed: 7 });
  const lines = b.csv.split('\n');
  assert.equal(lines[0], '# texelforge-calibration-brief');
  assert.equal(lines[1], '# sha256 ' + b.digest);
  assert.match(lines[2], /^# options .*seed=7/);
  assert.equal(lines[3], 'pattern,dither,mean_luma,bias,mse,psnr_db,seam_jump,interior_jump,seam_ratio,unit_error,ao_mean,roughness_mean,distinct_colors,palette_purity');
  const rows = lines.slice(4, -1);
  assert.equal(rows.length, 16);
  for (const row of rows) assert.equal(row.split(',').length, 14, row);
});

test('exportCSV: no data cell begins with a formula trigger', () => {
  const b = DL.brief({ seed: 7 });
  for (const row of b.csv.split('\n').slice(4, -1)) {
    for (const field of row.split(',')) {
      const plainNegative = /^-(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(field);
      assert.ok(plainNegative || !/^[=+\-@\t\r]/.test(field), 'unsafe cell ' + field);
    }
  }
});

test('exportCSV: a crafted hostile field cannot start a formula', () => {
  const payload = DL.brief({ seed: 7 }).payload;
  const forged = JSON.parse(JSON.stringify(payload));
  forged.cells[0].pattern = '=EVIL()';
  const text = DL.exportCSV(forged, 'f'.repeat(64));
  const row = text.split('\n')[4];
  assert.ok(row.startsWith("'=EVIL()"), row);
});

test('exportJSON: wraps the payload with tool, version and digest', () => {
  const b = DL.brief({ seed: 7 });
  const parsed = JSON.parse(b.json);
  assert.equal(parsed.tool, DL.TOOL);
  assert.equal(parsed.version, DL.VERSION);
  assert.equal(parsed.sha256, b.digest);
  assert.deepEqual(parsed.payload, b.payload);
  assert.ok(b.json.endsWith('\n'));
});

test('exportJSON: the digest inside the file verifies the payload inside it', () => {
  const b = DL.brief({ seed: 7 });
  const r = DL.verify(b.json);
  assert.ok(r.ok, 'self-contained export verifies');
  assert.equal(r.actual, b.digest);
});

test('exportMarkdown: heading, options line, 16-row table and digest footer', () => {
  const b = DL.brief({ seed: 7 });
  const lines = b.markdown.split('\n');
  assert.equal(lines[0], '# TexelForge calibration brief');
  assert.match(lines[2], /seed 7, bump 4, occlusion radius 6, 5 levels, spread 1/);
  const rows = lines.filter((l) => l.startsWith('| ') && !l.startsWith('| ---') && !l.startsWith('| Pattern'));
  assert.equal(rows.length, 16);
  assert.ok(b.markdown.includes('sha256 ' + b.digest));
});

test('digest parity: one value stamps the JSON, CSV and Markdown exports', () => {
  const b = DL.brief({ seed: 9, strength: 5 });
  assert.ok(b.json.includes('"sha256": "' + b.digest + '"'));
  assert.ok(b.csv.includes('# sha256 ' + b.digest));
  assert.ok(b.markdown.includes('sha256 ' + b.digest));
});

test('exporters: a payload change shifts the digest everywhere at once', () => {
  const a = DL.brief({ seed: 7 });
  const b = DL.brief({ seed: 8 });
  assert.notEqual(a.digest, b.digest);
  assert.ok(!a.json.includes(b.digest));
  assert.ok(!a.csv.includes(b.digest));
  assert.ok(!a.markdown.includes(b.digest));
});

/* ------------------------------------------------------------------ */
/* verify                                                              */
/* ------------------------------------------------------------------ */

test('verify: an honest payload passes', () => {
  const b = DL.brief({ seed: 7 });
  const r = DL.verify(b.payload, b.digest);
  assert.ok(r.ok);
  assert.equal(r.actual, b.digest);
  assert.equal(r.expected, b.digest);
});

test('verify: a single flipped digit in a cell is rejected', () => {
  const b = DL.brief({ seed: 7 });
  const forged = JSON.parse(JSON.stringify(b.payload));
  forged.cells[3].bias = forged.cells[3].bias + 0.000001;
  assert.equal(DL.verify(forged, b.digest).ok, false);
});

test('verify: a deleted field is rejected', () => {
  const b = DL.brief({ seed: 7 });
  const forged = JSON.parse(JSON.stringify(b.payload));
  delete forged.cells[5];
  assert.equal(DL.verify(forged, b.digest).ok, false);
});

test('verify: an added field is rejected', () => {
  const b = DL.brief({ seed: 7 });
  const forged = JSON.parse(JSON.stringify(b.payload));
  forged.extra = 1;
  assert.equal(DL.verify(forged, b.digest).ok, false);
});

test('verify: a reordered field list still verifies (canonical form)', () => {
  const b = DL.brief({ seed: 7 });
  const shuffled = { cells: b.payload.cells, version: b.payload.version, tool: b.payload.tool, options: b.payload.options, patterns: b.payload.patterns, dithers: b.payload.dithers, matrices: b.payload.matrices, toneRamps: b.payload.toneRamps };
  assert.ok(DL.verify(shuffled, b.digest).ok);
});

test('verify: wrong digest length is rejected rather than crashing', () => {
  const b = DL.brief({ seed: 7 });
  for (const bad of ['', 'abc', 'f'.repeat(63), 'f'.repeat(65), null, undefined]) {
    assert.equal(DL.verify(b.payload, bad).ok, false, String(bad));
  }
});

test('verify: unparseable input returns a clean rejection', () => {
  const r = DL.verify('not json {{{', 'f'.repeat(64));
  assert.equal(r.ok, false);
  assert.equal(r.actual, null);
});

test('verify: the exported JSON string self-verifies', () => {
  const b = DL.brief({ seed: 11 });
  assert.ok(DL.verify(b.json).ok);
});

test('verify: a tampered exported JSON string is rejected', () => {
  const b = DL.brief({ seed: 11 });
  const parsed = JSON.parse(b.json);
  parsed.payload.cells[0].mse = 0.999;
  assert.equal(DL.verify(JSON.stringify(parsed)).ok, false);
});

test('verify: non-object payloads reject cleanly', () => {
  for (const bad of [null, 5, 'x', true]) {
    assert.equal(DL.verify(bad, 'f'.repeat(64)).ok, false);
  }
});

/* ------------------------------------------------------------------ */
/* brief cache                                                         */
/* ------------------------------------------------------------------ */

test('brief: identical options return the identical cached entry', () => {
  const a = DL.brief({ seed: 7 });
  const b = DL.brief({ seed: 7 });
  assert.ok(a === b, 'same object identity');
  assert.equal(a.key, b.key);
});

test('brief: the key is the canonical option set', () => {
  const a = DL.brief({ seed: 7, levels: 5 });
  const b = DL.brief({ levels: 5, seed: 7 });
  assert.equal(a.key, b.key, 'field order does not matter');
  assert.ok(a === b);
});

test('brief: every export in one entry carries the same digest', () => {
  const b = DL.brief({ seed: 21 });
  assert.ok(b.json.includes(b.digest));
  assert.ok(b.csv.includes(b.digest));
  assert.ok(b.markdown.includes(b.digest));
  assert.ok(DL.verify(b.json).ok);
});

test('brief: cache stays bounded under an option sweep', () => {
  for (let s = 0; s < 40; s++) DL.brief({ seed: s, size: 8 });
  const fresh = DL.brief({ seed: 7 });
  assert.ok(fresh.digest);
});

/* ------------------------------------------------------------------ */
/* hash sync                                                           */
/* ------------------------------------------------------------------ */

test('params: parser handles empty, hash and query prefixes', () => {
  assert.deepEqual(DL.parseParams(''), []);
  assert.deepEqual(DL.parseParams('#'), []);
  assert.deepEqual(DL.parseParams('?'), []);
  assert.deepEqual(DL.parseParams('#a=1&b=2'), [['a', '1'], ['b', '2']]);
  assert.deepEqual(DL.parseParams('?x=y'), [['x', 'y']]);
});

test('params: parser survives malformed input without throwing', () => {
  for (const s of ['a', '=v', 'a=b=c', '%', '%zz', 'a=%E4', null, undefined, 5]) {
    assert.doesNotThrow(() => DL.parseParams(s), JSON.stringify(s));
  }
  assert.deepEqual(DL.parseParams('a'), [['a', '']]);
  assert.deepEqual(DL.parseParams('=v'), [['', 'v']]);
  assert.deepEqual(DL.parseParams('a=b=c'), [['a', 'b=c']]);
});

test('params: keys and values decode plus and percent forms', () => {
  assert.deepEqual(DL.parseParams('a+b=c+d'), [['a b', 'c d']]);
  assert.deepEqual(DL.parseParams('x=%41'), [['x', 'A']]);
});

test('applyHash: whitelisted keys land on own fields, everything else is dropped', () => {
  const t = { dither: 0, pattern: 0, tab: 0, extra: 9 };
  DL.applyHash(t, 'ld=2&lp=1&it=3&zz=8&extra=0');
  assert.equal(t.dither, 2);
  assert.equal(t.pattern, 1);
  assert.equal(t.tab, 3);
  assert.equal(t.extra, 9, 'unlisted fields are never written');
  assert.ok(!DL.own(t, 'zz'));
});

test('applyHash: proto and constructor keys cannot pollute state', () => {
  const t = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(t, 'ld=1&__proto__=x&constructor=2&prototype=3');
  assert.equal(t.dither, 1);
  assert.equal(({}).x, undefined, 'no global pollution');
  assert.equal(DL.own(t, '__proto__'), false, 'no proto field minted');
  assert.equal(DL.own(t, 'constructor'), false);
});

test('applyHash: a hostile target shape still only gets whitelisted fields', () => {
  const t = Object.create({ dither: 9 });
  DL.applyHash(t, 'ld=3&it=2');
  assert.equal(DL.own(t, 'dither'), false, 'inherited field not written');
  assert.equal(t.dither, 9, 'prototype unchanged');
});

test('applyHash: non-finite and empty values are skipped', () => {
  const t = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(t, 'ld=NaN&lp=Infinity&it=&xx=1');
  assert.deepEqual(t, { dither: 0, pattern: 0, tab: 0 });
});

test('applyHash: out-of-range values clamp into the lab range', () => {
  const t = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(t, 'ld=99&lp=-4&it=2.6');
  assert.deepEqual(t, { dither: 3, pattern: 0, tab: 3 });
});

test('applyHash: the first duplicate key wins like URLSearchParams.get', () => {
  const t = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(t, 'ld=1&ld=3');
  assert.equal(t.dither, 1);
});

test('serializeHash: only own whitelisted fields are written', () => {
  assert.equal(DL.serializeHash({ dither: 2, pattern: 1, tab: 3 }), 'ld=2&lp=1&it=3');
  const polluted = Object.create({ dither: 9 });
  polluted.pattern = 2;
  assert.equal(DL.serializeHash(polluted), 'lp=2', 'inherited dither skipped');
});

test('serializeHash: non-finite and missing fields drop out', () => {
  assert.equal(DL.serializeHash({ dither: NaN, pattern: 2 }), 'lp=2');
  assert.equal(DL.serializeHash({}), '');
  assert.equal(DL.serializeHash(null), '');
});

test('serializeHash: values round and clamp', () => {
  assert.equal(DL.serializeHash({ dither: 2.6, pattern: -1, tab: 99 }), 'ld=3&lp=0&it=3');
});

test('hash round-trip: serialize then apply restores the lab state', () => {
  const src = { dither: 3, pattern: 2, tab: 3 };
  const dest = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(dest, DL.serializeHash(src));
  assert.deepEqual(dest, src);
});

test('LAB_HASH_KEYS: mirrors the module table for the page', () => {
  assert.deepEqual(DL.LAB_HASH_KEYS, [['ld', 'dither', 0, 3], ['lp', 'pattern', 0, 3], ['it', 'tab', 0, 3]]);
});

test('own: only own enumerable fields count', () => {
  const t = { a: 1 };
  assert.ok(DL.own(t, 'a'));
  assert.ok(!DL.own(t, 'b'));
  assert.ok(!DL.own(t, 'hasOwnProperty'), 'inherited method is not own');
  const child = Object.create(t);
  assert.ok(!DL.own(child, 'a'), 'inherited field is not own');
});

test('params: duplicate keys keep their order for first-wins reads', () => {
  const pairs = DL.parseParams('a=1&a=2&b=3');
  assert.deepEqual(pairs, [['a', '1'], ['a', '2'], ['b', '3']]);
});

test('params: an object full of hostile pairs is skipped by applyHash', () => {
  const t = { dither: 0, pattern: 0, tab: 0 };
  DL.applyHash(t, 'ld=%&lp=%zz&it=%41');
  assert.deepEqual(t, { dither: 0, pattern: 0, tab: 0 }, 'bad percent escapes decode to junk and drop');
});

test('verify: an uppercase digest never matches', () => {
  const b = DL.brief({ seed: 7 });
  assert.equal(DL.verify(b.payload, b.digest.toUpperCase()).ok, false);
});

test('brief: different option sets give different cached entries', () => {
  const a = DL.brief({ seed: 7 });
  const b = DL.brief({ seed: 7, spread: 0.5 });
  assert.ok(a !== b);
  assert.notEqual(a.key, b.key);
});

test('cellMetrics: hostile shaded data is sanitized, never NaN', () => {
  const maps = T.synthesize({ pattern: 0, size: 16, seed: 7, strength: 4, aoRadius: 6 });
  const o = DL.normalizeOptions({ size: 16 });
  const shaded = new Float32Array(16 * 16).fill(NaN);
  const idx = T.ditherToPalette(shaded, 16, 5, 1, 2, 6);
  const cell = DL.cellMetrics(0, 2, maps, shaded, idx, o);
  for (const k of ['meanLuma', 'bias', 'mse', 'psnrDb', 'seamRatio', 'aoMean', 'roughnessMean', 'purity']) {
    assert.ok(Number.isFinite(cell[k]), k + ' stays finite');
  }
  assert.equal(cell.purity, 1, 'quantized indices stay in the ramp');
});

test('cellMetrics: a short or corrupt buffer still gives finite metrics', () => {
  const maps = T.synthesize({ pattern: 0, size: 16, seed: 7, strength: 4, aoRadius: 6 });
  const o = DL.normalizeOptions({ size: 64 });
  const shaded = new Float32Array(10).fill(0.5);
  const idx = new Array(10).fill(2);
  idx[3] = NaN;
  const cell = DL.cellMetrics(0, 2, maps, shaded, idx, o);
  for (const k of ['meanLuma', 'bias', 'mse', 'psnrDb', 'purity']) {
    assert.ok(Number.isFinite(cell[k]), k);
  }
  assert.ok(cell.purity < 1, 'the NaN index registers as an impurity');
  assert.equal(cell.distinctColors, 2, 'the corrupt index is counted separately');
});

test('cellMetrics: out-of-range palette indices drop the purity proof', () => {
  const maps = T.synthesize({ pattern: 0, size: 16, seed: 7, strength: 4, aoRadius: 6 });
  const o = DL.normalizeOptions({ size: 16 });
  const shaded = new Float32Array(16 * 16).fill(0.5);
  const idx = new Int32Array(16 * 16).fill(0);
  idx[0] = 99;
  const cell = DL.cellMetrics(0, 2, maps, shaded, idx, o);
  assert.ok(cell.purity < 1);
  assert.equal(cell.distinctColors, 2);
});

test('markdown: the header row, separator and digest footer are exact', () => {
  const b = DL.brief({ seed: 7 });
  const sep = b.markdown.split('\n').filter((l) => l.startsWith('| ---'));
  assert.equal(sep.length, 1);
  assert.ok(b.markdown.includes('| Pattern | Dither | Bias | PSNR dB | Seam / interior | Unit error | Mean AO | Mean rough | Purity |'));
  const last = b.markdown.trimEnd().split('\n').pop();
  assert.equal(last, 'sha256 ' + b.digest);
});

/* ------------------------------------------------------------------ */
/* self-tests                                                          */
/* ------------------------------------------------------------------ */

test('self-tests: at least 16 checks exist and every one passes', () => {
  const results = DL.selfTests();
  assert.ok(results.length >= 16, results.length + ' checks');
  for (const r of results) assert.ok(r.pass, r.id + ' failed: ' + r.detail);
});

test('self-tests: every entry reports id, name, pass and detail', () => {
  for (const r of DL.selfTests()) {
    assert.ok(typeof r.id === 'string' && r.id.length > 0);
    assert.ok(typeof r.name === 'string' && r.name.length > 0);
    assert.equal(typeof r.pass, 'boolean');
    assert.equal(typeof r.detail, 'string');
  }
});

test('self-tests: deterministic across repeated runs', () => {
  const a = DL.selfTests();
  const b = DL.selfTests();
  assert.deepEqual(a.map((r) => r.id), b.map((r) => r.id));
  assert.deepEqual(a.map((r) => r.pass), b.map((r) => r.pass));
});

test('self-tests: the tamper check really verifies then rejects', () => {
  const r = DL.selfTests().find((x) => x.id === 'tamper');
  assert.ok(r.pass);
  const b = DL.brief({ seed: 7 });
  assert.ok(DL.verify(b.payload, b.digest).ok);
  const forged = JSON.parse(JSON.stringify(b.payload));
  forged.cells[0].psnrDb += 1;
  assert.equal(DL.verify(forged, b.digest).ok, false);
});

test('self-tests: the hash check really round-trips', () => {
  const r = DL.selfTests().find((x) => x.id === 'hash-roundtrip');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the CSV check really escapes', () => {
  const r = DL.selfTests().find((x) => x.id === 'csv-escape');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the digest parity check really stamps all three exports', () => {
  const r = DL.selfTests().find((x) => x.id === 'digest-parity');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the AO check uses an exactly-flat plane', () => {
  const r = DL.selfTests().find((x) => x.id === 'ao-flat');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the Sobel check recovers the analytic slope', () => {
  const r = DL.selfTests().find((x) => x.id === 'sobel-ramp');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the unit normal bound is stricter than 1e-5', () => {
  const r = DL.selfTests().find((x) => x.id === 'unit-normal');
  assert.ok(r.pass, r.detail);
});

test('self-tests: the purity check covers all 16 cells', () => {
  const r = DL.selfTests().find((x) => x.id === 'palette-purity');
  assert.ok(r.pass, r.detail);
});

test('self-tests: SHA-256 KAT count and ids', () => {
  const ids = DL.selfTests().filter((r) => r.id.startsWith('sha256-'));
  assert.ok(ids.length >= 5, 'at least five digest checks');
  for (const r of ids) assert.ok(r.pass, r.id);
});

/* ------------------------------------------------------------------ */
/* page integration                                                    */
/* ------------------------------------------------------------------ */

const GLC = {
  FLOAT: 5126, INT: 5124, BOOL: 35670,
  FLOAT_VEC2: 35664, FLOAT_VEC3: 35665, FLOAT_VEC4: 35666,
  INT_VEC2: 35667, INT_VEC3: 35668, INT_VEC4: 35669,
  BOOL_VEC2: 35671, BOOL_VEC3: 35672, BOOL_VEC4: 35673,
  FLOAT_MAT2: 35674, FLOAT_MAT3: 35675, FLOAT_MAT4: 35676,
  SAMPLER_2D: 35678
};

const UNIFORM_SPECS = [
  ['u_resolution', GLC.FLOAT_VEC2, 1],
  ['u_time', GLC.FLOAT, 1],
  ['u_view', GLC.FLOAT_MAT3, 1],
  ['u_camPos', GLC.FLOAT_VEC3, 1],
  ['u_geometry', GLC.INT, 1],
  ['u_lightAngle', GLC.FLOAT, 1],
  ['u_exposure', GLC.FLOAT, 1],
  ['u_brush', GLC.FLOAT, 1],
  ['u_dither', GLC.INT, 1],
  ['u_levels', GLC.FLOAT, 1],
  ['u_spread', GLC.FLOAT, 1],
  ['u_scanPeriod', GLC.FLOAT, 1],
  ['u_palette[0]', GLC.FLOAT_VEC3, 5],
  ['u_paletteSize', GLC.INT, 1],
  ['u_bgLuma', GLC.FLOAT, 1]
];

function standInGpu() {
  const values = new Map();
  const calls = { drawArrays: 0, viewport: [] };
  const gl = {
    COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82, ACTIVE_UNIFORMS: 0x8B86,
    VERTEX_SHADER: 0x8B31, FRAGMENT_SHADER: 0x8B30,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88E4, FLOAT: 5126, TRIANGLES: 4,
    _values: values,
    _calls: calls,
    createShader(type) { return { type, src: '' }; },
    shaderSource(sh, src) { sh.src = src; },
    getShaderSource(sh) { return sh.src; },
    compileShader() {},
    getShaderParameter() { return true; },
    getShaderInfoLog() { return ''; },
    deleteShader() {},
    createProgram() { return {}; },
    attachShader() {},
    bindAttribLocation() {},
    linkProgram() {},
    getProgramParameter(_p, pname) { return pname === 0x8B86 ? UNIFORM_SPECS.length : true; },
    getProgramInfoLog() { return ''; },
    getActiveUniform(_p, i) { const [name, type, size] = UNIFORM_SPECS[i]; return { name, type, size }; },
    getUniformLocation(_p, name) { return name; },
    useProgram() {},
    createVertexArray() { return {}; },
    bindVertexArray() {},
    createBuffer() { return {}; },
    bindBuffer() {},
    bufferData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    viewport(x, y, w, h) { calls.viewport = [x, y, w, h]; },
    drawArrays() { calls.drawArrays++; },
    bindFramebuffer() {},
    readPixels() {},
    isContextLost() { return false; },
    uniform1f(loc, v) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), v); },
    uniform2f(loc, a, b) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), [a, b]); },
    uniform3f(loc, a, b, c) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), [a, b, c]); },
    uniform1i(loc, v) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), v); },
    uniform3fv(loc, v) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), Array.from(v)); },
    uniformMatrix3fv(loc, _t, v) { if (loc !== null) values.set(String(loc).replace(/\[0\]$/, ''), Array.from(v)); },
    getUniform(_p, loc) {
      const arr = /^(.+)\[(\d+)\]$/.exec(loc);
      if (arr) {
        const flat = values.get(arr[1]);
        if (!flat) return [0, 0, 0];
        return flat.slice(Number(arr[2]) * 3, Number(arr[2]) * 3 + 3);
      }
      return values.get(loc);
    }
  };
  return gl;
}

function bootPage(hash = '', { gpu = true, lab = true, maps = true } = {}) {
  const nodes = [];
  const byId = new Map();
  const documentListeners = new Map();
  const winListeners = new Map();
  const timers = new Map();
  const frames = [];
  const hashWrites = [];
  const gl = gpu ? standInGpu() : null;
  const syntheses = [];
  const location = { hash, href: 'https://local.test/index.html' + hash };
  let timerId = 0;
  let clock = 0;

  function element(tag, attrs = {}) {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      attributes: {},
      children: [],
      dataset: {},
      style: { setProperty() {}, width: '', height: '', background: '' },
      classList: { add() {}, remove() {} },
      hidden: false,
      checked: false,
      disabled: false,
      tabIndex: 0,
      className: '',
      _explicitText: null,
      get textContent() {
        if (this._explicitText !== null) return this._explicitText;
        let s = '';
        for (const c of this.children) s += typeof c === 'string' ? c : c.textContent;
        return s;
      },
      set textContent(v) { this._explicitText = String(v); this.children.length = 0; },
      value: '',
      setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (['id', 'name', 'value', 'type', 'min', 'max'].includes(name)) this[name] = String(value);
        if (name === 'hidden') this.hidden = true;
        if (name === 'id') byId.set(String(value), this);
      },
      getAttribute(name) { return this.attributes[name]; },
      append(...children) { for (const c of children) { c.parent = node; this.children.push(c); } },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
      contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; },
      click() { this.fire('click'); },
      addEventListener(type, listener) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(listener);
      },
      fire(type, event = {}) {
        const ev = { target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, defaultPrevented: false, ...event };
        for (const listener of listeners.get(type) || []) listener(ev);
        return ev;
      },
      focus() { document.activeElement = this; },
      blur() {},
      setPointerCapture() {},
      releasePointerCapture() {},
      getBoundingClientRect() { return { width: 640, height: 480, left: 0, top: 0 }; },
      getContext(kind) {
        if (kind === 'webgl2') return gl;
        return {
          imageSmoothingEnabled: true,
          createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
          putImageData() {},
          drawImage() {}
        };
      }
    };
    if (tag === 'canvas') node.toBlob = (cb) => cb({ size: 12 });
    nodes.push(node);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  }

  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const match of markup.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const attrs = Object.fromEntries([...match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] || '']));
    if (attrs.id) element(match[1], attrs);
  }
  const document = {
    activeElement: null,
    body: element('body'),
    createElement: element,
    createElementNS: (_ns, tag) => element(tag),
    querySelector(selector) {
      if (selector.startsWith('#')) return byId.get(selector.slice(1));
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const name = selector.match(/^input\[name="([^"]+)"\]$/);
      assert.ok(name, `supported selector: ${selector}`);
      return nodes.filter((node) => node.tagName === 'INPUT' && node.name === name[1]);
    },
    addEventListener(type, listener) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(listener);
    },
    fire(type, event = {}) {
      const ev = { preventDefault() { this.defaultPrevented = true; }, defaultPrevented: false, ...event };
      for (const listener of documentListeners.get(type) || []) listener(ev);
      return ev;
    }
  };
  const window = {
    TexelMaps: {
      ...T,
      synthesize(options) {
        syntheses.push(JSON.parse(JSON.stringify(options)));
        return T.synthesize(options);
      }
    },
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1,
    addEventListener(type, listener) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(listener);
    },
    fireWin(type, event = {}) {
      for (const listener of winListeners.get(type) || []) listener({ preventDefault() {}, ...event });
    }
  };
  if (!maps) window.TexelMaps = undefined;
  if (lab) window.DitherLab = DL;
  vm.runInNewContext(inline[0], {
    document,
    window,
    location,
    URLSearchParams,
    URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
    Blob: class { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } },
    history: { replaceState(_state, _title, url) { location.hash = url; hashWrites.push(url); } },
    setTimeout(callback, delay = 0) { timers.set(++timerId, { callback, at: clock + delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(callback) { frames.push(callback); },
    ResizeObserver: class { observe() {} },
    WebGL2RenderingContext: GLC,
    performance: { now: () => clock }
  });
  if (gpu) assert.equal(byId.get('linkState').dataset.ok, 'true');
  else assert.equal(byId.get('noticeTitle').textContent, 'WebGL 2 is not available');
  return {
    byId,
    document,
    nodes,
    gl,
    window,
    syntheses,
    location,
    hashWrites,
    values: gl ? gl._values : null,
    calls: gl ? gl._calls : null,
    frame(now) {
      clock = now;
      const callback = frames.shift();
      assert.ok(callback, 'an animation frame is scheduled');
      callback(now);
      for (const [id, timer] of [...timers]) {
        if (timer.at <= clock) { timers.delete(id); timer.callback(); }
      }
    },
    flushHash() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach((timer) => timer.callback());
    },
    radio(name, value) {
      return nodes.find((node) => node.name === name && node.value === String(value));
    },
    cells(cls) {
      return nodes.filter((node) => (node.className || '').split(' ').includes(cls));
    },
    /* Live-tree comparator cells only: re-renders leave detached nodes in
       the nodes log, so walk the table instead of the global list. */
    labCells() {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if ((c.className || '').split(' ').includes('lab-cell')) out.push(c);
          walk(c);
        }
      };
      walk(byId.get('labTableBody'));
      return out;
    },
    input(id, value) {
      const node = byId.get(id);
      node.value = String(value);
      node.fire('input');
    }
  };
}

test('page lab: the fourth tab renders the comparator, svgs, digest and self-tests', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  assert.equal(page.byId.get('panelLab').hidden, false);
  assert.equal(page.labCells().length, 16, '16 comparator cells');
  assert.match(page.byId.get('labDigest').textContent, /^[0-9a-f]{64}$/);
  assert.equal(page.byId.get('labSelfSummary').textContent, DL.selfTests().length + '/' + DL.selfTests().length + ' self-tests passing');
  assert.ok(page.byId.get('labBayerSvg').children.length > 0, 'bayer svg drawn');
  assert.ok(page.byId.get('labRampSvg').children.length > 0, 'ramp svg drawn');
});

test('page lab: comparator table has dither rows, pattern columns and a sel cell', () => {
  const page = bootPage('#t=4&ld=2&lp=1');
  page.byId.get('tabLab').fire('click');
  const sel = page.labCells().filter((c) => c.attributes['data-sel'] === 'true');
  assert.equal(sel.length, 1);
  assert.match(sel[0].attributes['aria-label'], /Cobblestone with Bayer 8x8/);
  const heads = page.byId.get('labTableHead').children;
  assert.equal(heads.length, 5, 'corner plus four patterns');
  assert.ok(heads.every((n) => n.attributes.scope === 'col'));
  const rowHeads = page.byId.get('labTableBody').children.map((tr) => tr.children[0]);
  assert.equal(rowHeads.length, 4);
  assert.ok(rowHeads.every((n) => n.attributes.scope === 'row'));
});

test('page lab: clicking a comparator cell selects the pairing and writes the hash', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  const target = page.labCells().find((c) => /Corroded noise with Scanline halftone/.test(c.attributes['aria-label']));
  target.fire('click');
  page.flushHash();
  const h = new URLSearchParams(page.location.hash.slice(1));
  assert.equal(h.get('ld'), '3');
  assert.equal(h.get('lp'), '3');
  assert.equal(page.radio('labdither', 3).checked, true, 'the radios mirror the picked cell');
  assert.equal(page.radio('labpattern', 3).checked, true);
});

test('page lab: the lab radios drive the selection and the share keys', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labDitherKeys').fire('change', { target: { value: '2' } });
  page.byId.get('labPatternKeys').fire('change', { target: { value: '3' } });
  page.flushHash();
  const h = new URLSearchParams(page.location.hash.slice(1));
  assert.equal(h.get('ld'), '2');
  assert.equal(h.get('lp'), '3');
  const sel = page.labCells().filter((c) => c.attributes['data-sel'] === 'true');
  assert.equal(sel.length, 1);
  assert.match(sel[0].attributes['aria-label'], /Corroded noise with Bayer 8x8/);
});

test('page lab: apply pushes the pairing into the scene and maps', () => {
  const page = bootPage('#t=4&ld=3&lp=2');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labApplyBtn').fire('click');
  page.frame(100);
  assert.equal(page.values.get('u_dither'), 3);
  assert.equal(page.radio('dither', 3).checked, true);
  assert.equal(page.radio('mappattern', 2).checked, true);
  assert.match(page.byId.get('chipMode').textContent, /Scanline halftone/);
  assert.match(page.byId.get('live').textContent, /Hex tiles/);
  page.flushHash();
  const h = new URLSearchParams(page.location.hash.slice(1));
  assert.equal(h.get('d'), '3');
  assert.equal(h.get('mp'), '2');
});

test('page lab: it=3 in the hash opens the lab on boot', () => {
  const page = bootPage('#it=3&t=4');
  assert.equal(page.byId.get('panelLab').hidden, false, 'lab panel open on boot');
  assert.equal(page.byId.get('tabLab').attributes['aria-selected'], 'true');
  assert.equal(page.labCells().length, 16);
});

test('page lab: it clamps out-of-range and junk values', () => {
  const high = bootPage('#it=9&t=4');
  assert.equal(high.byId.get('panelLab').hidden, false, 'it=9 clamps to the lab at index 3');
  for (const hash of ['#it=abc&t=4', '#it=&t=4', '#it=-4&t=4']) {
    const page = bootPage(hash);
    assert.equal(page.byId.get('panelLab').hidden, true, hash);
    assert.equal(page.byId.get('panelMaps').hidden, true, hash);
    assert.equal(page.byId.get('panelUniforms').hidden, false, hash + ' leaves the default tab');
  }
});

test('page lab: a full reload restores the lab hash keys', () => {
  const page = bootPage('#g=3&d=2&p=1&mp=2&ms=17&mb=8&mr=9&ld=2&lp=1&it=3');
  assert.equal(page.byId.get('panelLab').hidden, false);
  assert.equal(page.radio('labdither', 2).checked, true);
  assert.equal(page.radio('labpattern', 1).checked, true);
  const sel = page.labCells().filter((c) => c.attributes['data-sel'] === 'true');
  assert.equal(sel.length, 1);
  assert.match(sel[0].attributes['aria-label'], /Cobblestone with Bayer 8x8/);
  page.flushHash();
  const h = new URLSearchParams(page.location.hash.slice(1));
  for (const [k, v] of [['g', '3'], ['d', '2'], ['p', '1'], ['mp', '2'], ['ms', '17'], ['mb', '8'], ['mr', '9'], ['ld', '2'], ['lp', '1'], ['it', '3']]) {
    assert.equal(h.get(k), v, k);
  }
});

test('page lab: tamper demo verifies then reports the rejection', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labTamperBtn').fire('click');
  assert.match(page.byId.get('labStatus').textContent, /passed/);
  assert.match(page.byId.get('labStatus').textContent, /rejected/);
});

test('page lab: self-test button reruns and reports the count', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labSelfBtn').fire('click');
  const n = DL.selfTests().length;
  assert.equal(page.byId.get('labSelfSummary').textContent, n + '/' + n + ' self-tests passing');
  assert.equal(page.byId.get('labSelfList').children.length, n);
});

test('page lab: share link falls back to the status line without a clipboard', () => {
  const page = bootPage('#t=4&ld=2');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labLinkBtn').fire('click');
  assert.match(page.byId.get('labStatus').textContent, /Share link https:\/\/local\.test\/index\.html#/);
  const h = new URLSearchParams(page.byId.get('labStatus').textContent.split('#')[1]);
  assert.equal(h.get('ld'), '2');
  assert.equal(h.get('it'), '3');
  assert.equal(h.get('t'), '4.00');
});

test('page lab: export buttons produce a download and a status note', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabLab').fire('click');
  page.byId.get('labJsonBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /texelforge-calibration-.*\.json/);
  page.byId.get('labCsvBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /\.csv/);
  page.byId.get('labMdBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /\.md/);
});

test('page lab: the tab hides cleanly when the lab module is absent', () => {
  const page = bootPage('#it=3&t=4', { lab: false });
  assert.equal(page.byId.get('tabLab').hidden, true, 'tab hidden');
  assert.equal(page.byId.get('panelLab').hidden, true, 'panel hidden');
  assert.equal(page.byId.get('panelMaps').hidden, false, 'it=3 clamps to the last real tab');
});

test('page lab: bayer svg switches the matrix with the selected dither', () => {
  const page = bootPage('#t=4&ld=0');
  page.byId.get('tabLab').fire('click');
  assert.equal(page.byId.get('labBayerSvg').children.length, 4, '2x2 matrix');
  page.byId.get('labDitherKeys').fire('change', { target: { value: '1' } });
  assert.equal(page.byId.get('labBayerSvg').children.length, 16, '4x4 matrix');
  page.byId.get('labDitherKeys').fire('change', { target: { value: '2' } });
  assert.equal(page.byId.get('labBayerSvg').children.length, 64, '8x8 matrix');
  page.byId.get('labDitherKeys').fire('change', { target: { value: '3' } });
  assert.equal(page.byId.get('labBayerSvg').children.length, 6, 'one scan period of stripes');
});

test('page lab: bayer cells and ramp steps are keyboard focusable', () => {
  const page = bootPage('#t=4&ld=2');
  page.byId.get('tabLab').fire('click');
  const cells = page.byId.get('labBayerSvg').children;
  assert.ok(cells.length > 0);
  for (const c of cells) assert.equal(c.attributes.tabindex, '0');
  const steps = page.byId.get('labRampSvg').children.filter((n) => n.attributes.class === 'lab-svg-step');
  assert.equal(steps.length, 32);
  for (const s of steps) assert.equal(s.attributes.tabindex, '0');
});

test('page lab: map parameter changes rebuild the brief on the debounced render', () => {
  const page = bootPage('#t=4&it=3');
  const d1 = page.byId.get('labDigest').textContent;
  page.input('mapStrength', 9);
  page.flushHash();
  const d2 = page.byId.get('labDigest').textContent;
  assert.notEqual(d2, d1, 'new bump strength, new digest');
  page.input('mapRadius', 11);
  page.flushHash();
  const d3 = page.byId.get('labDigest').textContent;
  assert.notEqual(d3, d2);
});

test('page lab: uniform edits rebuild the brief too', () => {
  const page = bootPage('#t=4&it=3');
  const d1 = page.byId.get('labDigest').textContent;
  const num = page.nodes.find((n) => n.type === 'number' && n.attributes['aria-label'] === 'u_levels value');
  num.value = '9';
  num.fire('input');
  page.flushHash();
  const d2 = page.byId.get('labDigest').textContent;
  assert.notEqual(d2, d1, 'new level count, new digest');
});

test('page lab: the M shortcut still selects Maps, not the lab', () => {
  const page = bootPage('#t=4');
  page.document.fire('keydown', { key: 'm', target: page.byId.get('display') });
  assert.equal(page.byId.get('tabMaps').attributes['aria-selected'], 'true');
  assert.equal(page.byId.get('tabLab').attributes['aria-selected'], 'false');
});

test('page lab: arrow keys cycle through the lab as the fourth tab', () => {
  const page = bootPage('#t=4');
  const maps = page.byId.get('tabMaps');
  maps.fire('keydown', { key: 'ArrowRight' });
  assert.equal(page.byId.get('tabLab').attributes['aria-selected'], 'true', 'right from maps reaches the lab');
  assert.equal(page.byId.get('panelLab').hidden, false);
  page.byId.get('tabLab').fire('keydown', { key: 'ArrowRight' });
  assert.equal(page.byId.get('tabUniforms').attributes['aria-selected'], 'true', 'wraps back to uniforms');
  page.byId.get('tabUniforms').fire('keydown', { key: 'ArrowLeft' });
  assert.equal(page.byId.get('tabLab').attributes['aria-selected'], 'true', 'left wraps to the lab');
});

test('page lab: End and Home jump across the whole tab row', () => {
  const page = bootPage('#t=4');
  page.byId.get('tabUniforms').fire('keydown', { key: 'End' });
  assert.equal(page.byId.get('tabLab').attributes['aria-selected'], 'true');
  page.byId.get('tabLab').fire('keydown', { key: 'Home' });
  assert.equal(page.byId.get('tabUniforms').attributes['aria-selected'], 'true');
});

test('page lab: roving tabindex follows the active tab', () => {
  const page = bootPage('#t=4&it=3');
  assert.equal(page.byId.get('tabLab').tabIndex, 0);
  assert.equal(page.byId.get('tabUniforms').tabIndex, -1);
  page.byId.get('tabUniforms').fire('click');
  assert.equal(page.byId.get('tabUniforms').tabIndex, 0);
  assert.equal(page.byId.get('tabLab').tabIndex, -1);
});

test('page lab: the lab still renders when WebGL is unavailable', () => {
  const page = bootPage('#t=4&it=3', { gpu: false });
  assert.equal(page.byId.get('panelLab').hidden, false, 'lab works without a context');
  assert.equal(page.labCells().length, 16);
  assert.match(page.byId.get('labDigest').textContent, /^[0-9a-f]{64}$/);
  assert.match(page.byId.get('labSelfSummary').textContent, /self-tests passing/);
});

test('page lab: without the module it=3 cannot leave the page in a bad state', () => {
  const page = bootPage('#it=3&t=4', { lab: false });
  assert.equal(page.byId.get('panelUniforms').hidden, true);
  assert.equal(page.byId.get('panelMaps').hidden, false);
  page.byId.get('tabUniforms').fire('click');
  assert.equal(page.byId.get('panelUniforms').hidden, false);
});

test('page lab: a missing maps module disables dead lab controls', () => {
  const page = bootPage('#it=3&t=4', { maps: false });
  assert.equal(page.byId.get('labDigest').textContent, 'unavailable');
  assert.match(page.byId.get('labTableBody').textContent, /could not be read/i);
  for (const id of ['labApplyBtn', 'labJsonBtn', 'labCsvBtn', 'labMdBtn', 'labLinkBtn', 'labTamperBtn', 'labSelfBtn']) {
    assert.equal(page.byId.get(id).disabled, true, id + ' disabled');
  }
});

test('page lab: radio groups get one input per choice', () => {
  const page = bootPage('#t=4&it=3');
  const dithers = page.nodes.filter((n) => n.name === 'labdither');
  const patterns = page.nodes.filter((n) => n.name === 'labpattern');
  assert.equal(dithers.length, 4);
  assert.equal(patterns.length, 4);
  assert.ok(dithers.every((n) => n.type === 'radio'));
  assert.ok(patterns.every((n) => n.type === 'radio'));
});

test('page lab: cell PSNR text matches the module report', () => {
  const page = bootPage('#t=4&it=3');
  const report = DL.compare({ seed: 7 });
  for (const c of page.labCells()) {
    const m = /^(.*) with (.*), quantization PSNR/.exec(c.attributes['aria-label']);
    const pi = T.PATTERNS.findIndex((p) => p.name === m[1]);
    const di = DL.DITHERS.findIndex((d) => d.name === m[2]);
    const cell = report.cells.find((x) => x.pattern === pi && x.dither === di);
    assert.equal(c.textContent, cell.psnrDb.toFixed(1), m[1] + ' / ' + m[2]);
  }
});

test('page lab: export writes a real Blob through the download anchor', () => {
  const page = bootPage('#t=4&it=3');
  page.byId.get('labJsonBtn').fire('click');
  const links = page.nodes.filter((n) => n.tagName === 'A' && n.attributes.download);
  assert.equal(links.length, 1);
  assert.match(links[0].attributes.download, /^texelforge-calibration-riveted-plates-bayer-2x2-seed7\.json$/);
  assert.equal(links[0].attributes.href, 'blob:fake');
});

test('page lab: the self-test list carries one row per check with pass marks', () => {
  const page = bootPage('#t=4&it=3');
  const rows = page.byId.get('labSelfList').children;
  const results = DL.selfTests();
  assert.equal(rows.length, results.length);
  rows.forEach((row, i) => {
    assert.match(row.textContent, new RegExp(results[i].name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(row.textContent, /pass|fail/i);
  });
});

test('page lab: applying also keeps it=3 in the share hash', () => {
  const page = bootPage('#t=4&ld=1&lp=2&it=3');
  page.byId.get('labApplyBtn').fire('click');
  page.flushHash();
  const h = new URLSearchParams(page.location.hash.slice(1));
  assert.equal(h.get('it'), '3');
  assert.equal(h.get('ld'), '1');
  assert.equal(h.get('lp'), '2');
});

test('page lab: the digest on screen matches the module digest for the same state', () => {
  const page = bootPage('#t=4&it=3&ms=17&mb=8&mr=9');
  const want = DL.brief({ seed: 17, strength: 8, aoRadius: 9 }).digest;
  assert.equal(page.byId.get('labDigest').textContent, want);
});

test('scanline: negative rows follow GLSL fract and stay in range', () => {
  for (const p of [4, 6, 8]) {
    for (const y of [-13, -7, -1]) {
      const t = DL.scanlineThreshold(y, p);
      assert.ok(t >= 0 && t <= 1, `p=${p} y=${y} t=${t}`);
      const wrapped = DL.scanlineThreshold(y + Math.ceil(Math.abs(y) / p) * p, p);
      assert.ok(Math.abs(t - wrapped) < 1e-12, `p=${p} y=${y}`);
    }
  }
});

test('rampColor coerces a non-finite position to the ramp origin', () => {
  const stops = [[10, 20, 30], [200, 210, 220]];
  for (const q of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(T.rampColor(stops, q), stops[0]);
  }
});

test('lab Bayer matrix construction is bounded for hostile huge sizes', () => {
  assert.equal(DL.MAX_BAYER_N, 256);
  const m = DL.bayerMatrix(1e9);
  assert.equal(m.length, DL.MAX_BAYER_N);
  assert.equal(m[0].length, DL.MAX_BAYER_N);
});
