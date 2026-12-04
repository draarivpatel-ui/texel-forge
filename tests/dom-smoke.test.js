const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const htmlPath = path.join(root, 'index.html');
const readmePath = path.join(root, 'README.md');
const html = fs.readFileSync(htmlPath, 'utf8');
const readme = fs.readFileSync(readmePath, 'utf8');
const css = html;

test('index.html starts with DOCTYPE and sets lang="en"', () => {
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<html[^>]+lang="en"/i);
});

test('head includes charset, viewport, title, and description meta', () => {
  assert.match(html, /<meta\s+charset="utf-8"/i);
  assert.match(html, /<meta\s+name="viewport"[^>]+width=device-width/i);
  assert.match(html, /<title>[^<]{10,}<\/title>/i);
  assert.match(html, /<meta\s+name="description"[^>]+content="[^"]{30,}"/i);
});

test('head includes complete OpenGraph and Twitter meta tags plus inline SVG favicon', () => {
  assert.match(html, /<meta\s+property="og:title"[^>]+content="[^"]+"/i);
  assert.match(html, /<meta\s+property="og:description"[^>]+content="[^"]+"/i);
  assert.match(html, /<meta\s+property="og:type"[^>]+content="website"/i);
  assert.match(html, /<meta\s+property="og:url"[^>]+content="https:\/\/aariv\.xyz\/texel-forge\/"/i);
  assert.match(html, /<meta\s+name="twitter:card"[^>]+content="summary_large_image"/i);
  assert.match(html, /<link\s+rel="icon"[^>]+href="data:image\/svg\+xml/i);
});

test('skip-link targets matching main landmark id and noscript fallback is present', () => {
  assert.match(html, /<a\s+class="[^"]*skip-link[^"]*"\s+href="#main-content">Skip to main content<\/a>/);
  assert.match(html, /<main[^>]+id="main-content"/);
  assert.match(html, /<noscript>[\s\S]+?<\/noscript>/i);
});

test('document has exactly one h1 and follows logical heading hierarchy', () => {
  const h1s = html.match(/<h1\b/gi) || [];
  assert.strictEqual(h1s.length, 1, `Expected 1 <h1>, found ${h1s.length}`);
  const headings = [...html.matchAll(/<h([1-6])\b/gi)].map(m => Number(m[1]));
  assert.strictEqual(headings[0], 1, 'First heading must be h1');
  for (let i = 1; i < headings.length; i++) {
    assert.ok(headings[i] - headings[i - 1] <= 1, `Heading jumped from h${headings[i - 1]} to h${headings[i]}`);
  }
});

test('all DOM id attributes in index.html are unique', () => {
  const htmlWithoutScripts = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  const ids = [...htmlWithoutScripts.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.ok(ids.length >= 5, 'Expected at least 5 id attributes in DOM');
  const seen = new Set();
  for (const id of ids) {
    assert.ok(!seen.has(id), `Duplicate DOM id found: ${id}`);
    seen.add(id);
  }
});

test('CSS includes overflow-x clip, focus-visible ring, prefers-reduced-motion, and tabular-nums', () => {
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
});

test('repository contains zero em-dashes, en-dashes, emojis, or personal contact leaks', () => {
  const dashRegex = /[\u2013\u2014]/;
  const emojiRegex = /[\u{1F300}-\u{1FAFF}]/u;
  assert.ok(!dashRegex.test(html), 'index.html contains an en-dash or em-dash');
  assert.ok(!dashRegex.test(readme), 'README.md contains an en-dash or em-dash');
  assert.ok(!emojiRegex.test(html), 'index.html contains an emoji');
  assert.ok(!emojiRegex.test(readme), 'README.md contains an emoji');
  assert.ok(!/[a-z0-9._%+-]+@gmail\.com/i.test(html + readme), 'Personal email leaked');
});

test('WebGL 2 signed-distance raymarcher, ordered dithering, uniform inspector, and PNG exporter exist', () => {
  for (const id of ['fps', 'res', 'resetBtn', 'exportBtn', 'geoKeys', 'ditherKeys', 'texelOut', 'texel', 'palKeys', 'animate', 'orbit', 'display', 'gl', 'chipGeo', 'chipMode', 'tabUniforms', 'tabSource', 'uniformHost', 'sourceView']) {
    assert.ok(html.includes(`id="${id}"`), `Missing DOM id ${id}`);
  }
  assert.match(html, /webgl2/i);
});

test('self-hosted fonts and shader source view are bundled locally', () => {
  assert.ok(fs.existsSync(path.join(root, 'fonts/barlow-500.woff2')));
  assert.ok(fs.existsSync(path.join(root, 'fonts/jetbrains-mono-400.woff2')));
  assert.match(html, /toDataURL\(['"]image\/png['"]\)|toBlob/);
});

test('a Content-Security-Policy meta locks the page to self plus inline code', () => {
  const m = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  assert.ok(m, 'CSP meta present');
  const csp = m[1];
  for (const directive of [
    /default-src 'self'/,
    /script-src 'self' 'unsafe-inline'/,
    /object-src 'none'/,
    /base-uri 'none'/,
    /form-action 'none'/,
    /connect-src 'self'/
  ]) {
    assert.ok(directive.test(csp), 'CSP contains ' + directive);
  }
});

test('styles declare no smooth scrolling anywhere', () => {
  assert.ok(!/scroll-behavior:\s*smooth/i.test(css), 'scroll-behavior smooth is banned');
});

test('no inline event handler attributes or remote resource references exist', () => {
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  assert.ok(!/\son(click|keydown|keyup|input|change|load|error|pointer[a-z]*)="/i.test(body), 'inline handler attribute');
  const remote = body.match(/(src|href)\s*=\s*"https?:\/\/[^"]+"/gi) || [];
  assert.deepEqual(remote, [], 'no remote src or href (og:url is a meta, not a fetch)');
});

test('every label "for" resolves to an existing id, and vice versa for controls', () => {
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const ids = new Set([...body.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of body.matchAll(/\sfor="([^"]+)"/g)) {
    assert.ok(ids.has(m[1]), 'label for "' + m[1] + '" has no target');
  }
});

test('every aria-controls and aria-describedby references a real id', () => {
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const ids = new Set([...body.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of body.matchAll(/aria-(controls|describedby|labelledby)="([^"]+)"/g)) {
    for (const ref of m[2].split(/\s+/)) {
      assert.ok(ids.has(ref), m[1] + '="' + m[2] + '" references missing id "' + ref + '"');
    }
  }
});

test('the tablist wiring is complete: four tabs, four panels, roles match', () => {
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*id="([^"]+)"/g)].map((m) => m[1]);
  const panels = [...html.matchAll(/<div[^>]*role="tabpanel"[^>]*id="([^"]+)"|<div[^>]*id="([^"]+)"[^>]*role="tabpanel"/g)].map((m) => m[1] || m[2]);
  assert.equal(tabs.length, 4);
  assert.equal(panels.length, 4);
  assert.match(html, /role="tablist"/);
  for (const panel of panels) {
    const tab = tabs.find((t) => html.includes(`aria-controls="${panel}"`));
    assert.ok(tab, 'panel ' + panel + ' is controlled by a tab');
  }
});

test('every button in the markup declares type="button" so none submit', () => {
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
  const buttons = body.match(/<button\b[^>]*>/g) || [];
  assert.ok(buttons.length > 0);
  for (const b of buttons) assert.match(b, /type="button"/, 'button missing type: ' + b);
});

test('the live region and alert region exist with the right politeness', () => {
  assert.match(html, /role="status"[^>]*aria-live="polite"/);
  assert.match(html, /role="alert"/);
});

test('the display viewport is keyboard focusable and touch-action is contained', () => {
  assert.match(html, /<div class="display" id="display" tabindex="0"/);
  assert.match(css, /touch-action:\s*none/);
});

test('map panel has a labelled canvas for every material map', () => {
  for (const id of ['mapHeight', 'mapNormal', 'mapAo', 'mapRough', 'mapLit']) {
    assert.ok(html.includes(`id="${id}"`), 'missing ' + id);
  }
});

test('the viewport aria-label documents every keyboard op including M', () => {
  const m = html.match(/id="display"[^>]*aria-label="([^"]+)"/);
  assert.ok(m, 'viewport labelled');
  assert.match(m[1], /Arrow keys orbit/i);
  assert.match(m[1], /M opens the material maps/i);
});

test('the local modules are the only script srcs and load ahead of the inline app', () => {
  const srcs = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['js/texel-maps.js', 'js/dither-lab.js']);
  assert.ok(fs.existsSync(path.join(root, 'js/dither-lab.js')));
});

test('the M shortcut is scoped inside a helper that checks the focus target', () => {
  const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.match(inline, /mInScope/);
  assert.match(inline, /display\.contains|t === display/);
});

test('reduced-motion support is intentional rather than a global transition kill', () => {
  assert.ok(!/\*\s*,\s*\*::before,\s*\*::after\s*\{\s*transition-duration:\s*0\.01ms/.test(css), 'global 0.01ms transition kill is still present');
  assert.match(css, /\.btn, \.tab, \.key, \.switch \.slot, \.switch \.slot::after, \.drag-hint, \.display, \.lab-cell\s*\{\s*transition:\s*none\s*!important;\s*\}/);
});

