import * as T from 'three';

// Shared, unbranded geometry keeps a flight visible during loads and outages.
// aircraftInstance scales it to the scheduled type's dimensions.
export function standIn() {
  const body = new T.Group();
  const material = new T.MeshStandardMaterial({
    color: 0xc4cbd0,
    roughness: 0.7,
  });
  const cylinder = new T.Mesh(new T.CapsuleGeometry(2, 34, 4, 10), material);
  cylinder.rotation.z = Math.PI / 2;
  cylinder.position.y = 3;
  body.add(cylinder);
  for (const side of [-1, 1]) {
    for (const [x, span, chord] of [
      [-1, 17, 4],
      [-16, 6, 2],
    ] as const) {
      const wing = new T.Mesh(new T.BoxGeometry(chord, 0.4, span), material);
      wing.position.set(x, 2.8, (side * span) / 2);
      wing.rotation.y = -side * 0.33;
      body.add(wing);
    }
  }
  const fin = new T.Mesh(new T.BoxGeometry(3.8, 6, 0.4), material);
  fin.position.set(-16, 6, 0);
  fin.rotation.z = 0.34;
  body.add(fin);
  return body;
}
