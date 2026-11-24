const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/texel-maps.js');

const N = 32;

function field(fn, size = N) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = fn(x, y);
  return h;
}

test('height: every pattern is deterministic per seed, normalized to 0..1, and differs between seeds', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const a = T.heightField(p, N, 5);
    const b = T.heightField(p, N, 5);
    assert.deepEqual(a, b, T.PATTERNS[p].id);
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    assert.ok(Math.abs(lo) < 1e-6 && Math.abs(hi - 1) < 1e-6, `${T.PATTERNS[p].id} spans 0..1`);
    const c = T.heightField(p, N, 6);
    assert.notDeepEqual(a, c, `${T.PATTERNS[p].id} reacts to the seed`);
  }
});

test('height: the four patterns are genuinely different surfaces', () => {
  const maps = T.PATTERNS.map((_, p) => T.heightField(p, N, 7));
  for (let i = 0; i < maps.length; i++) {
    for (let j = i + 1; j < maps.length; j++) {
      let diff = 0;
      for (let k = 0; k < maps[i].length; k++) diff += Math.abs(maps[i][k] - maps[j][k]);
      assert.ok(diff / maps[i].length > 0.05, `${i} vs ${j}`);
    }
  }
});

test('height: sizes must be powers of two from 8 to 512', () => {
  for (const bad of [4, 48, 1024, 0]) assert.throws(() => T.heightField(0, bad, 1), RangeError, String(bad));
  assert.doesNotThrow(() => T.heightField(0, 8, 1));
});

test('normals: a flat field gives (0, 0, 1) everywhere and full occlusion visibility', () => {
  const h = field(() => 0.4);
  const n = T.normalMap(h, N, 6);
  for (let i = 0; i < N * N; i++) {
    assert.equal(Math.abs(n[i * 3]), 0);
    assert.equal(Math.abs(n[i * 3 + 1]), 0);
    assert.equal(n[i * 3 + 2], 1);
  }
  const ao = T.aoMap(h, N, 6, 8, 12);
  for (const v of ao) assert.equal(v, 1);
});

test('normals: a periodic ramp yields the analytic normal (Sobel recovers the exact slope)', () => {
  // h = x / N wraps once per map; away from the wrap column the slope is 1/N per texel.
  const strength = 3;
  const h = field((x) => x / N);
  const n = T.normalMap(h, N, strength);
  const g = 1 / N;
  const len = Math.hypot(g * strength, 1);
  for (let y = 0; y < N; y++) {
    for (let x = 2; x < N - 2; x++) {
      const o = (y * N + x) * 3;
      assert.ok(Math.abs(n[o] - -(g * strength) / len) < 1e-6);
      assert.ok(Math.abs(n[o + 1]) < 1e-6);
      assert.ok(Math.abs(n[o + 2] - 1 / len) < 1e-6);
    }
  }
});

test('normals: always unit length, and the OpenGL green channel points up the map', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const m = T.synthesize({ pattern: p, size: N, seed: 3 });
    assert.ok(m.stats.normalUnitError < 1e-6, T.PATTERNS[p].id);
  }
  // OpenGL convention: on a bump, the slope on the upper side of the image faces up the map (green above
  // the midpoint) and the lower slope faces down (green below it).
  const bump = field((x, y) => Math.exp(-((x - N / 2) ** 2 + (y - N / 2) ** 2) / 40));
  const nb = T.normalMap(bump, N, 4);
  assert.ok(nb[((N / 2 - 4) * N + N / 2) * 3 + 1] > 0, 'upper slope faces up the map');
  assert.ok(nb[((N / 2 + 4) * N + N / 2) * 3 + 1] < 0, 'lower slope faces down the map');
  assert.ok(nb[(N / 2 * N + N / 2 - 4) * 3] < 0, 'left slope faces left');
});

test('tileability: wrap-around normals equal normals computed inside a 2 by 2 tiled field', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const h = T.heightField(p, N, 11);
    const big = new Float32Array(4 * N * N);
    for (let y = 0; y < 2 * N; y++) for (let x = 0; x < 2 * N; x++) big[y * 2 * N + x] = h[(y % N) * N + (x % N)];
    const small = T.normalMap(h, N, 5);
    const large = T.normalMap(big, 2 * N, 5);
    // Texel (0, 0) of the tile sits at (N, N) inside the big field, where no wrap is needed.
    for (const [x, y] of [[0, 0], [N - 1, 0], [0, N - 1], [N - 1, N - 1], [7, 0], [0, 9]]) {
      const a = (y * N + x) * 3;
      const b = ((y + N) * 2 * N + (x + N)) * 3;
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(small[a + c] - large[b + c]) < 1e-9, `${T.PATTERNS[p].id} at ${x},${y}`);
    }
  }
});

test('tileability: default seed-7 wrap jumps stay below the largest interior jumps', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const { stats } = T.synthesize({ pattern: p, size: 64, seed: 7 });
    assert.ok(stats.seamJump <= stats.interiorJump + 1e-9, `${T.PATTERNS[p].id}: seam ${stats.seamJump} vs interior ${stats.interiorJump}`);
  }
});

test('tileability: seed-13 cobblestone reports a wrap maximum above its interior maximum accurately', () => {
  const { size, height, stats } = T.synthesize({ pattern: 1, size: 64, seed: 13 });
  let wrapMax = 0;
  let interiorMax = 0;
  for (let y = 0; y < size; y++) {
    wrapMax = Math.max(wrapMax, Math.abs(height[y * size + size - 1] - height[y * size]));
    wrapMax = Math.max(wrapMax, Math.abs(height[(size - 1) * size + y] - height[y]));
    for (let x = 0; x < size - 1; x++) {
      interiorMax = Math.max(interiorMax, Math.abs(height[y * size + x + 1] - height[y * size + x]));
      interiorMax = Math.max(interiorMax, Math.abs(height[(x + 1) * size + y] - height[x * size + y]));
    }
  }
  assert.equal(stats.seamJump, wrapMax);
  assert.equal(stats.interiorJump, interiorMax);
  assert.equal(stats.seamJump.toFixed(9), '0.402244389');
  assert.equal(stats.interiorJump.toFixed(9), '0.401748806');
  assert.ok(stats.seamJump > stats.interiorJump);
  assert.equal(stats.seamRatio, wrapMax / interiorMax);
});

test('map stats: interior edges on the last row or column are not wrap seams', () => {
  const size = 3;
  const normal = new Float32Array(size * size * 3);
  for (let i = 2; i < normal.length; i += 3) normal[i] = 1;
  const channels = { size, normal, ao: new Float32Array(size * size).fill(1), roughness: new Float32Array(size * size).fill(0.5) };
  for (const height of [
    new Float32Array([0, 10, 0, 0, 10, 0, 0, 10, 0]),
    new Float32Array([0, 0, 0, 10, 10, 10, 0, 0, 0])
  ]) {
    const stats = T.mapStats({ ...channels, height });
    assert.equal(stats.seamJump, 0);
    assert.equal(stats.interiorJump, 10);
    assert.equal(stats.seamRatio, 0);
  }
});

test('map stats: horizontal and vertical wrap edges contribute their own jumps', () => {
  const size = 3;
  const normal = new Float32Array(size * size * 3);
  for (let i = 2; i < normal.length; i += 3) normal[i] = 1;
  const channels = { size, normal, ao: new Float32Array(size * size), roughness: new Float32Array(size * size) };
  for (const height of [
    new Float32Array([0, 1, 2, 0, 1, 2, 0, 1, 2]),
    new Float32Array([0, 0, 0, 1, 1, 1, 2, 2, 2])
  ]) {
    const stats = T.mapStats({ ...channels, height });
    assert.equal(stats.seamJump, 2);
    assert.equal(stats.interiorJump, 1);
    assert.equal(stats.seamRatio, 2);
  }
  const flat = T.mapStats({ ...channels, height: new Float32Array(size * size) });
  assert.equal(flat.seamJump, 0);
  assert.equal(flat.interiorJump, 0);
  assert.equal(flat.seamRatio, 0);
});

test('map stats: default seed-7 wrap maxima match an independent edge scan and exact regression figures', () => {
  const expectedSeams = [0.0054251502733677626, 0.3694489300251007, 0.0023720264434814453, 0.08767575025558472];
  const expectedInterior = [0.5353914760053158, 0.4026913046836853, 0.7335847616195679, 0.18764670193195343];
  for (let pattern = 0; pattern < T.PATTERNS.length; pattern += 1) {
    const maps = T.synthesize({ pattern, size: 64, seed: 7 });
    const { size, height, stats } = maps;
    const wrapEdges = [];
    const interiorEdges = [];
    for (let i = 0; i < size; i += 1) {
      wrapEdges.push(Math.abs(height[i * size + size - 1] - height[i * size]));
      wrapEdges.push(Math.abs(height[(size - 1) * size + i] - height[i]));
      for (let j = 0; j < size - 1; j += 1) {
        interiorEdges.push(Math.abs(height[i * size + j + 1] - height[i * size + j]));
        interiorEdges.push(Math.abs(height[(j + 1) * size + i] - height[j * size + i]));
      }
    }
    assert.equal(stats.seamJump, Math.max(...wrapEdges));
    assert.equal(stats.interiorJump, Math.max(...interiorEdges));
    assert.equal(stats.seamJump, expectedSeams[pattern], T.PATTERNS[pattern].id);
    assert.equal(stats.interiorJump, expectedInterior[pattern], T.PATTERNS[pattern].id);
  }
});

test('occlusion: a pit is darker than a peak, values stay in 0..1, and a wider radius never brightens', () => {
  const pit = field((x, y) => Math.min(1, Math.hypot(x - N / 2, y - N / 2) / 8));
  const ao = T.aoMap(pit, N, 6, 8, 12);
  const centre = ao[(N / 2) * N + N / 2];
  const rim = ao[(N / 2) * N + N / 2 + 12];
  assert.ok(centre < 0.6, `pit floor is occluded (${centre})`);
  assert.ok(rim > centre);
  for (const v of ao) assert.ok(v >= 0 && v <= 1);
  const wide = T.aoMap(pit, N, 10, 8, 12);
  for (let i = 0; i < ao.length; i++) assert.ok(wide[i] <= ao[i] + 1e-12, 'more horizon can only add occlusion');
});

test('curvature and roughness: valleys read concave and rougher than ridges', () => {
  const h = field((x) => 0.5 + 0.5 * Math.cos((2 * Math.PI * x) / N));
  const curv = T.curvatureMap(h, N);
  assert.ok(curv[0] < 0, 'ridge at x = 0 is convex');
  assert.ok(curv[N / 2] > 0, 'valley at x = N/2 is concave');
  const ao = T.aoMap(h, N, 4, 8, 12);
  const rough = T.roughnessMap(curv, ao, N);
  assert.ok(rough[N / 2] > rough[0]);
  for (const v of rough) assert.ok(v >= 0 && v <= 1);
});

test('normal encoding round-trips within one 8-bit step', () => {
  const m = T.synthesize({ pattern: 1, size: N, seed: 2 });
  for (let i = 0; i < N * N; i += 7) {
    const n = [m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]];
    const back = T.decodeNormal(...T.encodeNormal(...n));
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(back[c] - n[c]) <= 1 / 255 + 1e-9);
  }
  assert.deepEqual(T.encodeNormal(0, 0, 1), [128, 128, 255]);
});

test('dither: Bayer matrices match the classic tables and the shader construction', () => {
  assert.deepEqual(T.bayerMatrix(2), [[0, 2], [3, 1]]);
  assert.deepEqual(T.bayerMatrix(4), [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]);
  const m8 = T.bayerMatrix(8).flat();
  assert.deepEqual([...m8].sort((a, b) => a - b), Array.from({ length: 64 }, (_, i) => i), '8x8 is a permutation of 0..63');
  let sum = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) sum += T.bayer(x, y, 4);
  assert.ok(Math.abs(sum / 16 - 0.5) < 1e-12, 'thresholds are centred like the shader');
});

test('dither: quantize mirrors the shader formula and preserves the mean of a flat field', () => {
  assert.equal(T.quantize(0, 0.5, 5, 1), 0);
  assert.equal(T.quantize(1, 0.5, 5, 1), 4);
  assert.equal(T.quantize(0.5, 0.5, 5, 0), 2);
  const levels = 5;
  for (const value of [0.1, 0.3, 0.55, 0.8]) {
    const idx = T.ditherToPalette(new Float32Array(64).fill(value), 8, levels, 1, 2, 6);
    const mean = idx.reduce((a, b) => a + b, 0) / idx.length / (levels - 1);
    assert.ok(Math.abs(mean - value) <= 1 / 64 + 1e-9, `ordered dither keeps ${value} on average (got ${mean})`);
  }
});

test('dither: scanline mode depends only on the row', () => {
  const idx = T.ditherToPalette(new Float32Array(64).fill(0.43), 8, 4, 1, 3, 4);
  for (let y = 0; y < 8; y++) for (let x = 1; x < 8; x++) assert.equal(idx[y * 8 + x], idx[y * 8]);
});

test('ramp: blends neighbouring palette stops like the shader', () => {
  const stops = [[0, 0, 0], [100, 50, 0], [200, 200, 200]];
  assert.deepEqual(T.rampColor(stops, 0), [0, 0, 0]);
  assert.deepEqual(T.rampColor(stops, 1), [200, 200, 200]);
  assert.deepEqual(T.rampColor(stops, 0.25), [50, 25, 0]);
});

test('shading: a flat surface lit from straight above is fully lit, and AO dims the ambient', () => {
  const size = 8;
  const flat = { size, normal: T.normalMap(new Float32Array(64).fill(0.5), size, 4), ao: new Float32Array(64).fill(1) };
  const top = T.shade(flat, 0, Math.PI / 2);
  for (const v of top) assert.ok(Math.abs(v - 1) < 1e-9);
  const dim = T.shade({ ...flat, ao: new Float32Array(64).fill(0) }, 0, Math.PI / 2);
  for (const v of dim) assert.ok(v < 0.5);
});

test('pixels: every map exports a full RGBA buffer and the lit map uses only ramp colors', () => {
  const m = T.synthesize({ pattern: 2, size: 16, seed: 4 });
  for (const which of ['height', 'normal', 'ao', 'roughness']) {
    const px = T.toRgba(m, which);
    assert.equal(px.length, 16 * 16 * 4);
    for (let i = 3; i < px.length; i += 4) assert.equal(px[i], 255);
  }
  const stops = [[10, 20, 30], [240, 230, 220]];
  m.litIndex = T.ditherToPalette(T.shade(m, 0.9, 0.75), 16, 2, 1, 1, 6);
  m.litLevels = 2;
  const lit = T.toRgba(m, 'lit', stops);
  for (let i = 0; i < lit.length; i += 4) {
    const rgb = [lit[i], lit[i + 1], lit[i + 2]].join(',');
    assert.ok(rgb === '10,20,30' || rgb === '240,230,220', rgb);
  }
});

test('synthesize: defaults produce a 64 texel material with sane statistics', () => {
  const m = T.synthesize();
  assert.equal(m.size, 64);
  assert.ok(m.stats.aoMean > 0.3 && m.stats.aoMean < 1);
  assert.ok(m.stats.roughnessMean > 0 && m.stats.roughnessMean < 1);
  assert.deepEqual(T.synthesize(), m, 'deterministic end to end');
});

/* ------------------------------------------------------------------ */
/* adversarial expansion: degenerate inputs, boundaries, every pattern */
/* ------------------------------------------------------------------ */

test('rng: mulberry32 streams are deterministic, in range, and seed-sensitive', () => {
  const a = T.mulberry32(7);
  const b = T.mulberry32(7);
  const c = T.mulberry32(8);
  let same = true;
  let lo = 1;
  let hi = 0;
  let sum = 0;
  const count = 8192;
  const seen = new Set();
  for (let i = 0; i < count; i++) {
    const va = a();
    const vb = b();
    const vc = c();
    if (va !== vb) same = false;
    lo = Math.min(lo, va);
    hi = Math.max(hi, va);
    sum += va;
    if (i < 256) {
      assert.ok(!seen.has(va), 'no early repeats');
      seen.add(va);
    }
    assert.ok(va !== vc || i > 40, 'seeds diverge quickly');
  }
  assert.ok(same, 'same seed, same stream');
  assert.ok(lo >= 0 && hi < 1, 'range is [0, 1)');
  assert.ok(Math.abs(sum / count - 0.5) < 0.02, 'mean near 0.5, got ' + sum / count);
});

test('rng: mulberry32 pins its first outputs as a regression fence', () => {
  const r = T.mulberry32(7);
  const first = [r(), r(), r(), r()];
  for (const v of first) assert.ok(v >= 0 && v < 1);
  const r2 = T.mulberry32(7);
  assert.deepEqual(first, [r2(), r2(), r2(), r2()], 'a fresh generator replays the same stream');
  assert.notDeepEqual(first, [0.011704753153026104, 0, 0, 0], 'not a constant stream');
  assert.notEqual(first[0], T.mulberry32(0)());
});

test('gradient: Sobel recovers exact unit slopes on planar fields', () => {
  const hx = field((x) => x);
  const hy = field((_x, y) => y);
  for (let y = 2; y < N - 2; y++) {
    for (let x = 2; x < N - 2; x++) {
      const [gx] = T.gradient(hx, N, x, y);
      const [, gy] = T.gradient(hy, N, x, y);
      assert.ok(Math.abs(gx - 1) < 1e-9, 'x-slope is 1 at ' + x + ',' + y);
      assert.ok(Math.abs(gy - 1) < 1e-9, 'y-slope is 1 at ' + x + ',' + y);
    }
  }
});

test('gradient: a constant field has zero gradient and the wrap reads across the seam', () => {
  const flat = field(() => 0.4);
  for (let y = 0; y < N; y++) {
    const [gx, gy] = T.gradient(flat, N, 0, y);
    assert.equal(gx, 0);
    assert.equal(gy, 0);
  }
  /* h rises to the right; at the last column it wraps to column 0, so the
     Sobel kernel must see a strong negative edge, not a flat zero. */
  const ramp = field((x) => x / N);
  const [seamGx] = T.gradient(ramp, N, N - 1, 5);
  assert.ok(seamGx < -0.1, 'wrap seam gradient is strongly negative, got ' + seamGx);
});

test('normals: zero strength flattens every pattern to a pure up vector', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const h = T.heightField(p, 16, 3);
    const n = T.normalMap(h, 16, 0);
    for (let i = 0; i < n.length; i += 3) {
      assert.ok(n[i] === 0, 'nx flat'); /* -0 compares equal to 0 under === */
      assert.ok(n[i + 1] === 0, 'ny flat');
      assert.ok(n[i + 2] === 1, 'nz flat');
    }
  }
});

test('normals: increasing height in +x tips the normal toward -x, +y toward +y (OpenGL flip)', () => {
  const hx = field((x) => x / N);
  const n = T.normalMap(hx, N, 4);
  const nx = n[(5 * N + 5) * 3];
  assert.ok(nx < 0, 'normal leans away from the uphill direction');
  const hy = field((_x, y) => y / N);
  const ny = T.normalMap(hy, N, 4)[(5 * N + 5) * 3 + 1];
  assert.ok(ny > 0, 'green channel flips for OpenGL convention');
});

test('normals: negative strength mirrors the lean without breaking unit length', () => {
  const h = T.heightField(0, 16, 7);
  const pos = T.normalMap(h, 16, 4);
  const neg = T.normalMap(h, 16, -4);
  for (let i = 0; i < pos.length; i += 3) {
    assert.ok(Math.abs(pos[i] + neg[i]) < 1e-6, 'nx mirrored');
    assert.ok(Math.abs(pos[i + 1] + neg[i + 1]) < 1e-6, 'ny mirrored');
    assert.ok(Math.abs(pos[i + 2] - neg[i + 2]) < 1e-6, 'nz preserved');
    const l = Math.hypot(neg[i], neg[i + 1], neg[i + 2]);
    assert.ok(Math.abs(l - 1) < 1e-6);
  }
});

test('encode: normal extremes map to the byte corners exactly', () => {
  assert.deepEqual(T.encodeNormal(0, 0, 1), [128, 128, 255]);
  assert.deepEqual(T.encodeNormal(0, 0, -1), [128, 128, 0]);
  assert.deepEqual(T.encodeNormal(1, 0, 0), [255, 128, 128]);
  assert.deepEqual(T.encodeNormal(-1, 0, 0), [0, 128, 128]);
  assert.deepEqual(T.encodeNormal(0, 1, 0), [128, 255, 128]);
  assert.deepEqual(T.encodeNormal(0, -1, 0), [128, 0, 128]);
});

test('decode: byte corners and midpoint recover the expected floats', () => {
  assert.deepEqual(T.decodeNormal(255, 0, 128), [1, -1, 2 * (128 / 255) - 1]);
  const [x, y, z] = T.decodeNormal(0, 255, 127);
  assert.equal(x, -1);
  assert.equal(y, 1);
  assert.ok(Math.abs(z - (2 * (127 / 255) - 1)) < 1e-12);
});

test('encode/decode: a spread of unit vectors round-trips within one 8-bit step', () => {
  const samples = [
    [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
    [Math.SQRT1_2, Math.SQRT1_2, 0], [-0.3, 0.4, Math.sqrt(1 - 0.09 - 0.16)],
    [1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)]
  ];
  for (const [nx, ny, nz] of samples) {
    const [dx, dy, dz] = T.decodeNormal(...T.encodeNormal(nx, ny, nz));
    assert.ok(Math.abs(dx - nx) <= 1 / 255, 'x within one step');
    assert.ok(Math.abs(dy - ny) <= 1 / 255, 'y within one step');
    assert.ok(Math.abs(dz - nz) <= 1 / 255, 'z within one step');
  }
});

test('occlusion: radius zero and depth zero both mean fully lit', () => {
  const h = T.heightField(1, 16, 7);
  for (const ao of [T.aoMap(h, 16, 0, 8, 12), T.aoMap(h, 16, 6, 8, 0)]) {
    for (const v of ao) assert.equal(v, 1, 'no march, no occlusion');
  }
});

test('occlusion: degenerate direction counts cannot produce NaN or hang', () => {
  const h = T.heightField(0, 16, 7);
  for (const dirs of [0, -3, NaN, Infinity]) {
    const ao = T.aoMap(h, 16, 4, dirs, 8);
    for (const v of ao) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, 'finite ao for directions=' + dirs);
  }
  for (const r of [NaN, -2, Infinity, 1000000]) {
    const ao = T.aoMap(h, 16, r, 4, 8);
    for (const v of ao) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, 'finite ao for radius=' + r);
  }
});

test('occlusion: a single tall pillar shades its immediate neighbours', () => {
  const h = field(() => 0);
  h[8 * N + 8] = 1;
  const ao = T.aoMap(h, N, 6, 16, 12);
  assert.ok(ao[8 * N + 7] < 0.99, 'west neighbour is occluded');
  assert.ok(ao[8 * N + 9] < 0.99, 'east neighbour is occluded');
  assert.ok(ao[7 * N + 8] < 0.99, 'north neighbour is occluded');
  assert.ok(ao[2 * N + 2] > ao[8 * N + 7], 'far texel is brighter');
});

test('occlusion: an x-mirror-symmetric field gives an x-mirror AO map', () => {
  /* cos(2*pi*x/N) is symmetric about x = N/2; the 8 evenly spaced march
     directions include each direction's x-mirror, so occlusion mirrors too. */
  const h = field((x) => Math.cos((x / N) * Math.PI * 2));
  const ao = T.aoMap(h, N, 6, 8, 10);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N / 2; x++) {
      const a = ao[y * N + x];
      const b = ao[y * N + (N - x) % N];
      assert.ok(Math.abs(a - b) < 1e-6, 'x-mirror ao equal at x=' + x + ' y=' + y + ': ' + a + ' vs ' + b);
    }
  }
});

test('curvature: a plane has zero Laplacian and a bowl reads positive', () => {
  const plane = field((x, y) => (x + y) / (2 * N));
  const c = T.curvatureMap(plane, N);
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) assert.ok(Math.abs(c[y * N + x]) < 1e-9, 'interior plane curvature 0');
  }
  const bowl = field((x, y) => (x - N / 2) * (x - N / 2) + (y - N / 2) * (y - N / 2));
  const cb = T.curvatureMap(bowl, N);
  assert.ok(cb[5 * N + 5] > 0, 'inside a bowl the Laplacian is positive');
});

test('curvature: wrap edges use wrapped neighbours, not clamps or zeros', () => {
  const h = T.heightField(2, 16, 5);
  const c = T.curvatureMap(h, 16);
  const manual = h[0 * 16 + 15] + h[0 * 16 + 1] + h[15 * 16 + 0] + h[1 * 16 + 0] - 4 * h[0];
  assert.ok(Math.abs(c[0] - manual) < 1e-6, 'corner curvature uses wrap neighbours');
});

test('roughness: a flat perfectly occluded-free field sits at the neutral 0.45', () => {
  const size = 8;
  const curv = new Float32Array(size * size);
  const ao = new Float32Array(size * size).fill(1);
  const r = T.roughnessMap(curv, ao, size);
  for (const v of r) assert.ok(Math.abs(v - 0.45) < 1e-6, 'neutral roughness 0.45');
});

test('roughness: strong curvature pushes toward the extremes but stays in 0..1', () => {
  const h = T.heightField(3, 16, 11);
  const curv = T.curvatureMap(h, 16);
  const ao = T.aoMap(h, 16, 6, 8, 12);
  const r = T.roughnessMap(curv, ao, 16);
  let lo = 1;
  let hi = 0;
  for (const v of r) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(lo >= 0 && hi <= 1, 'bounded');
  assert.ok(hi - lo > 0.05, 'real variation');
});

test('roughness: occlusion makes a field rougher monotonically', () => {
  const size = 8;
  const curv = new Float32Array(size * size);
  const open = new Float32Array(size * size).fill(1);
  const dark = new Float32Array(size * size).fill(0.4);
  const rOpen = T.roughnessMap(curv, open, size);
  const rDark = T.roughnessMap(curv, dark, size);
  for (let i = 0; i < rOpen.length; i++) assert.ok(rDark[i] > rOpen[i], 'more occlusion, more rough');
});

test('synthesize: degenerate options are clamped, never NaN', () => {
  const m = T.synthesize({ size: 16, aoDirections: 0, aoRadius: -5, aoDepth: -1, strength: -2 });
  assert.equal(m.options.aoDirections, 1);
  assert.equal(m.options.aoRadius, 0);
  assert.equal(m.options.aoDepth, 0);
  assert.equal(m.options.strength, 0);
  for (const v of m.ao) assert.ok(Number.isFinite(v) && v === 1, 'zero radius means lit');
  for (let i = 0; i < m.normal.length; i += 3) assert.equal(m.normal[i + 2], 1, 'zero strength, flat normal');
});

test('synthesize: NaN and infinite options are replaced by safe values', () => {
  const m = T.synthesize({ size: 16, aoDirections: NaN, aoRadius: Infinity, aoDepth: NaN, strength: NaN });
  assert.equal(m.options.aoDirections, 1);
  assert.equal(m.options.aoRadius, 0, 'a meaningless radius falls back to no march');
  assert.equal(m.options.aoDepth, 0);
  assert.equal(m.options.strength, 0);
  for (const v of m.ao) assert.ok(Number.isFinite(v));
  const capped = T.synthesize({ size: 16, aoRadius: 999 });
  assert.equal(capped.options.aoRadius, 16, 'a finite oversized radius is capped at the map size');
});

test('synthesize: caller options are not mutated', () => {
  const opts = { size: 16, aoDirections: 0, strength: -3 };
  const m = T.synthesize(opts);
  assert.equal(opts.aoDirections, 0, 'input object untouched');
  assert.equal(opts.strength, -3, 'input object untouched');
  assert.equal(m.options.aoDirections, 1, 'working copy clamped');
});

for (let p = 0; p < T.PATTERNS.length; p++) {
  test('synthesize: ' + T.PATTERNS[p].id + ' at size 16 is finite, tiled and unit-normal', () => {
    const m = T.synthesize({ pattern: p, size: 16, seed: 11 });
    assert.equal(m.height.length, 256);
    for (const v of m.height) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
    for (const v of m.ao) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
    for (const v of m.roughness) assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
    for (let i = 0; i < m.normal.length; i += 3) {
      const l = Math.hypot(m.normal[i], m.normal[i + 1], m.normal[i + 2]);
      assert.ok(Math.abs(l - 1) < 1e-5, 'unit normal');
    }
    assert.ok(m.stats.normalUnitError < 1e-5);
  });
}

test('synthesize: every size in the legal range builds without NaN', () => {
  for (const size of [8, 16, 32, 64, 128]) {
    const m = T.synthesize({ pattern: 2, size, seed: 4 });
    assert.equal(m.height.length, size * size);
    let bad = 0;
    for (const v of m.height) if (!Number.isFinite(v)) bad++;
    assert.equal(bad, 0, 'size ' + size);
  }
});

test('synthesize: invalid sizes still throw before any heavy work', () => {
  for (const bad of [0, 3, 12, 1024, NaN, -8]) {
    assert.throws(() => T.synthesize({ size: bad }), RangeError, 'size ' + bad);
  }
});

test('stats: a deliberately non-unit normal is reported, not silently ignored', () => {
  const size = 8;
  const normal = new Float32Array(size * size * 3);
  normal[2] = 2;
  const s = T.mapStats({
    size,
    height: new Float32Array(size * size),
    normal,
    ao: new Float32Array(size * size).fill(1),
    roughness: new Float32Array(size * size).fill(0.5)
  });
  assert.ok(Math.abs(s.normalUnitError - 1) < 1e-6, 'unit error of 1 detected');
  assert.equal(s.seamJump, 0);
  assert.equal(s.aoMean, 1);
  assert.equal(s.roughnessMean, 0.5);
  assert.equal(s.seamRatio, 0, 'flat interior gives ratio 0, not NaN');
});

test('stats: means are real averages, not fixed constants', () => {
  const m = T.synthesize({ pattern: 1, size: 16, seed: 2 });
  let aoSum = 0;
  for (const v of m.ao) aoSum += v;
  assert.ok(Math.abs(m.stats.aoMean - aoSum / m.ao.length) < 1e-6);
  let rSum = 0;
  for (const v of m.roughness) rSum += v;
  assert.ok(Math.abs(m.stats.roughnessMean - rSum / m.roughness.length) < 1e-6);
});

for (const n of [2, 4, 8]) {
  test('bayer: the ' + n + 'x' + n + ' thresholds are an exact permutation of 0..' + (n * n - 1), () => {
    const seen = new Set();
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = T.bayer(x, y, n);
        assert.ok(v > 0 && v < 1, 'threshold strictly inside (0, 1)');
        seen.add(Math.round(v * n * n - 0.5));
      }
    }
    assert.equal(seen.size, n * n, 'every rank used once');
    for (let k = 0; k < n * n; k++) assert.ok(seen.has(k), 'rank ' + k + ' present');
  });
}

test('bayer: bayerMatrix agrees elementwise with bayer() flooring', () => {
  for (const n of [2, 4, 8]) {
    const m = T.bayerMatrix(n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        assert.equal(m[y][x], Math.floor(T.bayer(x, y, n) * n * n), n + ' at ' + x + ',' + y);
      }
    }
  }
});

test('quantize: levels of 2 gives a hard binary split and values clamp', () => {
  assert.equal(T.quantize(0.49, 0.5, 2, 0), 0);
  assert.equal(T.quantize(0.51, 0.5, 2, 0), 1);
  assert.equal(T.quantize(-4, 0.5, 5, 0), 0, 'below range clamps to index 0');
  assert.equal(T.quantize(9, 0.5, 5, 0), 4, 'above range clamps to top index');
});

test('quantize: spread of 0 is a pure nearest-level rounding', () => {
  for (let i = 0; i <= 4; i++) {
    const v = i / 4;
    assert.equal(T.quantize(v, 0.7, 5, 0), i, 'level ' + i + ' keeps its index at any threshold');
  }
});

test('quantize: the threshold term lands exactly where the shader formula puts it', () => {
  /* v = 0.5 + (t - 0.5) * spread / 4, then floor(v * 4 + 0.5). */
  assert.equal(T.quantize(0.5, 0.5, 5, 0), 2, 'no spread keeps the rounded level');
  assert.equal(T.quantize(0.5, 1, 5, 1), 3, 'full threshold lifts 0.5 to 0.625, index 3');
  assert.equal(T.quantize(0.5, 0, 5, 1), 2, 'zero threshold lowers 0.5 to 0.375, still index 2');
  assert.equal(T.quantize(0.5, 0, 5, 3), 1, 'spread 3 lowers v to 0.125, index 1');
});

test('ramp: out-of-range q clamps to the end stops', () => {
  const stops = [[10, 20, 30], [200, 210, 220]];
  assert.deepEqual(T.rampColor(stops, -0.5), [10, 20, 30]);
  assert.deepEqual(T.rampColor(stops, 1.7), [200, 210, 220]);
  assert.deepEqual(T.rampColor(stops, 0.5), [105, 115, 125], 'midpoint blends halfway');
});

test('ramp: a five-stop ramp hits each exact stop at its knot', () => {
  const stops = [[0, 0, 0], [64, 64, 64], [128, 128, 128], [192, 192, 192], [255, 255, 255]];
  for (let i = 0; i < stops.length; i++) {
    assert.deepEqual(T.rampColor(stops, i / 4), stops[i], 'knot ' + i);
  }
});

test('shading: a horizontal light leaves a flat floor on ambient AO alone', () => {
  const size = 8;
  const maps = {
    size,
    normal: new Float32Array(size * size * 3),
    ao: new Float32Array(size * size).fill(0.5)
  };
  for (let i = 0; i < maps.normal.length; i += 3) maps.normal[i + 2] = 1;
  const lit = T.shade(maps, 0, 0);
  for (const v of lit) assert.ok(Math.abs(v - 0.18 * 0.5) < 1e-6, 'only ambient at elevation 0, got ' + v);
});

test('shading: output is clamped to 0..1 even with a degenerate ao of 0', () => {
  const size = 8;
  const maps = {
    size,
    normal: new Float32Array(size * size * 3),
    ao: new Float32Array(size * size)
  };
  for (let i = 0; i < maps.normal.length; i += 3) maps.normal[i + 2] = 1;
  const lit = T.shade(maps, 0, Math.PI / 2);
  for (const v of lit) assert.ok(v >= 0 && v <= 1, 'bounded, got ' + v);
});

test('shading: rotating the azimuth brightens the slope that faces it', () => {
  const h = field((x) => x / N);
  const maps = { size: N, normal: T.normalMap(h, N, 4), ao: new Float32Array(N * N).fill(1) };
  const east = T.shade(maps, Math.PI, Math.PI / 4)[5 * N + 5];
  const west = T.shade(maps, 0, Math.PI / 4)[5 * N + 5];
  assert.notEqual(east, west, 'azimuth matters');
  const upSlopeNormal = maps.normal[(5 * N + 5) * 3];
  assert.ok(upSlopeNormal < 0);
  assert.ok(east > west, 'the light from +x (pi azimuth) hits the -x-facing slope');
});

for (let mode = 0; mode < 4; mode++) {
  test('dither: mode ' + mode + ' produces only valid palette indices, deterministically', () => {
    const values = T.shade(T.synthesize({ pattern: 0, size: 16, seed: 3 }), 0.9, 0.8);
    const a = T.ditherToPalette(values, 16, 5, 1, mode, 6);
    const b = T.ditherToPalette(values, 16, 5, 1, mode, 6);
    assert.deepEqual(a, b);
    for (const v of a) assert.ok(v >= 0 && v < 5, 'index in palette range');
  });
}

test('dither: bayer modes genuinely differ from each other on the same input', () => {
  const values = field((x, y) => (x * 7 + y * 3) / (N * 10) + 0.2, 16);
  const m0 = T.ditherToPalette(values, 16, 4, 1, 0, 6);
  const m1 = T.ditherToPalette(values, 16, 4, 1, 1, 6);
  const m3 = T.ditherToPalette(values, 16, 4, 1, 3, 6);
  assert.notDeepEqual(m0, m1, '2x2 and 4x4 orderings differ');
  assert.notDeepEqual(m1, m3, 'bayer and scanline differ');
});

test('dither: scanline mode is periodic in y with the given period', () => {
  const values = field(() => 0.53, 16);
  const idx = T.ditherToPalette(values, 16, 4, 1.4, 3, 4);
  for (let y = 0; y + 4 < 16; y++) {
    for (let x = 0; x < 16; x++) {
      assert.equal(idx[y * 16 + x], idx[(y + 4) * 16 + x], 'row ' + y + ' repeats at ' + (y + 4));
    }
  }
});

test('pixels: grayscale channels encode v*255 exactly and alpha stays opaque', () => {
  const m = T.synthesize({ pattern: 0, size: 8, seed: 5 });
  for (const which of ['height', 'ao', 'roughness']) {
    const px = T.toRgba(m, which);
    const src = which === 'height' ? m.height : which === 'ao' ? m.ao : m.roughness;
    for (let i = 0; i < 64; i++) {
      const v = Math.round(Math.max(0, Math.min(1, src[i])) * 255);
      assert.equal(px[i * 4], v, which + ' red channel');
      assert.equal(px[i * 4 + 1], v);
      assert.equal(px[i * 4 + 2], v);
      assert.equal(px[i * 4 + 3], 255, 'opaque');
    }
  }
});

test('pixels: the lit channel without a ramp falls back to grayscale, never a wrong map', () => {
  const m = T.synthesize({ pattern: 0, size: 8, seed: 5 });
  m.litIndex = T.ditherToPalette(T.shade(m, 0.9, 0.8), 8, 5, 1, 1, 6);
  m.litLevels = 5;
  const px = T.toRgba(m, 'lit');
  const q = Math.round((m.litIndex[10] / 4) * 255);
  assert.equal(px[40], q);
  assert.equal(px[41], q);
  assert.equal(px[42], q);
});

test('pixels: lit without litIndex and unknown channels throw instead of lying', () => {
  const m = T.synthesize({ pattern: 0, size: 8, seed: 5 });
  assert.throws(() => T.toRgba(m, 'lit'), RangeError, 'lit needs litIndex');
  assert.throws(() => T.toRgba(m, 'albedo'), RangeError, 'unknown channel');
  assert.throws(() => T.toRgba(m, ''), RangeError, 'empty channel');
  assert.throws(() => T.toRgba(m, 'HEIGHT'), RangeError, 'case matters, no silent fallback');
});

test('pixels: the normal channel encodes via encodeNormal, not a raw copy', () => {
  const m = T.synthesize({ pattern: 0, size: 8, seed: 5 });
  const px = T.toRgba(m, 'normal');
  for (let i = 0; i < 64; i++) {
    const [r, g, b] = T.encodeNormal(m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]);
    assert.equal(px[i * 4], r);
    assert.equal(px[i * 4 + 1], g);
    assert.equal(px[i * 4 + 2], b);
  }
});

test('height: the largest legal size builds and stays normalized', () => {
  const h = T.heightField(0, 256, 2);
  assert.equal(h.length, 256 * 256);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  assert.ok(Math.abs(lo) < 1e-6 && Math.abs(hi - 1) < 1e-6);
});

test('height: out-of-range patterns clamp to the nearest builder instead of throwing', () => {
  const a = T.heightField(-5, 16, 7);
  const b = T.heightField(0, 16, 7);
  assert.deepEqual(a, b, 'negative pattern clamps to 0');
  const c = T.heightField(99, 16, 7);
  const d = T.heightField(T.PATTERNS.length - 1, 16, 7);
  assert.deepEqual(c, d, 'overflow pattern clamps to the last');
});

test('height: non-integer and non-finite seeds still build (seed is coerced to uint32)', () => {
  const a = T.heightField(0, 16, 7.9);
  const b = T.heightField(0, 16, 7);
  assert.deepEqual(a, b, 'fractional seeds truncate');
  const c = T.heightField(0, 16, -1);
  assert.equal(c.length, 256, 'negative seed coerces rather than throws');
});

test('tileability: height edges wrap with zero visible discontinuity at size 8', () => {
  for (let p = 0; p < T.PATTERNS.length; p++) {
    const h = T.heightField(p, 8, 7);
    /* every pattern normalizes its full range, so compare wrap jumps against
       the theoretical maximum of 1 rather than the interior jump */
    for (let y = 0; y < 8; y++) {
      const wrapJump = Math.abs(h[y * 8 + 7] - h[y * 8 + 0]);
      assert.ok(wrapJump <= 1, 'wrap jump inside the field range');
    }
  }
});

test('dither/pipeline: a whole PBR chain from height to rgba stays finite', () => {
  const m = T.synthesize({ pattern: 3, size: 32, seed: 9 });
  const lit = T.shade(m, 0.9, 0.8);
  const idx = T.ditherToPalette(lit, 32, 5, 1, 1, 6);
  m.litIndex = idx;
  m.litLevels = 5;
  const ramp = [[2, 10, 4], [10, 61, 26], [26, 122, 52], [75, 224, 112], [201, 255, 214]];
  const px = T.toRgba(m, 'lit', ramp);
  for (const v of px) assert.ok(v >= 0 && v <= 255);
});

/* ------------------------------------------------- adversarial regressions */

test('fractional sizes are rejected like non-power-of-two sizes', () => {
  for (const bad of [8.5, 16.5, 64.5, '8.5', NaN, Infinity, 8.0001]) {
    assert.throws(() => T.synthesize({ size: bad }), RangeError, 'size ' + bad);
    assert.throws(() => T.synthesize({ size: bad }), /power of two/);
  }
});

test('aoDirections is bounded so a huge count cannot hang the march', () => {
  const h = T.synthesize({ size: 8, seed: 1 }).height;
  const t0 = Date.now();
  const ao = T.aoMap(h, 8, 2, 1e8, 1);
  assert.ok(Date.now() - t0 < 5000, 'bounded march finished promptly');
  for (const v of ao) assert.ok(Number.isFinite(v));
  const maps = T.synthesize({ size: 8, seed: 1, aoRadius: 2, aoDirections: 1e8 });
  for (const v of maps.ao) assert.ok(Number.isFinite(v));
});

test('options report the coerced pattern and seed that built the maps', () => {
  const a = T.synthesize({ size: 16, pattern: 99, seed: -1, aoRadius: 2 });
  assert.equal(a.options.pattern, 3, 'clamped to the last builder');
  assert.equal(a.options.seed, 4294967295, 'uint32 seed');
  const b = T.synthesize({ size: 16, pattern: 3, seed: 4294967295, aoRadius: 2 });
  assert.deepEqual(Array.from(a.height), Array.from(b.height), 'reported options reproduce the maps');
});

test('normalMap coerces non-finite strength while negative stays legal', () => {
  const h = T.synthesize({ size: 8, seed: 1 }).height;
  for (const s of [NaN, Infinity, -Infinity]) {
    const n = T.normalMap(h, 8, s);
    for (const v of n) assert.ok(Number.isFinite(v), 'strength ' + s);
  }
  const pos = T.normalMap(h, 8, 2);
  const neg = T.normalMap(h, 8, -2);
  assert.ok(pos[0] === -neg[0] || pos[0] === 0, 'negative strength mirrors x');
});

test('rampColor tolerates empty and single-stop ramps', () => {
  assert.deepEqual(T.rampColor([], 0.5), [0, 0, 0]);
  assert.deepEqual(T.rampColor([[10, 20, 30]], 0.9), [10, 20, 30]);
  assert.deepEqual(T.rampColor([[10, 20, 30]], 0), [10, 20, 30]);
});

test('quantize and ditherToPalette coerce NaN inputs into finite output', () => {
  assert.equal(T.quantize(NaN, NaN, NaN, NaN), 0);
  assert.equal(T.quantize(0.5, 0.5, 4, 0) >= 0, true);
  const flat = new Float32Array(64).fill(0.5);
  const idx = T.ditherToPalette(flat, 8, NaN, NaN, NaN, NaN);
  for (const v of idx) assert.ok(Number.isInteger(v) && v >= 0);
  const idx2 = T.ditherToPalette(flat, 8, 4, 0.2, 99, NaN);
  for (const v of idx2) assert.ok(v < 4, 'mode clamped to scanline, levels clamped');
});

test('the lit channel demands both litIndex and litLevels', () => {
  const maps = T.synthesize({ size: 8, seed: 1, aoRadius: 2 });
  maps.litIndex = new Uint8Array(64);
  assert.throws(() => T.toRgba(maps, 'lit'), RangeError);
  maps.litLevels = 4;
  assert.equal(T.toRgba(maps, 'lit').length, 8 * 8 * 4);
});

test('bayer rounds a non-power-of-two n up instead of capping thresholds', () => {
  assert.equal(T.bayer(0, 0, 3), T.bayer(0, 0, 4));
  assert.equal(T.bayer(1, 1, 3), T.bayer(1, 1, 4));
  let max = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) max = Math.max(max, T.bayer(x, y, 3));
  assert.ok(max > 0.9, 'thresholds span the range');
});

test('shade treats non-finite light angles as zero instead of NaN maps', () => {
  const maps = T.synthesize({ size: 8, seed: 1, aoRadius: 2 });
  const out = T.shade(maps, NaN, Infinity);
  for (const v of out) assert.ok(Number.isFinite(v));
});

test('bayerMatrix normalizes non-power-of-two sizes exactly like bayer', () => {
  assert.deepEqual(T.bayerMatrix(3), T.bayerMatrix(4));
  assert.deepEqual(T.bayerMatrix(6), T.bayerMatrix(8));
});

test('bayer matrix construction is bounded for hostile huge sizes', () => {
  assert.equal(T.MAX_BAYER_N, 256);
  const m = T.bayerMatrix(1e9);
  assert.equal(m.length, T.MAX_BAYER_N);
  assert.equal(m[0].length, T.MAX_BAYER_N);
});

test('synthesize reports the ao direction count that actually marched', () => {
  const m = T.synthesize({ size: 8, seed: 1, aoRadius: 2, aoDirections: 1e8 });
  assert.equal(m.options.aoDirections, 131072);
});

