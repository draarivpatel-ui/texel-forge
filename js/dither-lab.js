/*
 * TexelForge calibration lab. A deterministic ordered-dither and material
 * quality workbench that runs the same synthesis path as the Maps tab across
 * every pattern and every dither method, then reports bias, quantization
 * PSNR, wrap-seam jumps, unit-normal deviation, mean occlusion, mean
 * roughness and a palette-purity proof for each pairing.
 *
 * It also builds an audited calibration brief: one canonical payload per
 * option set, fingerprinted by a pure JavaScript FIPS 180-4 SHA-256 so the
 * on-page digest, the JSON export, the CSV provenance header and the
 * Markdown footer always carry the same value. A Verify check recomputes
 * the digest and rejects any tampered copy.
 *
 * Pure functions with no DOM access: this file runs as a browser global
 * (window.DitherLab) and as a Node module for tests. It needs TexelMaps
 * only for synthesis; the digest, CSV, ramp and hash helpers work without
 * it.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./texel-maps.js"));
  else root.DitherLab = factory(root.TexelMaps);
}(typeof self === "undefined" ? this : self, function (TM) {
  "use strict";

  const VERSION = "1.0.0";
  const TOOL = "texelforge-calibration-brief";

  const DITHERS = [
    { id: "bayer-2x2", name: "Bayer 2x2" },
    { id: "bayer-4x4", name: "Bayer 4x4" },
    { id: "bayer-8x8", name: "Bayer 8x8" },
    { id: "scanline-halftone", name: "Scanline halftone" }
  ];

  /* Hash keys for the lab: ld selects the dither row, lp the pattern
     column and it the active inspector tab. Every write is whitelisted,
     so a hostile link can never mint new fields on the lab state. */
  const LAB_HASH_KEYS = [
    ["ld", "dither", 0, 3],
    ["lp", "pattern", 0, 3],
    ["it", "tab", 0, 3]
  ];
  const BLOCKED_KEYS = { __proto__: true, constructor: true, prototype: true };

  const MAX_BAYER_N = 256;

  function normalizedBayerN(n) {
    const raw = Math.max(2, Number.isFinite(n) ? n : 2);
    const bits = Math.max(1, Math.min(8, Math.ceil(Math.log2(raw))));
    return 1 << bits;
  }

  function positiveFract(v) {
    const r = v % 1;
    return r < 0 ? r + 1 : r;
  }

  const OPT_DEFAULTS = {
    size: 64, seed: 7, strength: 4, aoRadius: 6,
    levels: 5, spread: 1, scanPeriod: 6,
    light: 0.9, elev: 0.75, exposure: 1, palette: 0
  };

  const fin = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const clampNum = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clampInt = (v, lo, hi, fallback) => clampNum(Math.round(fin(v, fallback)), lo, hi);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function needMaps() {
    if (!TM || typeof TM.synthesize !== "function") throw new Error("TexelMaps is unavailable");
    return TM;
  }

  /* ----------------------------------------------------- SHA-256 core */

  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const SHA256_H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  // UTF-8 encoder kept local so the digest never depends on host APIs.
  function utf8(str) {
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) { out.push(c); continue; }
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(i + 1);
        if (c2 >= 0xdc00 && c2 <= 0xdfff) { c = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00); i++; }
      }
      if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }

  // FIPS 180-4 single-shot SHA-256 over a byte array. The whole path runs in
  // 32-bit integers so browser and Node produce bit-identical digests.
  function sha256(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = Uint8Array.from(bytes || []);
    const H = SHA256_H0.slice();
    const bitLenHi = Math.floor(bytes.length / 0x20000000);
    const bitLenLo = (bytes.length * 8) >>> 0;
    /* Padded length is the smallest 64-byte block that holds the message,
       the 0x80 byte and the 8-byte length. At len mod 64 >= 56 that needs
       one more block than len + 8 alone would suggest. */
    const total = ((bytes.length + 72) >> 6) << 6;
    const msg = new Uint8Array(total);
    msg.set(bytes);
    msg[bytes.length] = 0x80;
    const dv = new DataView(msg.buffer);
    dv.setUint32(total - 8, bitLenHi);
    dv.setUint32(total - 4, bitLenLo);
    const w = new Int32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getInt32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + s1 + ch + SHA256_K[i] + w[i]) | 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
    return out;
  }

  function sha256Hex(input) {
    const bytes = typeof input === "string" ? utf8(input) : sha256bytes(input);
    return hex(sha256(bytes));
  }
  function sha256bytes(input) {
    if (input instanceof Uint8Array) return input;
    if (Array.isArray(input)) return Uint8Array.from(input);
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return utf8(String(input));
  }
  function hex(bytes) {
    let s = "";
    for (const b of bytes) s += (b >>> 4).toString(16) + (b & 15).toString(16);
    return s;
  }

  /* ------------------------------------------------- dither thresholds */

  // Integer Bayer rank by bit interleaving, the same construction the
  // fragment shader uses: interleave the bits of (x xor y) and y, most
  // significant pair first. Returns 0..n*n-1 for n a power of two.
  function bayerRank(x, y, n) {
    n = normalizedBayerN(fin(n, NaN));
    const bits = Math.log2(n) | 0;
    x = (Math.trunc(fin(x, 0)) & (n - 1));
    y = (Math.trunc(fin(y, 0)) & (n - 1));
    const a = x ^ y;
    let v = 0;
    for (let i = 0; i < bits; i++) {
      const sh = 2 * (bits - 1 - i);
      v |= ((y >> i) & 1) << sh;
      v |= ((a >> i) & 1) << (sh + 1);
    }
    return v;
  }

  // Threshold in (0, 1) with the shader's half-cell offset.
  function bayerThreshold(x, y, n) {
    n = normalizedBayerN(fin(n, NaN));
    return (bayerRank(x, y, n) + 0.5) / (n * n);
  }

  function bayerMatrix(n) {
    n = normalizedBayerN(fin(n, NaN));
    const rows = [];
    for (let y = 0; y < n; y++) {
      const row = [];
      for (let x = 0; x < n; x++) row.push(bayerThreshold(x, y, n));
      rows.push(row);
    }
    return rows;
  }

  function bayerRanks(n) {
    n = normalizedBayerN(fin(n, NaN));
    const rows = [];
    for (let y = 0; y < n; y++) {
      const row = [];
      for (let x = 0; x < n; x++) row.push(bayerRank(x, y, n));
      rows.push(row);
    }
    return rows;
  }

  // Scanline halftone threshold in (0, 1]: a triangle wave down the rows,
  // one full period every `period` rows like the shader's fract() ramp.
  function scanlineThreshold(y, period) {
    const p = Math.max(1e-6, fin(period, 6));
    const ph = positiveFract((fin(y, 0) + 0.5) / p);
    return Math.abs(ph * 2 - 1);
  }

  // The threshold set a dither mode applies to one texel position: every
  // matrix cell for Bayer, or a full wave sampled over 64 rows for the
  // scanline mode (the triangle repeats every `period` rows; 64 samples
  // cover fractional periods evenly).
  function thresholdSet(dither, scanPeriod) {
    dither = clampInt(dither, 0, 3, 0);
    const out = [];
    if (dither === 3) {
      for (let y = 0; y < 64; y++) out.push(scanlineThreshold(y, scanPeriod));
    } else {
      const n = 2 << dither;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.push(bayerThreshold(x, y, n));
    }
    return out;
  }

  /* -------------------------------------------------- tone ramp model */

  // The transfer curve of the ordered dither: 32 sample values, each with
  // the continuous (unquantized) ramp position and the expected quantized
  // position averaged over the whole threshold pattern.
  function toneRamp(options) {
    const o = options && typeof options === "object" ? options : {};
    const dither = clampInt(o.dither, 0, 3, 0);
    const levels = clampInt(o.levels, 2, 64, 5);
    const spread = fin(Number(o.spread), 1);
    const scanPeriod = Math.max(2, fin(Number(o.scanPeriod), 6));
    const steps = clampInt(o.steps, 2, 256, 32);
    const ts = thresholdSet(dither, scanPeriod);
    const qSteps = levels - 1;
    const points = [];
    for (let k = 0; k < steps; k++) {
      const v = k / (steps - 1);
      let acc = 0;
      if (TM && typeof TM.quantize === "function") {
        for (const t of ts) acc += TM.quantize(v, t, levels, spread);
      } else {
        for (const t of ts) {
          const shifted = clampNum(v + ((t - 0.5) * spread) / qSteps, 0, 1);
          acc += Math.floor(shifted * qSteps + 0.5);
        }
      }
      points.push({ v, continuous: v, dithered: acc / ts.length / qSteps });
    }
    return { dither, ditherId: DITHERS[dither].id, levels, spread, scanPeriod, steps, cells: ts.length, points };
  }

  /* ------------------------------------------------------ option model */

  function normalizeOptions(options) {
    const o = options && typeof options === "object" ? options : {};
    const num = (key, def, lo, hi, isInt) => {
      let v = own(o, key) ? o[key] : def;
      v = Number(v);
      if (!Number.isFinite(v)) v = def;
      v = isInt ? Math.round(v) : v;
      return clampNum(v, lo, hi);
    };
    const out = {
      size: num("size", OPT_DEFAULTS.size, 8, 512, true),
      seed: num("seed", OPT_DEFAULTS.seed, 0, 4294967295, true) >>> 0,
      strength: num("strength", OPT_DEFAULTS.strength, 0, 64, false),
      aoRadius: num("aoRadius", OPT_DEFAULTS.aoRadius, 0, 64, false),
      levels: num("levels", OPT_DEFAULTS.levels, 2, 64, true),
      spread: num("spread", OPT_DEFAULTS.spread, -16, 16, false),
      scanPeriod: num("scanPeriod", OPT_DEFAULTS.scanPeriod, 2, 64, false),
      light: num("light", OPT_DEFAULTS.light, -64, 64, false),
      elev: num("elev", OPT_DEFAULTS.elev, -1.6, 1.6, false),
      exposure: num("exposure", OPT_DEFAULTS.exposure, 0, 16, false),
      palette: num("palette", OPT_DEFAULTS.palette, 0, 15, true)
    };
    // The map synthesizer only accepts powers of two; anything else falls
    // back to the default grid rather than throwing inside a comparison.
    if (out.size < 8 || out.size > 512 || (out.size & (out.size - 1)) !== 0) out.size = OPT_DEFAULTS.size;
    return out;
  }

  /* -------------------------------------------------------- comparator */

  function cellMetrics(pattern, dither, maps, shaded, idx, o) {
    /* Hostile callers may hand in short, long or non-finite buffers: read only
       the overlap and sanitize each sample so the metrics stay finite while
       out-of-range palette indices still register as impurities. */
    const n = Math.max(1, Math.min(o.size * o.size, shaded.length, idx.length));
    const qSteps = o.levels - 1;
    let vSum = 0;
    let qSum = 0;
    let mse = 0;
    let pure = 0;
    const used = new Set();
    for (let i = 0; i < n; i++) {
      const v = Number.isFinite(shaded[i]) ? shaded[i] : 0;
      const qi = Number.isFinite(idx[i]) ? idx[i] : -1;
      const q = qi / qSteps;
      vSum += v;
      qSum += q;
      const diff = v - q;
      mse += diff * diff;
      if (qi >= 0 && qi <= qSteps) pure++;
      used.add(qi);
    }
    mse /= n;
    /* PSNR is capped at 99 dB so the export stays finite JSON: a zero-MSE
       cell would otherwise serialize as null and break digest parity. */
    const psnr = mse <= 0 ? 99 : Math.min(99, -10 * Math.log10(mse));
    const st = maps.stats;
    return {
      pattern, patternId: TM.PATTERNS[pattern].id,
      dither, ditherId: DITHERS[dither].id,
      meanLuma: vSum / n,
      bias: qSum / n - vSum / n,
      mse, psnrDb: psnr,
      seamJump: st.seamJump, interiorJump: st.interiorJump, seamRatio: st.seamRatio,
      unitError: st.normalUnitError,
      aoMean: st.aoMean, roughnessMean: st.roughnessMean,
      distinctColors: used.size,
      purity: pure / n
    };
  }

  // Full 4-pattern by 4-dither sweep at one option set. Each cell shades
  // the pattern's maps with the same light model the lit preview uses,
  // quantizes through the dither, and measures the reconstruction.
  function compare(options) {
    needMaps();
    const o = normalizeOptions(options);
    const cells = [];
    for (let p = 0; p < 4; p++) {
      const maps = TM.synthesize({ pattern: p, size: o.size, seed: o.seed, strength: o.strength, aoRadius: o.aoRadius });
      const shaded = TM.shade(maps, o.light, o.elev);
      for (let i = 0; i < shaded.length; i++) shaded[i] = Math.min(1, shaded[i] * o.exposure);
      for (let d = 0; d < 4; d++) {
        const idx = TM.ditherToPalette(shaded, o.size, o.levels, o.spread, d, o.scanPeriod);
        cells.push(cellMetrics(p, d, maps, shaded, idx, o));
      }
    }
    return { options: o, size: o.size, cells };
  }

  /* ------------------------------------------------- canonical payload */

  // Deterministic serialization: object keys sort lexicographically at
  // every depth, so the same payload always hashes to the same digest
  // regardless of insertion order.
  function stableStringify(v) {
    const seen = new Set();
    const go = (x) => {
      if (x === null || typeof x !== "object") return JSON.stringify(x === undefined ? null : x);
      /* A circular structure cannot come out of JSON.parse or a synthesized
         report; a hostile direct caller gets null instead of a stack blow. */
      if (seen.has(x)) return "null";
      seen.add(x);
      const out = Array.isArray(x)
        ? "[" + x.map(go).join(",") + "]"
        : "{" + Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + go(x[k])).join(",") + "}";
      seen.delete(x);
      return out;
    };
    return go(v);
  }

  function round6(v) { return Math.round(v * 1e6) / 1e6; }

  function buildPayload(report, options) {
    const o = report ? report.options : normalizeOptions(options);
    const cells = report ? report.cells : compare(o).cells;
    const ramps = {};
    for (let d = 0; d < 4; d++) {
      const ramp = toneRamp({ dither: d, levels: o.levels, spread: o.spread, scanPeriod: o.scanPeriod, steps: 32 });
      ramps[DITHERS[d].id] = { cells: ramp.cells, steps: ramp.steps, dithered: ramp.points.map((p) => round6(p.dithered)) };
    }
    return {
      tool: TOOL,
      version: VERSION,
      options: {
        size: o.size, seed: o.seed, strength: o.strength, aoRadius: o.aoRadius,
        levels: o.levels, spread: o.spread, scanPeriod: o.scanPeriod,
        light: o.light, elev: o.elev, exposure: o.exposure, palette: o.palette
      },
      patterns: TM ? TM.PATTERNS.map((p) => p.id) : ["riveted-plates", "cobblestone", "hex-tiles", "corroded-noise"],
      dithers: DITHERS.map((d) => d.id),
      matrices: { bayer2: bayerRanks(2), bayer4: bayerRanks(4), bayer8: bayerRanks(8) },
      cells: cells.map((c) => ({
        pattern: c.patternId, dither: c.ditherId,
        meanLuma: round6(c.meanLuma), bias: round6(c.bias),
        mse: round6(c.mse), psnrDb: round6(c.psnrDb),
        seamJump: round6(c.seamJump), interiorJump: round6(c.interiorJump), seamRatio: round6(c.seamRatio),
        unitError: c.unitError, aoMean: round6(c.aoMean), roughnessMean: round6(c.roughnessMean),
        distinctColors: c.distinctColors, purity: c.purity
      })),
      toneRamps: ramps
    };
  }

  function digestPayload(payload) {
    return sha256Hex(stableStringify(payload));
  }

  /* ------------------------------------------------------------ export */

  // CSV cells never start with a formula trigger: a leading =, +, -, @,
  // tab or carriage return gets a quote prefix so spreadsheets keep the
  // literal text instead of evaluating it.
  function csvCell(v) {
    let s = v === null || v === undefined ? "" : String(v);
    const lead = (/^[\s\p{Cf}\p{Cc}]*/u.exec(s) || [""])[0];
    const first = s.charAt(lead.length);
    const plainNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s.slice(lead.length));
    if (lead.length > 0 || (first !== "" && "=+-@".indexOf(first) !== -1 && !(first === "-" && plainNumber))) s = "'" + s;
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  const CSV_COLUMNS = [
    ["pattern", (c) => c.pattern],
    ["dither", (c) => c.dither],
    ["mean_luma", (c) => c.meanLuma],
    ["bias", (c) => c.bias],
    ["mse", (c) => c.mse],
    ["psnr_db", (c) => c.psnrDb],
    ["seam_jump", (c) => c.seamJump],
    ["interior_jump", (c) => c.interiorJump],
    ["seam_ratio", (c) => c.seamRatio],
    ["unit_error", (c) => c.unitError],
    ["ao_mean", (c) => c.aoMean],
    ["roughness_mean", (c) => c.roughnessMean],
    ["distinct_colors", (c) => c.distinctColors],
    ["palette_purity", (c) => c.purity]
  ];

  function exportJSON(payload, digest) {
    return JSON.stringify({ tool: TOOL, version: VERSION, sha256: digest, payload }, null, 2) + "\n";
  }

  function exportCSV(payload, digest) {
    const o = payload.options;
    const lines = [
      "# " + TOOL,
      "# sha256 " + digest,
      "# options " + Object.keys(o).sort().map((k) => k + "=" + o[k]).join(" "),
      CSV_COLUMNS.map((c) => c[0]).join(",")
    ];
    for (const cell of payload.cells) {
      lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(cell))).join(","));
    }
    return lines.join("\n") + "\n";
  }

  function exportMarkdown(payload, digest) {
    const o = payload.options;
    const lines = [
      "# TexelForge calibration brief",
      "",
      "Grid " + o.size + " x " + o.size + ", seed " + o.seed + ", bump " + o.strength + ", occlusion radius " + o.aoRadius + ", " + o.levels + " levels, spread " + o.spread + ".",
      "",
      "| Pattern | Dither | Bias | PSNR dB | Seam / interior | Unit error | Mean AO | Mean rough | Purity |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"
    ];
    for (const c of payload.cells) {
      lines.push("| " + c.pattern + " | " + c.dither + " | " + c.bias + " | " + c.psnrDb + " | " + c.seamJump + " / " + c.interiorJump + " | " + c.unitError + " | " + c.aoMean + " | " + c.roughnessMean + " | " + c.purity + " |");
    }
    lines.push("", "sha256 " + digest, "");
    return lines.join("\n");
  }

  // Recompute the digest of a payload object, or of a parsed JSON export
  // string, and compare it against the expected value.
  function verify(input, expected) {
    let payload = input;
    let declared = typeof expected === "string" ? expected : "";
    if (typeof input === "string") {
      try {
        const parsed = JSON.parse(input);
        payload = own(parsed, "payload") ? parsed.payload : parsed;
        if (!declared && typeof parsed.sha256 === "string") declared = parsed.sha256;
      } catch (err) {
        return { ok: false, actual: null, expected: declared || null };
      }
    }
    if (!payload || typeof payload !== "object") return { ok: false, actual: null, expected: declared || null };
    const actual = digestPayload(payload);
    return { ok: declared.length === 64 && actual === declared, actual, expected: declared || null };
  }

  /* -------------------------------------------------- brief and caching */

  // One canonical brief per normalized option set: the same digest drives
  // the on-page fingerprint, the JSON file, the CSV header and the
  // Markdown footer, so the four surfaces can never disagree.
  const briefCache = new Map();
  function brief(options) {
    const o = normalizeOptions(options);
    const key = stableStringify(o);
    let entry = briefCache.get(key);
    if (!entry) {
      const report = compare(o);
      const payload = buildPayload(report);
      const digest = digestPayload(payload);
      entry = {
        key, options: o, report, payload, digest,
        json: exportJSON(payload, digest),
        csv: exportCSV(payload, digest),
        markdown: exportMarkdown(payload, digest)
      };
      briefCache.set(key, entry);
      /* Bound the cache so a session of slider sweeps cannot grow it
         forever; the oldest entry is the first one Map iterates. */
      if (briefCache.size > 16) briefCache.delete(briefCache.keys().next().value);
    }
    return entry;
  }

  /* --------------------------------------------------------- hash sync */

  function decodePart(s) {
    try { return decodeURIComponent(String(s).replace(/\+/g, " ")); }
    catch (err) { return String(s); }
  }

  // Minimal param parser that never touches prototypes: pairs come back as
  // data, and callers opt into whitelisted keys only.
  function parseParams(str) {
    const out = [];
    const s = String(str === null || str === undefined ? "" : str).replace(/^[?#]/, "");
    if (!s) return out;
    for (const part of s.split("&")) {
      if (part === "") continue;
      const eq = part.indexOf("=");
      const k = eq < 0 ? part : part.slice(0, eq);
      const v = eq < 0 ? "" : part.slice(eq + 1);
      out.push([decodePart(k), decodePart(v)]);
    }
    return out;
  }

  // Apply the lab hash keys onto a target state object. Only whitelisted
  // keys the target already owns may be written, and only with finite
  // numbers, so `__proto__`, `constructor` and stray keys are dead on
  // arrival.
  function applyHash(target, str) {
    const t = target && typeof target === "object" ? target : {};
    const pairs = parseParams(str);
    for (const [short, field, lo, hi] of LAB_HASH_KEYS) {
      if (BLOCKED_KEYS[short]) continue;
      if (!own(t, field)) continue;
      const pair = pairs.find((p) => p[0] === short);
      if (!pair || pair[1].trim() === "") continue;
      const v = Number(pair[1]);
      if (!Number.isFinite(v)) continue;
      t[field] = clampNum(Math.round(v), lo, hi);
    }
    return t;
  }

  // Serialize only the fields the state actually owns: a polluted or
  // inherited key can never leak into the share link.
  function serializeHash(state) {
    const parts = [];
    const s = state && typeof state === "object" ? state : {};
    for (const [short, field, lo, hi] of LAB_HASH_KEYS) {
      if (!own(s, field)) continue;
      const v = Number(s[field]);
      if (!Number.isFinite(v)) continue;
      parts.push(short + "=" + clampNum(Math.round(v), lo, hi));
    }
    return parts.join("&");
  }

  /* --------------------------------------------------------- self tests */

  const SHA256_KATS = [
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["The quick brown fox jumps over the lazy dog", "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592"],
    ["abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq", "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"]
  ];

  // Deterministic checks shown in the page. Every entry returns
  // { id, name, pass, detail } and recomputes its claim live, so a green
  // list means the current build really satisfies it.
  function selfTests() {
    const out = [];
    const add = (id, name, run) => {
      let pass = false;
      let detail = "";
      try { const r = run(); pass = !!r[0]; detail = r[1]; }
      catch (err) { pass = false; detail = "threw " + (err && err.message ? err.message : err); }
      out.push({ id, name, pass, detail });
    };

    /* The comparator sweeps all four patterns once; every test that needs
       its numbers shares that single report. */
    let shared = null;
    const sharedReport = () => {
      if (!shared) shared = compare({ seed: 7 });
      return shared;
    };

    SHA256_KATS.forEach(([msg, want], i) => {
      add("sha256-" + i, "SHA-256 vector " + i, () => {
        const got = sha256Hex(msg);
        return [got === want, got.slice(0, 16) + " vs " + want.slice(0, 16)];
      });
    });
    add("sha256-long", "SHA-256 million-byte stream", () => {
      const want = "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0";
      const bytes = new Uint8Array(1000000).fill(97);
      return [sha256Hex(bytes) === want, "1,000,000 x a"];
    });

    for (const n of [2, 4, 8]) {
      add("bayer-" + n, "Bayer " + n + "x" + n + " ranks are 0.." + (n * n - 1) + " once each", () => {
        const seen = new Set();
        let sum = 0;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = bayerRank(x, y, n); seen.add(r); sum += r; }
        const want = (n * n * (n * n - 1)) / 2;
        return [seen.size === n * n && sum === want && Math.min(...seen) === 0 && Math.max(...seen) === n * n - 1,
          seen.size + " unique, sum " + sum];
      });
    }
    add("bayer-glsl", "Bit interleave matches the shader construction", () => {
      if (!TM) return [false, "TexelMaps missing"];
      for (const n of [2, 4, 8]) {
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
          if (bayerRank(x, y, n) !== Math.floor(TM.bayer(x, y, n) * n * n)) return [false, "diverges at " + x + "," + y + " of " + n];
        }
      }
      return [true, "all 84 cells"];
    });
    add("bayer-mean", "Threshold sets average to 0.5", () => {
      for (let d = 0; d < 3; d++) {
        const ts = thresholdSet(d, 6);
        const mean = ts.reduce((a, b) => a + b, 0) / ts.length;
        if (Math.abs(mean - 0.5) > 1e-9) return [false, "mean " + mean];
      }
      return [true, "three matrices centered"];
    });

    add("ao-flat", "Flat height field gives full occlusion value", () => {
      if (!TM) return [false, "TexelMaps missing"];
      const flat = new Float32Array(64 * 64).fill(0.5);
      const ao = TM.aoMap(flat, 64, 6, 8, 12);
      for (const v of ao) if (v !== 1) return [false, "found " + v];
      return [true, "4096 texels at 1"];
    });
    add("sobel-ramp", "Sobel recovers the analytic ramp slope", () => {
      if (!TM) return [false, "TexelMaps missing"];
      const N = 32;
      const h = new Float32Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) h[y * N + x] = x / N;
      for (let y = 2; y < N - 2; y++) for (let x = 2; x < N - 2; x++) {
        const [gx] = TM.gradient(h, N, x, y);
        if (Math.abs(gx - 1 / N) > 1e-9) return [false, "slope " + gx];
      }
      return [true, "interior slope 1/32"];
    });
    add("unit-normal", "Every normal stays unit length within 1e-5", () => {
      if (!TM) return [false, "TexelMaps missing"];
      let worst = 0;
      for (let p = 0; p < 4; p++) {
        const m = TM.synthesize({ pattern: p, size: 32, seed: 7 });
        worst = Math.max(worst, m.stats.normalUnitError);
      }
      return [worst < 1e-5, "worst " + worst.toExponential(2)];
    });
    add("palette-purity", "Lit indices stay inside the palette ramp", () => {
      if (!TM) return [false, "TexelMaps missing"];
      const report = sharedReport();
      for (const c of report.cells) {
        if (c.purity !== 1 || c.distinctColors > 5) return [false, c.patternId + " " + c.ditherId];
      }
      return [true, "16 cells pure"];
    });
    add("mean-bias", "Ordered dither preserves the mean brightness", () => {
      if (!TM) return [false, "TexelMaps missing"];
      /* On a flat field the whole matrix agrees within one index count, so
         the bias bound is one cell share; on real material maps it stays
         inside five percent of the full range. */
      for (const value of [0.1, 0.3, 0.55, 0.8]) {
        const idx = TM.ditherToPalette(new Float32Array(64).fill(value), 8, 5, 1, 2, 6);
        const mean = idx.reduce((a, b) => a + b, 0) / idx.length / 4;
        if (Math.abs(mean - value) > 1 / 64 + 1e-9) return [false, "flat bias at " + value];
      }
      let worst = 0;
      for (const c of sharedReport().cells) worst = Math.max(worst, Math.abs(c.bias));
      return [worst < 0.05, "worst material bias " + worst.toExponential(2)];
    });
    add("csv-escape", "CSV escapes formula triggers and quotes", () => {
      const samples = ["=1+1", "+cmd", "-2x", "@SUM(A1)", "\t=1", '"q"', "a,b", "line\nfeed"];
      const got = samples.map(csvCell);
      if (got[0] !== "'=1+1" || got[1] !== "'+cmd" || got[2] !== "'-2x" || got[3] !== "'@SUM(A1)") return [false, "formula prefixes unescaped"];
      if (got[4] !== "'\t=1") return [false, "tab lead unescaped"];
      if (got[5] !== '"""q"""') return [false, "quote handling " + got[5]];
      if (got[6] !== '"a,b"' || got[7] !== '"line\nfeed"') return [false, "comma or newline unquoted"];
      return [true, "8 hostile cells"];
    });
    add("tamper", "Verify rejects a mutated payload", () => {
      const payload = buildPayload(sharedReport());
      const digest = digestPayload(payload);
      const okFirst = verify(payload, digest);
      const forged = JSON.parse(JSON.stringify(payload));
      forged.cells[0].psnrDb = forged.cells[0].psnrDb + 1;
      const okSecond = verify(forged, digest);
      return [okFirst.ok && !okSecond.ok, "accept then reject"];
    });
    add("hash-roundtrip", "Lab hash keys round-trip and reject hostile keys", () => {
      const s = { dither: 2, pattern: 1, tab: 3 };
      const ser = serializeHash(s);
      const back = applyHash({ dither: 0, pattern: 0, tab: 0, extra: 9 }, ser + "&__proto__=x&constructor=1&zz=4&ld=oops");
      const clean = back.dither === 2 && back.pattern === 1 && back.tab === 3;
      const unpolluted = !own(back, "zz") && back.extra === 9 && ({}).x === undefined;
      return [clean && unpolluted, ser];
    });
    add("digest-parity", "One digest stamps JSON, CSV and Markdown", () => {
      const b = brief({ seed: 7 });
      const inJson = b.json.includes('"sha256": "' + b.digest + '"');
      const inCsv = b.csv.includes("# sha256 " + b.digest);
      const inMd = b.markdown.includes("sha256 " + b.digest);
      return [inJson && inCsv && inMd, b.digest.slice(0, 16)];
    });
    add("seam-scan", "Seam jumps are finite and measured, never NaN", () => {
      if (!TM) return [false, "TexelMaps missing"];
      const report = sharedReport();
      for (const c of report.cells) {
        if (!Number.isFinite(c.seamJump) || !Number.isFinite(c.interiorJump) || c.seamJump < 0) return [false, c.patternId];
      }
      return [true, "16 cells measured"];
    });
    return out;
  }

  return {
    VERSION, TOOL, DITHERS, LAB_HASH_KEYS, OPT_DEFAULTS, MAX_BAYER_N,
    utf8, sha256, sha256Hex, hex,
    bayerRank, bayerThreshold, bayerMatrix, bayerRanks,
    scanlineThreshold, thresholdSet, toneRamp,
    normalizeOptions, compare, cellMetrics,
    stableStringify, buildPayload, digestPayload,
    csvCell, exportJSON, exportCSV, exportMarkdown, verify, brief,
    parseParams, applyHash, serializeHash, own,
    selfTests, SHA256_KATS
  };
}));
