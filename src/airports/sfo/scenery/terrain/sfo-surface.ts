// Procedural, repeatable high-frequency runway/apron microdetail. No image I/O.
// Apply to close-up pavement meshes, not the distant georeferenced orthophoto.
export function makeSfoSurfaceMaps(
  THREE,
  { type = 'asphalt', repeatsX = 1, repeatsY = 1 } = {},
) {
  const dim = 256,
    albedo = new Uint8Array(dim * dim * 4),
    normal = new Uint8Array(dim * dim * 4);
  const hash = (x, y) => {
    let v = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
  };
  const concrete = type === 'concrete';
  const height = (x, y) => {
    x = (x + dim) % dim;
    y = (y + dim) % dim;
    const h = hash(x, y),
      pebbles = h > 0.922 ? 0.55 + h * 0.43 : 0.42 + h * 0.06;
    return concrete ? 0.46 + (pebbles - 0.46) * 0.67 : pebbles;
  };
  const c = concrete ? [150, 147, 139] : [74, 75, 75];
  for (let y = 0; y < dim; y++)
    for (let x = 0; x < dim; x++) {
      const k = (y * dim + x) * 4,
        h = height(x, y),
        dr = (hash(x + 1937, y + 638) - 0.5) * 15;
      const grain = (h - 0.45) * (concrete ? 28 : 65) + dr;
      for (let z = 0; z < 3; z++)
        albedo[k + z] = Math.min(255, Math.max(0, Math.round(c[z] + grain)));
      albedo[k + 3] = 255;
      const nx = (height(x - 1, y) - height(x + 1, y)) * 0.72,
        ny = (height(x, y - 1) - height(x, y + 1)) * 0.72,
        d = Math.hypot(nx, ny, 1);
      normal[k] = Math.round((nx / d + 1) * 127.5);
      normal[k + 1] = Math.round((ny / d + 1) * 127.5);
      normal[k + 2] = Math.round((1 / d + 1) * 127.5);
      normal[k + 3] = 255;
    }
  function tex(data, colorSpace) {
    const tex = new THREE.DataTexture(data, dim, dim);
    tex.colorSpace = colorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatsX, repeatsY);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  }
  return {
    map: tex(albedo, THREE.SRGBColorSpace),
    normalMap: tex(normal, THREE.NoColorSpace),
    roughness: concrete ? 0.93 : 0.86,
  };
}
