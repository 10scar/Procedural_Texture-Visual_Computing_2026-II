// Loads the jaguar model, stands it upright and computes smooth normals, and
// measures its UV islands so spots come out the same size on all of them.

const JAGUAR_OBJ = 'assets/models/Jaguar.obj';
const JAGUAR_TEXTURE = 'assets/models/Jaguar_BaseColor.png';

// Returns { geometry, setSmooth(on) }.
async function loadJaguar() {
  // normalize: true centers the model and scales it to fit a 200-unit box.
  // The loader already flips V (1 - v), so the UVs are used as they come.
  // fileType is required: without it, p5 2.3.1 throws when given options.
  const geometry = await loadModel(JAGUAR_OBJ, { normalize: true, fileType: '.obj' });

  // The OBJ is Y-up with the body along Z, head toward +Z. p5's Y points
  // down, so rotate it: the body goes along X (head to the right) and up
  // becomes -Y. This is a pure rotation, so the triangles keep their winding.
  for (const v of geometry.vertices) v.set(v.z, -v.y, v.x);
  for (const n of geometry.vertexNormals) n.set(n.z, -n.y, n.x);

  // The model is low-poly and its normals are flat: one per face corner.
  const flat = geometry.vertexNormals.map((n) => n.copy());
  const smooth = smoothNormals(geometry.vertices, flat);

  return {
    geometry,
    // Switch between smooth and faceted shading.
    setSmooth(on) {
      geometry.vertexNormals = on ? smooth : flat;
      geometry.dirtyFlags.vertexNormals = true; // makes p5 upload the buffer again
    },
  };
}

// Average the normals of all vertices that share a position.
//
// The loader keeps one vertex per position/UV/normal combination, so a corner
// of the mesh is several vertices at the same place, one for each face around
// it. They are not welded (as computeNormals(SMOOTH) would do), because each
// keeps its own UV: only their normals are replaced by the common average.
function smoothNormals(vertices, normals) {
  const key = (v) => `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;

  const sums = new Map();
  vertices.forEach((v, i) => {
    const k = key(v);
    if (!sums.has(k)) sums.set(k, createVector(0, 0, 0));
    sums.get(k).add(normals[i]);
  });

  return vertices.map((v, i) => {
    const sum = sums.get(key(v));
    return sum.magSq() > 0 ? sum.copy().normalize() : normals[i].copy();
  });
}

// --- Even spot size ------------------------------------------------------------
//
// The pattern is laid out in UV space, so a spot covers about the same number
// of texels everywhere. But the UV islands don't all have the same texel
// density: the tail packs about 1.5 times more texels per unit of length than
// the body, so its spots come out a third smaller. Each island gets its own
// scale for the field lookup, which matches its density to the largest
// island's. Island borders are already seams in the texture, so scaling each
// island differently adds no new seams.

// Returns { index, scales, image, at(u, v) }:
//   index     the island of each texel of a size x size map of the UVs
//             (Uint16Array). Texels between islands take the nearest island,
//             so filtering never mixes two islands on the model.
//   scales    the field-lookup scale of each island (Float32Array), rounded to
//             what the image stores, so the CPU and the shader agree exactly
//   image     p5.Image with scale * 128 as gray, for the shader (so that a
//             scale of 1, the largest island's, is stored exactly)
//   at(u, v)  the scale at a point of the UV map
function patternScaleMap(geometry, size) {
  const { vertices, faces } = geometry;
  // The OBJ loader stores uvs as [u, v] pairs, p5's own shapes as one flat
  // list: make it flat.
  const uvs = geometry.uvs.flat();

  // Islands. Vertices of one face are in the same island, and so are
  // vertices with the same UV (the loader splits a corner into one vertex per
  // normal, and the mirrored halves share their UVs).
  const parent = new Int32Array(vertices.length).map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const join = (i, j) => { parent[find(i)] = find(j); };
  const byUV = new Map();
  for (let i = 0; i < vertices.length; i++) {
    const key = `${uvs[2 * i].toFixed(5)},${uvs[2 * i + 1].toFixed(5)}`;
    if (byUV.has(key)) join(i, byUV.get(key));
    else byUV.set(key, i);
  }
  for (const [a, b, c] of faces) { join(a, b); join(a, c); }

  // Number the islands, and add up the area of each in the model and in UV.
  const number = new Map(); // root vertex -> island
  const worldArea = [], uvArea = [];
  const faceIsland = faces.map(([a, b, c]) => {
    const root = find(a);
    if (!number.has(root)) { number.set(root, number.size); worldArea.push(0); uvArea.push(0); }
    const island = number.get(root);

    const p = vertices[a], q = vertices[b], r = vertices[c];
    const e1 = [q.x - p.x, q.y - p.y, q.z - p.z], e2 = [r.x - p.x, r.y - p.y, r.z - p.z];
    worldArea[island] += Math.hypot(
      e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
    const du1 = uvs[2 * b] - uvs[2 * a], dv1 = uvs[2 * b + 1] - uvs[2 * a + 1];
    const du2 = uvs[2 * c] - uvs[2 * a], dv2 = uvs[2 * c + 1] - uvs[2 * a + 1];
    uvArea[island] += Math.abs(du1 * dv2 - dv1 * du2) / 2;
    return island;
  });

  // Texel density (texels per unit of length) of each island, relative to the
  // largest one. A denser island needs a smaller lookup scale.
  const count = number.size;
  const density = worldArea.map((w, i) => (w > 0 ? Math.sqrt(uvArea[i] / w) : 0));
  const largest = worldArea.indexOf(Math.max(...worldArea));
  const bytes = new Uint8Array(count);
  const scales = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let s = density[i] > 0 ? density[largest] / density[i] : 1;
    bytes[i] = Math.min(Math.max(Math.round(s * 128), 32), 255); // 0.25 to 2
    scales[i] = bytes[i] / 128;
  }

  // Rasterize the islands into the map: a texel belongs to a face if its
  // center is inside it. 0 means no island yet, so islands are stored + 1.
  const n = size * size;
  const index = new Uint16Array(n);
  faces.forEach(([a, b, c], f) => {
    const x = [uvs[2 * a] * size, uvs[2 * b] * size, uvs[2 * c] * size];
    const y = [uvs[2 * a + 1] * size, uvs[2 * b + 1] * size, uvs[2 * c + 1] * size];
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (y[1] - y[0]) * (x[2] - x[0]);
    if (area === 0) return;
    const x0 = Math.max(Math.floor(Math.min(...x)), 0), x1 = Math.min(Math.ceil(Math.max(...x)), size - 1);
    const y0 = Math.max(Math.floor(Math.min(...y)), 0), y1 = Math.min(Math.ceil(Math.max(...y)), size - 1);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5, cy = py + 0.5;
        // Signed areas against each edge; all the same sign as the face's
        // (or zero) means inside.
        const w0 = (x[2] - x[1]) * (cy - y[1]) - (y[2] - y[1]) * (cx - x[1]);
        const w1 = (x[0] - x[2]) * (cy - y[2]) - (y[0] - y[2]) * (cx - x[2]);
        const w2 = (x[1] - x[0]) * (cy - y[0]) - (y[1] - y[0]) * (cx - x[0]);
        if (area > 0 ? (w0 >= 0 && w1 >= 0 && w2 >= 0) : (w0 <= 0 && w1 <= 0 && w2 <= 0)) {
          index[py * size + px] = faceIsland[f] + 1;
        }
      }
    }
  });

  // Give every empty texel the island nearest to it (breadth-first from all
  // the islands at once).
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) if (index[i]) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++], x = i % size;
    const next = [x > 0 ? i - 1 : -1, x < size - 1 ? i + 1 : -1, i - size, i + size];
    for (const j of next) {
      if (j >= 0 && j < n && !index[j]) { index[j] = index[i]; queue[tail++] = j; }
    }
  }
  for (let i = 0; i < n; i++) index[i] = index[i] ? index[i] - 1 : largest;

  const image = createImage(size, size);
  image.loadPixels();
  for (let i = 0; i < n; i++) {
    const v = bytes[index[i]];
    image.pixels.set([v, v, v, 255], i * 4);
  }
  image.updatePixels();

  return {
    index,
    scales,
    image,
    at(u, v) {
      const x = Math.min(Math.max(Math.floor(u * size), 0), size - 1);
      const y = Math.min(Math.max(Math.floor(v * size), 0), size - 1);
      return scales[index[y * size + x]];
    },
  };
}
