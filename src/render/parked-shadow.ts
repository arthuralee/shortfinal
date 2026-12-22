import * as T from 'three';

// Read the tire contact patches after the model has been scaled to its actual type.
// The same template can have a different wheelbase on another stand.
function wheelContacts(model: T.Group) {
  const gear = model.getObjectByName('landing-gear');
  if (!gear) return [];
  gear.updateWorldMatrix(true, true);
  const patches: T.Box3[] = [];
  const point = new T.Vector3();
  gear.traverse((part) => {
    if (!(part instanceof T.Mesh)) return;
    const positions = part.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(part.matrixWorld);
      if (point.y > 0.08) continue;
      const patch = patches.find((box) => box.distanceToPoint(point) < 0.85);
      if (patch) patch.expandByPoint(point);
      else patches.push(new T.Box3(point.clone(), point.clone()));
    }
  });
  return patches;
}

export function parkedShadow(
  model: T.Group,
  dimensions: { length: number; wingspan: number },
  plane: T.PlaneGeometry,
  material: T.MeshBasicMaterial,
) {
  const contacts = wheelContacts(model);
  const { length, wingspan } = dimensions;
  const shadow = new T.InstancedMesh(plane, material, 3 + contacts.length);
  const matrix = new T.Matrix4();
  let index = 0;
  function patch(
    x: number,
    z: number,
    width: number,
    depth: number,
    angle = 0,
  ) {
    matrix.makeRotationY(angle).scale(new T.Vector3(width, 1, depth));
    matrix.setPosition(x, 0.075, z);
    shadow.setMatrixAt(index++, matrix);
  }
  patch(0.05 * length, 0, length * 1.32, wingspan * 0.34);
  for (const side of [-1, 1])
    patch(
      -length * 0.045,
      side * wingspan * 0.2,
      length * 0.29,
      wingspan * 0.73,
      -side * 0.41,
    );
  for (const box of contacts) {
    const { x, z } = box.getCenter(new T.Vector3());
    patch(x, z, 2.2 + box.max.x - box.min.x, 1.6 + box.max.z - box.min.z);
  }
  shadow.renderOrder = 2;
  return shadow;
}
