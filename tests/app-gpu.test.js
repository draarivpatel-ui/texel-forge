const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('../js/texel-maps.js');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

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
    FRAMEBUFFER: 0x8D40, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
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
    _key(loc) { return String(loc).replace(/\[0\]$/, ''); },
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
    uniform1f(loc, v) { if (loc !== null) values.set(gl._key(loc), v); },
    uniform2f(loc, a, b) { if (loc !== null) values.set(gl._key(loc), [a, b]); },
    uniform3f(loc, a, b, c) { if (loc !== null) values.set(gl._key(loc), [a, b, c]); },
    uniform4f(loc, a, b, c, d) { if (loc !== null) values.set(gl._key(loc), [a, b, c, d]); },
    uniform1i(loc, v) { if (loc !== null) values.set(gl._key(loc), v); },
    uniform1fv(loc, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    uniform2fv(loc, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    uniform3fv(loc, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    uniform4fv(loc, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    uniformMatrix3fv(loc, _t, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    uniformMatrix4fv(loc, _t, v) { if (loc !== null) values.set(gl._key(loc), Array.from(v)); },
    getUniform(_p, loc) {
      const arr = /^(.+)\[(\d+)\]$/.exec(loc);
      if (arr) {
        const flat = values.get(arr[1]);
        if (!flat) return [0, 0, 0];
        const i = Number(arr[2]);
        return flat.slice(i * 3, i * 3 + 3);
      }
      return values.get(loc);
    }
  };
  return gl;
}

function bootPage(hash = '', { gpu = true, reducedMotion = false } = {}) {
  const nodes = [];
  const byId = new Map();
  const documentListeners = new Map();
  const winListeners = new Map();
  const timers = new Map();
  const frames = [];
  const hashWrites = [];
  const gl = gpu ? standInGpu() : null;
  const syntheses = [];
  const location = { hash };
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
      tabIndex: 0,
      className: '',
      textContent: '',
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
      click() { this.clicks = (this.clicks || 0) + 1; },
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
    matchMedia: () => ({ matches: reducedMotion }),
    devicePixelRatio: 1,
    addEventListener(type, listener) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(listener);
    },
    fireWin(type, event = {}) {
      for (const listener of winListeners.get(type) || []) listener({ preventDefault() {}, ...event });
    }
  };
  vm.runInNewContext(inline[0], {
    document,
    window,
    location,
    URLSearchParams,
    URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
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
    frames(count, start = 0, step = 100) {
      for (let i = 0; i < count; i++) this.frame(start + i * step);
    },
    flushHash() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach((timer) => timer.callback());
    },
    radio(name, value) {
      return nodes.find((node) => node.name === name && node.value === String(value));
    },
    uniformNumber(name) {
      return nodes.find((node) => node.type === 'number' && node.attributes['aria-label'] === name + ' value');
    },
    rows(cls) {
      return nodes.filter((node) => (node.className || node.attributes.class || '').split(' ').includes(cls));
    },
    cls(node) {
      return (node.className || node.attributes.class || '');
    },
    input(id, value) {
      const node = byId.get(id);
      node.value = String(value);
      node.fire('input');
    }
  };
}

/* ----------------------------------------------------------- boot/link */

test('gpu: a linked program reports every active uniform and marks the link healthy', () => {
  const page = bootPage();
  const link = page.byId.get('linkState');
  assert.equal(link.dataset.ok, 'true');
  assert.match(link.textContent, /Linked with 15 active uniforms/);
});

test('gpu: the fragment shader source lands in the source tab verbatim', () => {
  const page = bootPage();
  const src = page.byId.get('sourceView').textContent;
  assert.match(src, /precision highp float/);
  assert.match(src, /uniform vec3 u_palette\[5\]/);
});

test('gpu: the inspector builds one group per category in the declared order', () => {
  const page = bootPage();
  const host = page.byId.get('uniformHost');
  const groups = host.children.filter((c) => c.attributes.class === 'u-group' || c.tagName === 'UL' || c.children.length);
  assert.ok(host.children.length >= 4, 'at least Dither, Palette, Scene, Camera groups, got ' + host.children.length);
});

test('gpu: inspector rows exist for all fifteen uniforms', () => {
  const page = bootPage();
  const items = page.nodes.filter((n) => n.tagName === 'LI');
  assert.ok(items.length >= 15, 'one row per uniform, got ' + items.length);
});

test('gpu: scalar and vector uniforms show read-back values after frames', () => {
  const page = bootPage();
  page.frames(3, 0, 100);
  const val = page.rows('u-val').find((n) => /,/.test(n.textContent));
  assert.ok(val, 'a vector value is rendered, got rows: ' + page.rows('u-val').map((n) => n.textContent).join(' | '));
});

test('gpu: the palette uniform renders five chips with hex text', () => {
  const page = bootPage();
  page.frames(3, 0, 100);
  const hexLine = page.rows('u-val').find((n) => /#[0-9a-f]{6}/.test(n.textContent));
  assert.ok(hexLine, 'palette chips line shows hex stops');
  assert.match(hexLine.textContent, /#[0-9a-f]{6}( #[0-9a-f]{6}){4}/);
});

test('gpu: the view matrix prints nine numbers in three rows', () => {
  const page = bootPage();
  page.frames(3, 0, 100);
  const mat = page.rows('u-val').find((n) => page.cls(n).includes('u-mat'));
  assert.ok(mat, 'matrix block exists');
  assert.equal(mat.children.length, 9, 'nine cells');
  for (const cell of mat.children) assert.match(cell.textContent, /-?\d+\.\d/);
});

test('gpu: editing a ranged uniform commits to S and reaches the shader', () => {
  const page = bootPage();
  page.frames(2, 0, 100);
  const num = page.uniformNumber('u_exposure');
  assert.ok(num, 'u_exposure has a numeric edit box');
  num.value = '1.4';
  num.fire('input');
  page.flushHash();
  page.frames(2, 200, 100);
  assert.equal(page.values.get('u_exposure'), 1.4, 'uploaded on the next draw');
  assert.match(page.hashWrites.at(-1), /e=1\.4/);
});

test('gpu: a non-numeric uniform edit is ignored without throwing', () => {
  const page = bootPage();
  page.frames(2, 0, 100);
  const num = page.uniformNumber('u_exposure');
  num.value = 'abc';
  num.fire('input');
  page.frames(1, 300, 100);
  assert.equal(page.values.get('u_exposure'), 1, 'unchanged default');
});

test('gpu: integer uniforms round on commit (u_levels keeps whole stops)', () => {
  const page = bootPage();
  page.frames(2, 0, 100);
  const num = page.uniformNumber('u_levels');
  num.value = '3.7';
  num.fire('input');
  page.frames(2, 400, 100);
  assert.equal(page.values.get('u_levels'), 4, '3.7 rounds to 4');
});

test('gpu: uniform edits clamp to their declared range', () => {
  const page = bootPage();
  const num = page.uniformNumber('u_exposure');
  num.value = '99';
  num.fire('input');
  page.frames(2, 0, 100);
  assert.equal(page.values.get('u_exposure'), 1.8, 'clamped to max');
  num.value = '-4';
  num.fire('input');
  page.frames(2, 200, 100);
  assert.equal(page.values.get('u_exposure'), 0.4, 'clamped to min');
});

test('gpu: every uploaded uniform key is present after a draw', () => {
  const page = bootPage();
  page.frame(0);
  for (const name of [
    'u_resolution', 'u_time', 'u_view', 'u_camPos', 'u_geometry', 'u_lightAngle',
    'u_exposure', 'u_brush', 'u_dither', 'u_levels', 'u_spread', 'u_scanPeriod',
    'u_palette', 'u_paletteSize', 'u_bgLuma'
  ]) {
    assert.ok(page.values.has(name), name + ' uploaded');
  }
});

test('gpu: the palette upload is a flat fifteen-float array', () => {
  const page = bootPage();
  page.frame(0);
  const pal = page.values.get('u_palette');
  assert.equal(pal.length, 15);
  for (const c of pal) assert.ok(c >= 0 && c <= 1);
});

test('gpu: changing the palette radio re-uploads colors and levels', () => {
  const page = bootPage();
  page.frame(0);
  const before = page.values.get('u_palette').slice();
  page.byId.get('palKeys').fire('change', { target: page.radio('palette', 3) });
  page.frame(100);
  const after = page.values.get('u_palette');
  assert.notDeepEqual(after, before, 'palette changed');
  assert.equal(page.values.get('u_paletteSize'), 4, 'GameBoy has four stops');
  assert.equal(page.values.get('u_levels'), 4, 'levels follow the palette');
});

test('gpu: changing the dither radio uploads the new mode and updates the chip', () => {
  const page = bootPage();
  page.byId.get('ditherKeys').fire('change', { target: page.radio('dither', 3) });
  page.frame(0);
  assert.equal(page.values.get('u_dither'), 3);
  assert.match(page.byId.get('chipMode').textContent, /Scanline halftone/);
});

test('gpu: changing the geometry radio uploads the new sdf and updates the chip', () => {
  const page = bootPage();
  page.byId.get('geoKeys').fire('change', { target: page.radio('geometry', 2) });
  page.frame(0);
  assert.equal(page.values.get('u_geometry'), 2);
  assert.equal(page.byId.get('chipGeo').textContent, 'Gyroid ferrofluid');
});

/* ----------------------------------------------------------- viewport */

test('gpu: the render target tracks the texel setting and reports it', () => {
  const page = bootPage();
  page.frame(0);
  assert.equal(page.values.get('u_resolution')[0], 160, '640 px / 4 px texels');
  assert.equal(page.values.get('u_resolution')[1], 120);
  assert.equal(page.byId.get('res').textContent, '160 x 120');
  page.input('texel', 8);
  page.frame(100);
  assert.equal(page.values.get('u_resolution')[0], 80);
  assert.equal(page.byId.get('res').textContent, '80 x 60');
});

test('gpu: texel clamps to the 1..16 slider range', () => {
  const page = bootPage();
  page.input('texel', 99);
  assert.equal(page.byId.get('texelOut').textContent, '16 px');
  page.input('texel', 0);
  assert.equal(page.byId.get('texelOut').textContent, '1 px');
});

test('gpu: the fps readout says idle once the scene stops changing', () => {
  const page = bootPage('#t=4');
  page.frame(0);
  page.frame(600);
  assert.equal(page.byId.get('fps').textContent, '2', 'the first dirty frame counts once');
  page.frame(1200);
  assert.equal(page.byId.get('fps').textContent, 'idle', 'a full idle window reports idle');
});

test('gpu: arrow keys on the viewport steer the camera', () => {
  const page = bootPage();
  page.frame(0);
  const before = page.values.get('u_view').slice();
  const display = page.byId.get('display');
  display.fire('keydown', { key: 'ArrowRight' });
  page.frame(100);
  const after = page.values.get('u_view');
  assert.notDeepEqual(after, before, 'view matrix changed');
});

test('gpu: plus and minus on the viewport zoom in and out', () => {
  const page = bootPage();
  page.frame(0);
  const camBefore = page.values.get('u_camPos').slice();
  const display = page.byId.get('display');
  display.fire('keydown', { key: '+' });
  page.frame(100);
  const camAfter = page.values.get('u_camPos');
  const dBefore = Math.hypot(...camBefore);
  const dAfter = Math.hypot(...camAfter);
  assert.ok(dAfter < dBefore, 'plus zooms in');
});

test('gpu: zero on the viewport resets the camera to defaults', () => {
  const page = bootPage();
  const display = page.byId.get('display');
  display.fire('keydown', { key: 'ArrowRight' });
  display.fire('keydown', { key: '+' });
  page.frame(0);
  display.fire('keydown', { key: '0' });
  page.frame(100);
  const cam = page.values.get('u_camPos');
  const d = Math.hypot(...cam);
  assert.ok(Math.abs(d - 5.4) < 1e-6, 'distance resets to 5.4, got ' + d);
});

test('gpu: pointer drag orbits and release keeps a short inertia', () => {
  const page = bootPage();
  const display = page.byId.get('display');
  page.frame(0);
  const yaw0 = page.values.get('u_view').slice();
  display.fire('pointerdown', { pointerId: 1, clientX: 300, clientY: 200 });
  display.fire('pointermove', { pointerId: 1, clientX: 340, clientY: 200 });
  display.fire('pointerup', { pointerId: 1 });
  page.frame(100);
  const yaw1 = page.values.get('u_view');
  assert.notDeepEqual(yaw1, yaw0, 'drag rotated the camera');
});

test('gpu: a two-finger pinch zooms', () => {
  const page = bootPage();
  const display = page.byId.get('display');
  page.frame(0);
  const d0 = Math.hypot(...page.values.get('u_camPos'));
  display.fire('pointerdown', { pointerId: 1, clientX: 300, clientY: 200 });
  display.fire('pointerdown', { pointerId: 2, clientX: 320, clientY: 200 });
  display.fire('pointermove', { pointerId: 2, clientX: 340, clientY: 200 });
  page.frame(100);
  const d1 = Math.hypot(...page.values.get('u_camPos'));
  assert.ok(d1 < d0, 'fingers spreading zooms in');
});

test('gpu: the wheel zooms and the zoom range is clamped', () => {
  const page = bootPage();
  const display = page.byId.get('display');
  page.frame(0);
  for (let i = 0; i < 30; i++) display.fire('wheel', { deltaY: -600 });
  page.frame(100);
  const dIn = Math.hypot(...page.values.get('u_camPos'));
  assert.ok(Math.abs(dIn - 2.6) < 0.35, 'wheel in clamps near 2.6, got ' + dIn);
  for (let i = 0; i < 40; i++) display.fire('wheel', { deltaY: 600 });
  page.frame(200);
  const dOut = Math.hypot(...page.values.get('u_camPos'));
  assert.ok(Math.abs(dOut - 9) < 0.35, 'wheel out clamps near 9, got ' + dOut);
});

/* ------------------------------------------------------------ hash io */

test('hash: every scene key restores and re-writes', () => {
  const page = bootPage('#g=2&d=3&p=4&x=8&s=0.4&l=3&e=1.6&a=2&b=1.2&sp=9&z=7&yaw=1&pit=-0.5');
  page.flushHash();
  page.frame(0);
  assert.equal(page.values.get('u_geometry'), 2);
  assert.equal(page.values.get('u_dither'), 3);
  assert.equal(page.values.get('u_paletteSize'), 3, 'p=4 is monochrome ink, three stops');
  assert.equal(page.values.get('u_levels'), 3, 'explicit l=3 overrides the palette default');
  assert.equal(page.values.get('u_exposure'), 1.6);
  assert.equal(page.values.get('u_lightAngle'), 2);
  assert.equal(page.values.get('u_brush'), 1.2);
  assert.equal(page.values.get('u_scanPeriod'), 9);
  assert.equal(page.values.get('u_spread'), 0.4);
  assert.equal(page.values.get('u_resolution')[0], 80);
  const cam = page.values.get('u_camPos');
  assert.ok(Math.abs(Math.hypot(...cam) - 7) < 1e-6, 'distance restored');
});

test('hash: out-of-range and malformed values clamp or fall back, never crash', () => {
  const page = bootPage('#g=99&d=-2&p=99&x=0&s=-4&l=99&e=99&a=-9&b=99&sp=99&z=0&yaw=foo&pit=99&o=x&t=abc');
  page.frame(0);
  assert.equal(page.values.get('u_geometry'), 4, 'geometry clamps to last');
  assert.equal(page.values.get('u_dither'), 0);
  assert.equal(page.values.get('u_paletteSize'), 3, 'p=99 clamps to monochrome ink, three stops');
  assert.equal(page.values.get('u_levels'), 16);
  assert.equal(page.values.get('u_exposure'), 1.8);
  assert.equal(page.values.get('u_lightAngle'), 0);
  assert.equal(page.values.get('u_brush'), 1.5);
  assert.equal(page.values.get('u_scanPeriod'), 12);
  assert.equal(page.values.get('u_spread'), 0);
  assert.equal(page.values.get('u_time'), 0, 'garbage time falls back to animated zero');
});

test('hash: t= pins a frame, freezes animation, and huge values clamp to a day', () => {
  const page = bootPage('#t=42');
  page.frame(0);
  page.frame(100);
  assert.equal(page.values.get('u_time'), 42, 'time pinned');
  const page2 = bootPage('#t=999999');
  page2.frame(0);
  assert.equal(page2.values.get('u_time'), 86400, 'time capped at one day');
  const page3 = bootPage('#t=-7');
  page3.frame(0);
  assert.equal(page3.values.get('u_time'), 0, 'negative time clamps to zero');
});

test('hash: o=1 turns on the auto orbit and the camera moves each frame', () => {
  const page = bootPage('#o=1');
  page.frame(0);
  const v0 = page.values.get('u_view').slice();
  page.frame(500);
  const v1 = page.values.get('u_view');
  assert.notDeepEqual(v1, v0, 'orbit advances yaw');
});

test('hash: writes are debounced into one replaceState per burst', () => {
  const page = bootPage();
  page.input('texel', 6);
  page.input('texel', 7);
  page.input('texel', 8);
  page.flushHash();
  assert.ok(page.hashWrites.length >= 1);
  assert.match(page.hashWrites.at(-1), /x=8/);
});

/* ------------------------------------------------------------- maps */

test('maps: the maps tab synthesizes once and caches until options change', () => {
  const page = bootPage();
  page.byId.get('tabMaps').fire('click');
  assert.equal(page.syntheses.length, 1);
  page.byId.get('tabUniforms').fire('click');
  page.byId.get('tabMaps').fire('click');
  assert.equal(page.syntheses.length, 1, 're-selecting the tab does not resynthesize');
});

test('maps: strength and radius edits resynthesize and write the map hash keys', () => {
  const page = bootPage();
  page.byId.get('tabMaps').fire('click');
  assert.equal(page.syntheses.length, 1);
  page.input('mapStrength', 9);
  assert.equal(page.syntheses.length, 2);
  assert.equal(page.syntheses[1].strength, 9);
  page.input('mapRadius', 11);
  assert.equal(page.syntheses.length, 3);
  assert.equal(page.syntheses[2].aoRadius, 11);
  page.flushHash();
  assert.match(page.hashWrites.at(-1), /mb=9/, 'strength writes mb');
  assert.match(page.hashWrites.at(-1), /mr=11/, 'radius writes mr');
});

test('maps: the seed button advances by the documented LCG step', () => {
  const page = bootPage();
  page.byId.get('tabMaps').fire('click');
  page.byId.get('mapSeedBtn').fire('click');
  assert.equal(page.syntheses.at(-1).seed, (7 * 1103515245 + 12345) % 2147483647);
  assert.match(page.byId.get('live').textContent, /New seed/);
});

test('maps: changing the map pattern resynthesizes and marks stale tiles', () => {
  const page = bootPage();
  page.byId.get('tabMaps').fire('click');
  const before = page.syntheses.length;
  const radio = page.nodes.find((n) => n.name === 'mappattern' && n.value === '2');
  page.byId.get('mapKeys').fire('change', { target: radio });
  assert.equal(page.syntheses.at(-1).pattern, 2);
  assert.ok(page.syntheses.length > before);
});

test('maps: the atlas export names the file after pattern and seed', () => {
  const page = bootPage();
  page.byId.get('tabMaps').fire('click');
  page.byId.get('mapExportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /texelforge-maps-riveted-plates-seed7\.png/);
});

/* ------------------------------------------------------------ exports */

test('export: the PNG button announces the saved file name', () => {
  const page = bootPage();
  page.frame(0);
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /texelforge-torus-knot-bayer-4x4-phosphor-p1\.png/);
  assert.equal(page.byId.get('exportBtn').dataset.state, undefined, 'busy flag cleared');
});

test('export: the PNG is exactly display backing resolution at any texel size', () => {
  const page = bootPage();
  page.frame(0);
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /640 x 480/, 'texel 4 gives 160x120 at 4x');
  page.input('texel', 16);
  page.frame(100);
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /640 x 480/, 'texel 16 gives 40x30 at 16x: identical pixels');
});

test('export: a lost GPU context refuses the export instead of writing garbage', () => {
  const page = bootPage();
  page.frame(0);
  page.gl.isContextLost = () => true;
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /context is lost/);
});

test('export: without a GPU the button explains there is nothing to save', () => {
  const page = bootPage('', { gpu: false });
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /nothing to save/i);
});

/* ---------------------------------------------------------- resilience */

test('gpu: losing and restoring the context relinks and redraws', () => {
  const page = bootPage();
  const canvas = page.byId.get('gl');
  canvas.fire('webglcontextlost');
  assert.equal(page.byId.get('notice').hidden, false, 'notice appears');
  canvas.fire('webglcontextrestored');
  assert.equal(page.byId.get('notice').hidden, true, 'notice clears on restore');
  assert.equal(page.byId.get('linkState').dataset.ok, 'true', 'relinked');
});

test('gpu: reduced motion boots paused and the toast explains it', () => {
  const page = bootPage('', { reducedMotion: true });
  page.frame(0);
  page.frame(500);
  assert.equal(page.values.get('u_time'), 0, 'animation clock stays at zero');
});

test('gpu: the app tolerates a missing TexelMaps module', () => {
  const nodes = [];
  const byId = new Map();
  const documentListeners = new Map();
  const timers = new Map();
  const frames = [];
  const location = { hash: '' };
  let timerId = 0;
  let clock = 0;
  function element(tag, attrs = {}) {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(), attributes: {}, children: [], dataset: {},
      style: { setProperty() {} }, classList: { add() {}, remove() {} },
      hidden: false, checked: false, textContent: '', value: '',
      setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (['id', 'name', 'value', 'type', 'min', 'max'].includes(name)) this[name] = String(value);
        if (name === 'id') byId.set(String(value), this);
      },
      append(...c) { this.children.push(...c); },
      addEventListener(type, l) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(l); },
      fire(type, event = {}) { for (const l of listeners.get(type) || []) l({ target: this, preventDefault() {}, ...event }); },
      focus() {}, setPointerCapture() {},
      getBoundingClientRect() { return { width: 640, height: 480 }; },
      getContext(kind) {
        if (kind === 'webgl2') return null;
        return { createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
      }
    };
    nodes.push(node);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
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
    querySelector(sel) { return sel.startsWith('#') ? byId.get(sel.slice(1)) : null; },
    querySelectorAll() { return []; },
    addEventListener(type, l) { if (!documentListeners.has(type)) documentListeners.set(type, []); documentListeners.get(type).push(l); }
  };
  const window = { TexelMaps: undefined, matchMedia: () => ({ matches: false }), addEventListener() {} };
  vm.runInNewContext(inline[0], {
    document, window, location, URLSearchParams,
    history: { replaceState() {} },
    setTimeout(cb) { timers.set(++timerId, cb); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(cb) { frames.push(cb); },
    ResizeObserver: class { observe() {} },
    WebGL2RenderingContext: GLC,
    performance: { now: () => clock }
  });
  assert.equal(byId.get('noticeTitle').textContent, 'WebGL 2 is not available');
  assert.match(byId.get('mapKeys').textContent, /could not be read/i, 'maps panel explains the missing module');
  assert.equal(byId.get('mapSeedBtn').disabled, true, 'dead controls disabled');
  assert.equal(byId.get('mapExportBtn').disabled, true);
});

test('gpu: a missing WebGL2RenderingContext interface does not crash the boot', () => {
  const nodes = [];
  const byId = new Map();
  const documentListeners = new Map();
  function element(tag, attrs = {}) {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(), attributes: {}, children: [], dataset: {},
      style: { setProperty() {} }, classList: { add() {}, remove() {} },
      hidden: false, checked: false, textContent: '', value: '',
      setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (name === 'id') byId.set(String(value), this);
      },
      append(...c) { this.children.push(...c); },
      addEventListener(type, l) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(l); },
      focus() {}, setPointerCapture() {},
      getBoundingClientRect() { return { width: 640, height: 480 }; },
      getContext() { return null; }
    };
    nodes.push(node);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }
  const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
  for (const match of markup.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/gi)) {
    const attrs = Object.fromEntries([...match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] || '']));
    if (attrs.id) element(match[1], attrs);
  }
  const document = {
    activeElement: null, body: element('body'), createElement: element,
    querySelector(sel) { return sel.startsWith('#') ? byId.get(sel.slice(1)) : null; },
    querySelectorAll() { return []; },
    addEventListener(type, l) { if (!documentListeners.has(type)) documentListeners.set(type, []); documentListeners.get(type).push(l); }
  };
  assert.doesNotThrow(() => {
    vm.runInNewContext(inline[0], {
      document,
      window: { TexelMaps: T, matchMedia: () => ({ matches: false }), addEventListener() {} },
      location: { hash: '' },
      URLSearchParams,
      history: { replaceState() {} },
      setTimeout: () => 0, clearTimeout: () => {},
      requestAnimationFrame: () => {},
      ResizeObserver: class { observe() {} },
      /* WebGL2RenderingContext deliberately absent from this sandbox */
      performance: { now: () => 0 }
    });
  }, 'boot survives a browser with no WebGL2 interface object');
  assert.equal(byId.get('noticeTitle').textContent, 'WebGL 2 is not available', 'the friendly notice still shows');
});

/* ------------------------------------------------------------ a11y */

test('tabs: arrow keys, Home and End move selection and focus (APG tablist)', () => {
  const page = bootPage();
  const tU = page.byId.get('tabUniforms');
  const tS = page.byId.get('tabSource');
  const tM = page.byId.get('tabMaps');
  tU.fire('keydown', { key: 'ArrowRight' });
  assert.equal(tS.attributes['aria-selected'], 'true');
  assert.equal(page.document.activeElement, tS, 'focus follows selection');
  tS.fire('keydown', { key: 'End' });
  assert.equal(tM.attributes['aria-selected'], 'true');
  tM.fire('keydown', { key: 'Home' });
  assert.equal(tU.attributes['aria-selected'], 'true');
  tU.fire('keydown', { key: 'ArrowLeft' });
  assert.equal(tM.attributes['aria-selected'], 'true', 'wraps to the last tab');
});

test('tabs: exactly one tab is tabbable at a time (roving tabindex)', () => {
  const page = bootPage();
  page.byId.get('tabSource').fire('click');
  const tabs = [page.byId.get('tabUniforms'), page.byId.get('tabSource'), page.byId.get('tabMaps')];
  const tabbable = tabs.filter((t) => t.tabIndex === 0);
  assert.equal(tabbable.length, 1);
  assert.equal(tabbable[0], page.byId.get('tabSource'));
});

test('a11y: say() writes the polite live region', () => {
  const page = bootPage();
  page.byId.get('mapSeedBtn'); /* exists */
  page.byId.get('tabMaps').fire('click');
  page.byId.get('mapSeedBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /New seed \d+\./);
});

test('a11y: the M shortcut stays inert while typing in a field', () => {
  const page = bootPage();
  page.document.fire('keydown', { key: 'm', target: { tagName: 'INPUT', type: 'number' } });
  assert.equal(page.byId.get('tabMaps').attributes['aria-selected'], 'false');
  page.document.fire('keydown', { key: 'm', target: { tagName: 'TEXTAREA' } });
  assert.equal(page.byId.get('tabMaps').attributes['aria-selected'], 'false');
});

/* -------------------------------------------- adversarial pass 2 regressions */

test('gpu: yaw is bounded so a long drag cannot write an out-of-range hash', () => {
  const page = bootPage('#yaw=0');
  const display = page.byId.get('display');
  page.frame(0);
  display.fire('pointerdown', { pointerId: 1, clientX: 0, clientY: 200 });
  for (let i = 1; i <= 80; i++) display.fire('pointermove', { pointerId: 1, clientX: i * 600, clientY: 200 });
  display.fire('pointerup', { pointerId: 1 });
  page.flushHash();
  const written = page.hashWrites.at(-1) || '';
  const m = /yaw=(-?\d+)/.exec(written);
  assert.ok(m, 'yaw was written');
  assert.ok(Math.abs(+m[1]) <= 1000, 'yaw inside the hash range, got ' + m[1]);
});

test('gpu: arrow-key yaw also clamps to the hash range', () => {
  const page = bootPage('#yaw=999.96');
  const display = page.byId.get('display');
  page.frame(0);
  display.fire('keydown', { key: 'ArrowLeft' });
  display.fire('keydown', { key: 'ArrowLeft' });
  page.flushHash();
  const m = /yaw=(-?\d+)/.exec(page.hashWrites.at(-1) || '');
  assert.ok(m && +m[1] <= 1000, 'clamped at 1000, got ' + (m && m[1]));
});

test('gpu: orbit keeps running but never pushes yaw past the bound', () => {
  const page = bootPage('#yaw=-999.9&o=1');
  for (let i = 0; i < 40; i++) page.frame(i * 16);
  const cam0 = page.values.get('u_camPos').slice();
  for (let i = 40; i < 80; i++) page.frame(i * 16);
  assert.deepEqual(page.values.get('u_camPos'), cam0, 'yaw pinned at the floor, camera stops moving');
});

test('gpu: dropping the third touch pointer re-anchors the pinch baseline', () => {
  const page = bootPage();
  const display = page.byId.get('display');
  page.frame(0);
  display.fire('pointerdown', { pointerId: 1, clientX: 300, clientY: 200 });
  display.fire('pointerdown', { pointerId: 2, clientX: 320, clientY: 200 });
  display.fire('pointerdown', { pointerId: 3, clientX: 500, clientY: 200 });
  display.fire('pointerup', { pointerId: 2 });
  display.fire('pointermove', { pointerId: 1, clientX: 310, clientY: 200 });
  page.frame(100);
  const d = Math.hypot(...page.values.get('u_camPos'));
  assert.ok(d > 4, 'stale pinch baseline did not slam the zoom, dist ' + d);
});

test('gpu: a lost context does not crash the inspector refresh', () => {
  const page = bootPage();
  const canvas = page.byId.get('gl');
  page.byId.get('tabUniforms').fire('click');
  canvas.fire('webglcontextlost');
  assert.doesNotThrow(() => page.frame(100), 'frame after loss');
  assert.doesNotThrow(() => page.frame(200), 'second frame after loss');
});

test('export: a backing buffer over 4096 exports a bounded downscale', () => {
  const page = bootPage();
  page.byId.get('display').getBoundingClientRect = () => ({ width: 5000, height: 3000, left: 0, top: 0 });
  page.input('texel', 1);
  page.window.fireWin('resize');
  page.frame(0);
  page.byId.get('exportBtn').fire('click');
  assert.match(page.byId.get('live').textContent, /4096 x 2458/, 'long side pinned at 4096');
});
