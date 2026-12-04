# TexelForge Devpost Submission

## Tagline

A low-bit shader and texel workstation that raymarches 3D forms, quantizes them into hardware-inspired palettes, and audits the material maps it creates.

## Links

- Live demo: https://aariv.xyz/texel-forge/
- Source code: https://github.com/draarivpatel-ui/texel-forge
- Social preview image: https://aariv.xyz/texel-forge/texel_forge_demo.png

## Problem

Retro rendering often stops at a visual filter. TexelForge treats the look as a measurable pipeline: geometry, ordered dither, palette quantization, material-map synthesis, shareable state, export integrity, and calibration evidence all stay inspectable in one offline page.

## What it does

TexelForge raymarches five signed-distance-field scenes in WebGL 2 and renders them through Bayer or scanline ordered dithering into five low-bit palettes. The orbit camera, texel size, uniforms, geometry, palette, material controls, and open inspector tab are mirrored into a shareable URL hash.

The Maps tab synthesizes tileable height, normal, ambient-occlusion, and roughness maps for four procedural surface patterns, then lights and dithers a tiled preview through the same palette pipeline. The Calibration Lab compares every pattern against every dither method, models the threshold matrix and tone ramp, exports a digest-stamped brief as JSON, CSV, or Markdown, and detects tampering.

## Technical evidence

The repository documents 398 tests across eight files. Coverage includes deterministic synthesis, wrap-around normals, Bayer bit interleaving, palette purity, export digest parity, formula-safe CSV cells, hostile hash normalization, GPU uniform writes, print integrity, accessibility structure, repository hygiene, and the in-page 20-check self-test runner.

## 60-second judge demo script

1. Open the live demo. Drag to orbit, scroll to zoom, and switch one geometry, dither matrix, and palette so the low-bit rendering pipeline is obvious.
2. Open Uniforms. Change levels, spread, exposure, light angle, or brushed highlight and point out that every active shader uniform is read back and editable live.
3. Press `M` for Maps. Change the surface pattern, seed, bump strength, and occlusion radius while showing the height, normal, occlusion, roughness, and tiled lit preview.
4. Save the map atlas, then open Lab. Pick a comparator cell and show the brightness, PSNR, seam, normal, occlusion, roughness, and palette-purity evidence.
5. Open the threshold matrix and tone ramp, then run the 20 self-tests.
6. Finish with Verify then tamper: the digest-stamped brief verifies before tampering and fails after it. Export JSON, CSV, or Markdown and copy the share link to show exact state restoration.

## Machine-learning coding assistant disclosure

A machine-learning coding assistant helped draft implementation, test, documentation, and demonstration materials. The author directed the design, reviewed the result, and remains responsible for the submitted artifact and its correctness claims.
