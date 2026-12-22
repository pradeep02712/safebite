// Small modelling kit: seeded randomness, food pieces, vessels, a pile that settles, and a studio light.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
export { THREE };
export const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function dice(seed) {
  let s = (seed * 7919 + 13) % 2147483647;
  const next = () => ((s = (s * 16807 + 11) % 2147483647) / 2147483647);
  next(); next();
  return Object.assign(next, { between: (a, b) => a + (b - a) * next(), pick: (list) => list[Math.floor(next() * list.length)] });
}
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const ease = (t) => t * t * (3 - 2 * t);
export function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), u = ease(x - X), v = ease(y - Y), w = ease(z - Z);
  let sum = 0;
  for (let i = 0; i < 8; i++) { const a = i & 1, b = (i >> 1) & 1, c = i >> 2; sum += hash(X + a, Y + b, Z + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w); }
  return sum * 2 - 1;
}
export const fbm = (x, y, z) => noise(x, y, z) * 0.6 + noise(x * 2.1, y * 2.1, z * 2.1) * 0.28 + noise(x * 4.3, y * 4.3, z * 4.3) * 0.12;
const lin = (c) => new THREE.Color(c);

/** Fine grain that no food is without: small bumps and small changes of shade. */
const grain = (a) => 0.6 * noise(a.x * 26 + 7, a.y * 26, a.z * 26) + 0.4 * noise(a.x * 57, a.y * 57 + 3, a.z * 57);
/** Moves each vertex along its normal, and colours it. */
export function shape(geometry, push, colour) {
  let g = geometry.clone(); g.deleteAttribute("uv"); g = mergeVertices(g, 1e-4); g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const a = V().fromBufferAttribute(p, i), m = V().fromBufferAttribute(n, i), fine = grain(a), d = (push ? push(a, m) : 0) + (colour ? 0.007 * fine : 0);
    if (colour) lin(colour(a, m)).multiplyScalar(1 + 0.26 * fine).toArray(c, i * 3);
    p.setXYZ(i, a.x + m.x * d, a.y + m.y * d, a.z + m.z * d);
  }
  g.computeVertexNormals(); if (colour) g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return g;
}
export function tint(g, colour) { g = g.index ? g : mergeVertices(g); g.deleteAttribute("uv"); const c = lin(colour), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute("color", new THREE.BufferAttribute(a, 3)); return g; }
export const mix = (a, b, t) => "#" + lin(a).lerp(lin(b), Math.min(1, Math.max(0, t))).getHexString();
export const mat = (o = {}) => new THREE.MeshPhysicalMaterial({ vertexColors: !o.color, roughness: 0.5, ...o });
export const place = (g, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => g.clone().applyMatrix4(new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), typeof s === "number" ? V(s, s, s) : V(...s)));
const rgba = (g) => { const c = g.attributes.color; if (c && c.itemSize === 3) { const a = new Float32Array(c.count * 4); for (let i = 0; i < c.count; i++) a.set([c.getX(i), c.getY(i), c.getZ(i), 1], i * 4); g.setAttribute("color", new THREE.BufferAttribute(a, 4)); } return g; };
export const mesh = (list, material) => new THREE.Mesh(Array.isArray(list) || list.isBufferGeometry ? rgba(merge(list)) : list, material);
const merge = (list) => (Array.isArray(list) ? mergeGeometries(list.map((g) => { g = g.index ? g : mergeVertices(g); g = g.clone(); for (const k of Object.keys(g.attributes)) if (!["position", "normal", "color"].includes(k)) g.deleteAttribute(k); if (g.attributes.color?.itemSize === 4) { const c = g.attributes.color, a = new Float32Array(c.count * 3); for (let i = 0; i < c.count; i++) a.set([c.getX(i), c.getY(i), c.getZ(i)], i * 3); g.setAttribute("color", new THREE.BufferAttribute(a, 3)); } return g; })) : list.clone());
export const blob = (r = 1, detail = 24) => new THREE.SphereGeometry(r, detail * 2, detail);
export const box = (w, h, d, r = 0.05) => new RoundedBoxGeometry(w, h, d, 4, r);

/** A tube through points whose thickness changes along the way: prawns, cashews, chillies, limbs. */
export function limb(points, radius, { along = 60, around = 20, squash = 1, colour } = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => V(...p))), frames = curve.computeFrenetFrames(along, false), pos = [], idx = [], col = [];
  for (let i = 0; i <= along; i++) { const t = i / along, c = curve.getPointAt(t), r = radius(t); for (let j = 0; j < around; j++) { const a = (j / around) * Math.PI * 2, v = c.clone().addScaledVector(frames.normals[i], Math.cos(a) * r).addScaledVector(frames.binormals[i], Math.sin(a) * r * squash); pos.push(v.x, v.y, v.z); if (colour) lin(colour(t, a)).multiplyScalar(1 + 0.22 * grain(v)).toArray(col, col.length); } }
  for (let i = 0; i < along; i++) for (let j = 0; j < around; j++) { const a = i * around + j, b = i * around + ((j + 1) % around); idx.push(a, b, a + around, b, b + around, a + around); }
  for (const [i, t] of [[0, 0], [along, 1]]) { const c = curve.getPointAt(t), k = pos.length / 3; pos.push(c.x, c.y, c.z); if (colour) lin(colour(t, 0)).toArray(col, col.length); for (let j = 0; j < around; j++) { const a = i * around + j, b = i * around + ((j + 1) % around); idx.push(...(i === 0 ? [k, b, a] : [k, a, b])); } }
  const g = new THREE.BufferGeometry(); g.setIndex(idx); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); if (colour) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
/** A round vessel from its outline, optionally with a hammered or uneven surface. */
export function turned(outline, { around = 160, dent, smooth = 6 } = {}) {
  // Bottom first, or the surface faces inwards and light passes through it
  if (outline[0][1] > outline.at(-1)[1]) outline = [...outline].reverse();
  const curve = new THREE.CatmullRomCurve3(outline.map(([r, y]) => V(r, y, 0)), false, "centripetal"), pts = curve.getPoints(outline.length * smooth);
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), around);
  return dent ? shape(g, (p) => dent(p)) : (g.deleteAttribute("uv"), g);
}
/** Overlapping round dents, as a hammer leaves. */
export function hammered(size, depth, seed = 1) { return (p) => { const x = p.x / size, z = p.z / size, X = Math.floor(x), Z = Math.floor(z); let best = 9; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const cx = X + i + hash(X + i, Z + j, seed), cz = Z + j + hash(X + i, Z + j, seed + 7); best = Math.min(best, Math.hypot(x - cx, z - cz)); } return -depth * (1 - Math.min(1, best) ** 2); }; }

/** Drops round things into a bowl one by one, each resting on what is below it. */
export function settle(count, r, floor, radius, seed, { tries = 14, start = [] } = {}) {
  const d = dice(seed), done = [...start], out = [];
  for (let i = 0; i < count; i++) {
    const size = typeof r === "function" ? r(i) : r; let best;
    for (let t = 0; t < tries; t++) {
      const a = d() * Math.PI * 2, q = (radius - size) * Math.sqrt(d()), x = Math.cos(a) * q, z = Math.sin(a) * q; let y = floor(x, z) + size;
      for (const o of done) { const h = (o.x - x) ** 2 + (o.z - z) ** 2, R = (o.r + size) * 0.9; if (h < R * R) y = Math.max(y, o.y + Math.sqrt(R * R - h)); }
      if (!best || y < best.y) best = { x, y, z, r: size };
    }
    done.push(best); out.push(Object.assign(best, { rx: d() * 6.3, ry: d() * 6.3, rz: d() * 6.3, roll: d() }));
  }
  return out;
}

// Pieces of food, each about one unit across
export const FOODS = {
  peanut: (s = 1) => shape(limb([[-0.62, 0, 0], [-0.2, 0.05, 0], [0.2, 0.02, 0], [0.62, 0, 0]], (t) => 0.02 + 0.33 * Math.sqrt(Math.max(0, Math.sin(Math.PI * t))) * (1 - 0.3 * Math.exp(-(((t - 0.5) / 0.13) ** 2))), { along: 90, around: 48 }), (p) => 0.022 * Math.abs(Math.sin(p.x * 15 + s)) * Math.abs(Math.sin(Math.atan2(p.z, p.y) * 5)) + 0.012 * fbm(p.x * 6 + s, p.y * 6, p.z * 6), (p) => mix("#e2b272", "#a96c33", 0.45 + 0.5 * Math.abs(Math.sin(p.x * 15 + s)) * 0.6 + 0.5 * fbm(p.x * 4 + s, p.y * 5, p.z * 5))),
  almond: (s = 1) => shape(blob(0.5, 28), (p) => 0.016 * Math.sin(Math.atan2(p.z, p.y) * 22 + fbm(p.x * 3 + s, 0, 0) * 5), (p) => mix("#9a5220", "#6b3212", 0.5 + 0.5 * Math.sin(Math.atan2(p.z, p.y) * 22 + s))).applyMatrix4(new THREE.Matrix4().makeScale(1.15, 0.5, 0.72)),
  cashew: (s = 1) => limb([[-0.5, -0.18, 0], [-0.28, 0.18, 0], [0.08, 0.28, 0], [0.42, 0.1, 0], [0.5, -0.2, 0]], (t) => 0.025 + (0.2 - 0.05 * t) * Math.sqrt(Math.max(0, Math.sin(Math.PI * Math.min(1, t * 0.98 + 0.01)))), { colour: (t, a) => mix("#f3dcae", "#d9ad6c", 0.35 + 0.35 * Math.sin(a) + 0.2 * noise(t * 8 + s, a, 0)) }),
  bean: (s = 1, c = ["#a9c64e", "#7e9d2c"]) => shape(blob(0.5, 20), (p) => (p.y > 0 ? -0.09 * Math.exp(-(p.x * p.x) * 14 - p.z * p.z * 40) : 0), (p) => mix(c[0], c[1], 0.45 + fbm(p.x * 2.4 + s, p.y * 2.4, p.z * 2.4) + (p.y > 0.4 && Math.abs(p.z) < 0.09 ? 0.5 : 0))).applyMatrix4(new THREE.Matrix4().makeScale(1.12, 0.86, 0.86)),
  paneer: (s = 1, c = ["#fff6e0", "#edd3a0"]) => shape(new RoundedBoxGeometry(1, 0.78, 0.95, 7, 0.1), (p) => 0.03 * fbm(p.x * 4 + s, p.y * 4, p.z * 4), (p) => mix(c[0], c[1], 0.35 + 0.8 * fbm(p.x * 3 + s, p.y * 3, p.z * 3))),
  bun: (s = 1) => shape(blob(0.62, 36), (p) => 0.02 * fbm(p.x * 3 + s, p.y * 3, p.z * 3), (p) => mix("#f8dfa8", p.y > 0.42 ? "#b8691f" : "#e0a04a", (p.y + 0.05) * 1.5 + 0.35 * fbm(p.x * 3 + s, p.y * 3, p.z * 3))).applyMatrix4(new THREE.Matrix4().makeScale(1, 0.78, 1)),
  wheat: (s = 1) => shape(blob(0.5, 14), null, (p) => mix("#e6b45e", "#b57a28", 0.5 + (Math.abs(p.z) < 0.07 ? 0.5 : 0) + 0.4 * noise(p.x * 4 + s, p.y * 4, 0))).applyMatrix4(new THREE.Matrix4().makeScale(1, 0.44, 0.48)),
  rice: () => limb([[-0.5, 0, 0], [0, 0.05, 0], [0.5, 0, 0]], (t) => 0.012 + 0.074 * Math.sqrt(Math.sin(Math.PI * Math.min(0.99, Math.max(0.01, t)))), { along: 10, around: 8 }),
  prawn: (s = 1) => {
    const path = [[0.52, 0.34, 0], [0.12, 0.55, 0], [-0.38, 0.34, 0], [-0.5, -0.12, 0], [-0.18, -0.48, 0], [0.24, -0.44, 0]];
    const body = limb(path, (t) => (0.235 - 0.13 * t) * Math.min(1, Math.sqrt(t * 14 + 0.1)) * (1 + 0.075 * Math.abs(Math.sin(t * Math.PI * 7))), { along: 130, around: 30, squash: 0.85, colour: (t, a) => mix("#ffb287", "#d8380f", 0.25 + 0.75 * Math.pow(Math.abs(Math.cos(t * Math.PI * 7)), 5) + 0.35 * -Math.cos(a) + 0.12 * noise(t * 20 + s, a, 1)) });
    const fins = [-0.5, 0, 0.5].map((a) => tint(place(blob(0.5, 12), 0.42 + 0.02 * Math.abs(a), -0.42 + a * 0.24, a * 0.1, 0, 0, a * 0.8 + 0.05, [0.46, 0.05, 0.2]), "#e8481c"));
    return mesh([body, ...fins]).geometry;
  },
  coriander: (s = 1) => { const f = new THREE.Shape(); for (let i = 0; i <= 60; i++) { const a = (i / 60) * Math.PI * 2, r = 0.5 * (0.62 + 0.3 * Math.abs(Math.cos(a * 1.5)) + 0.08 * Math.cos(a * 15)); f[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r); } const g = mergeVertices(new THREE.ExtrudeGeometry(f, { depth: 0.02, bevelEnabled: false, curveSegments: 4 })); g.rotateX(-Math.PI / 2); return shape(g, null, (p) => mix("#4f9a2c", "#2f6d1c", 0.5 + noise(p.x * 5 + s, 0, p.z * 5))).applyMatrix4(new THREE.Matrix4().makeRotationZ(0.15)); },
};
export function halfEgg() {
  const cut = (r, y) => { const g = new THREE.SphereGeometry(r, 56, 28, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); return g; };
  const white = mesh([tint(cut(0.5), "#fffdf8"), tint(place(new THREE.TorusGeometry(0.47, 0.034, 16, 72), 0, 0, 0, Math.PI / 2), "#fffdf8"), tint(place(new THREE.CylinderGeometry(0.475, 0.475, 0.05, 72), 0, 0.005, 0), "#fffdf8")], mat({ roughness: 0.32, clearcoat: 0.4, clearcoatRoughness: 0.3 }));
  const yolk = mesh(shape(blob(0.265, 28), (p) => 0.016 * fbm(p.x * 7, p.y * 7, p.z * 7), (p) => mix("#ffb21a", "#f08a00", 0.4 + fbm(p.x * 5, p.y * 5, p.z * 5))), mat({ roughness: 0.55 })); yolk.scale.y = 0.42; yolk.position.set(0.03, 0.015, 0);
  const g = new THREE.Group(); g.add(white, yolk); g.scale.set(1.24, 0.95, 0.95); return g;
}
/** Sauce, curd or gravy lying in a bowl. */
export function pool(radius, colour, { wave = 0.03, scale = 2, rise = 0.05, seed = 1, height } = {}) {
  const rings = 130, around = 260, pos = [], idx = [], col = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < around; j++) { const r = (i / rings) * radius, a = (j / around) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r; pos.push(x, (height ? height(x, z) : 0) + wave * fbm(x * scale + seed, 0, z * scale) + rise * (1 - (r / radius) ** 2) + 0.05 * Math.max(0, r / radius - 0.93) * 6, z); lin(colour(x, z)).multiplyScalar(1 + 0.2 * grain({ x, y: 0, z })).toArray(col, col.length); }
  for (let i = 0; i < rings; i++) for (let j = 0; j < around; j++) { const a = i * around + j, b = i * around + ((j + 1) % around); idx.push(a, b, a + around, b, b + around, a + around); }
  const out = new THREE.BufferGeometry(); out.setIndex(idx); out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); out.computeVertexNormals(); return out;
}

/** Soft boxes around the table, as in a food photographer's studio. */
export function studio({ key = 12, fill = 0.72, dir = [-0.55, 0.62, -0.56] } = {}) {
  const w = 1024, h = 512, data = new Float32Array(w * h * 4), K = V(...dir).normalize(), R = V(0.85, 0.35, 0.4).normalize(), B = V(0.35, 0.5, -0.8).normalize();
  const s = (d, c, a, b) => { const t = Math.min(1, Math.max(0, (d.dot(c) - a) / (b - a))); return ease(t); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + 0.5) / w - 0.5) * Math.PI * 2, th = ((y + 0.5) / h - 0.5) * Math.PI, d = V(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi));
    const k = key * s(d, K, 0.83, 0.9), r = 2.4 * s(d, R, 0.88, 0.94), b = 3 * s(d, B, 0.95, 0.975), up = fill * (0.42 + 0.58 * Math.max(0, d.y)) * (d.y < 0 ? 0.6 : 1), low = 1.7 * s(d, V(-0.25, -0.72, 0.62).normalize(), 0.45, 0.98), i = (y * w + x) * 4;
    data[i] = low + up * 1.0 + k * 1.0 + r * 0.85 + b; data[i + 1] = low * 0.95 + up * 0.98 + k * 0.955 + r * 0.92 + b; data[i + 2] = low * 0.88 + up * 0.97 + k * 0.87 + r * 1.08 + b; data[i + 3] = 1;
  }
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}
