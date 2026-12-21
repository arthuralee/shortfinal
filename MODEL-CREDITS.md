# Aircraft models

[amvlab 3d Aircraft Models](https://github.com/amvlab/aircraft-models) © amvlab contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the original project for the A350_nologo.glb, A320_nologo.glb, and B737_nologo.glb meshes and texture atlases. Short Final adapted them with meter scale, gear-height origins, adjusted UV atlas and material, and original simulated airline repaints. Brand marks depict the depicted carriers in an unaffiliated aviation game; no airline sponsorship is implied.

GLB 2.0 · +X nose · +Y up · minimum Y = 0 · meter units · built-in JPEG PBR base color. Original model geometry: landing gear is not separately animated; Y=0 is the minimum mesh extent.

The United 737 repaint uses an original 2304 × 1152 texture atlas, with United’s [fleet paint announcement](https://ir.united.com/news-releases/news-release-details/out-gold-blue-united-airlines-unveils-its-next-fleet-paint/) and [787 fleet reference](https://ir.united.com/static-files/cd2f4741-d665-4d3f-97f4-3ab1483cd738#page=25) as visual references, not copied textures or a claim about any specific tail.

The United 787-9 uses [original Blender geometry](public/models/equipment/united-b787.glb), dimensioned against [Boeing 787 Airport Planning §2.2.2](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_Rev_P.pdf#page=21). Evo Blue paint is original, using the user’s visual reference and the scheme announcement above. The wing, fuselage, control-surface detail, glazing, two individual fan nacelles and separate nose/main gear are modeled; the fuselage title is a conformal transparent atlas. The simulator hides deployed gear when above the gear envelope; the asset does not contain gear compression or articulation keyframes.

The debug workbench uses rendered views of these GLBs when WebGL is unavailable. After changing a bundled model or livery, run `npm ci` and `node scripts/build-aircraft-previews.mjs` to regenerate the preview sheets. Use `--missing` to render only absent sheets. The script uses `CHROMIUM_PATH`, system Chromium, or Playwright Chromium installed with `npx playwright install chromium`.
