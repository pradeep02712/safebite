import { THREE, blob, box, dice, fbm, limb, mat, mesh, mix, noise, place, shape, tint, turned } from "./kit.js";
// The town is a white paper model, so the rider, the food and the two doors carry all the colour
const C = { bronze: "#b8803f", plum: "#3a1446", scooter: "#5b2170", shirt: "#f2eef4", white: "#f7f5f8", paper: "#ebe8ee", shade: "#d3cedb", skin: "#a8683c" };
const clay = (o = {}) => mat({ roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4, ...o }), gloss = () => mat({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 });
const chrome = () => mat({ color: "#e6eaee", metalness: 1, roughness: 0.14 });
const b = (w, h, d, x, y, z, c, r = 0.05, rx = 0, ry = 0, rz = 0) => tint(place(box(w, h, d, r), x, y, z, rx, ry, rz), c);
const cyl = (r, h, x, y, z, c, rx = 0, rz = 0, r2 = r) => tint(place(new THREE.CylinderGeometry(r2, r, h, 40), x, y, z, rx, 0, rz), c);
const ball = (r, x, y, z, c, s = [1, 1, 1]) => tint(place(blob(1, 20), x, y, z, 0, 0, 0, s.map((k) => k * r)), c);
const tube = (pts, r, c, o = {}) => tint(limb(pts, typeof r === "function" ? r : () => r, { along: 36, around: 16, ...o }), c);
const group = (...m) => { const g = new THREE.Group(); g.add(...m); return g; };
/** A flat outline given some thickness, with soft edges. */
const slab = (pts, depth, c, bevel = 0.05) => { const f = new THREE.Shape(); f.moveTo(...pts[0]); f.splineThru(pts.slice(1).concat([pts[0]]).map((p) => new THREE.Vector2(...p))); const e = new THREE.ExtrudeGeometry(f, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 6, curveSegments: 40 }); e.translate(0, 0, -depth / 2); return tint(e, c); };

export function rider() {
  const g = new THREE.Group(), wheels = [], shiny = [], soft = [], metal = [], dark = [];
  for (const x of [-0.95, 1.02]) { wheels.push(tint(place(new THREE.TorusGeometry(0.34, 0.125, 24, 72), x, 0.46, 0), "#1d1722")); metal.push(place(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 48), x, 0.46, 0, Math.PI / 2), place(blob(0.09), x, 0.46, 0.1)); }
  // Body of the scooter: rounded rear, flat footboard, front shield
  shiny.push(slab([[-1.42, 0.78], [-1.3, 1.1], [-0.75, 1.2], [-0.2, 1.12], [-0.12, 0.82], [-0.2, 0.52], [-0.55, 0.5], [-0.62, 0.74], [-0.95, 0.92], [-1.28, 0.74]], 0.42, C.scooter, 0.1), b(1.1, 0.12, 0.56, 0.18, 0.46, 0, C.scooter, 0.05), b(0.14, 1.12, 0.62, 0.78, 0.96, 0, C.scooter, 0.07, 0, 0, 0.24));
  shiny.push(tint(place(new THREE.SphereGeometry(0.5, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), 1.02, 0.52, 0, 0, 0, 0, [1.05, 0.72, 0.42]), C.scooter), ball(0.2, 0.7, 1.68, 0, C.scooter, [1.15, 0.95, 1.2]));
  metal.push(tube([[0.92, 0.5, 0.17], [0.8, 1.0, 0.17], [0.7, 1.5, 0.1]], 0.04, "#fff"), place(new THREE.CylinderGeometry(0.115, 0.13, 0.1, 32), 0.92, 1.68, 0, 0, 0, Math.PI / 2), tube([[0.58, 1.8, -0.5], [0.66, 1.76, -0.2], [0.66, 1.76, 0.2], [0.58, 1.8, 0.5]], 0.034, "#fff"), tube([[-0.5, 0.42, 0.3], [-0.9, 0.36, 0.33], [-1.35, 0.4, 0.33]], (t) => 0.05 + 0.03 * t, "#fff"));
  for (const z of [-0.5, 0.5]) { dark.push(tube([[0.6, 1.79, z * 0.9], [0.52, 1.82, z * 1.24]], 0.055, "#1d1722")); metal.push(tube([[0.66, 1.8, z * 0.75], [0.66, 2.06, z * 1.02]], 0.018, "#fff")); shiny.push(ball(0.11, 0.66, 2.1, z * 1.05, C.scooter, [0.35, 1, 1])); }
  dark.push(slab([[-1.2, 1.17], [-1.1, 1.29], [-0.6, 1.33], [-0.12, 1.24], [-0.1, 1.14], [-0.6, 1.17]], 0.32, "#2a1a30", 0.06)); shiny.push(ball(0.09, -1.42, 0.96, 0, "#d3200f", [0.5, 1, 1.8]));
  // Delivery box
  soft.push(b(0.94, 0.92, 0.94, -1.12, 1.84, 0, C.bronze, 0.09), b(1.0, 0.2, 1.0, -1.12, 2.3, 0, C.plum, 0.08), b(0.96, 0.05, 0.965, -1.12, 1.52, 0, C.plum, 0.02));
  soft.push(slab([[-1.3, 1.92], [-1.22, 1.78], [-1.12, 1.72], [-1.02, 1.78], [-0.94, 1.92], [-1.12, 1.9]].map(([x, y]) => [x, y + 0.02]), 0.98, C.white, 0.008), b(0.4, 0.03, 0.99, -1.12, 1.985, 0, C.white, 0.01));
  // Rider
  const body = C.shirt;
  soft.push(tube([[-0.45, 1.36, 0], [-0.42, 1.75, 0], [-0.3, 2.14, 0], [-0.24, 2.36, 0]], (t) => 0.27 + 0.05 * Math.sin(t * 3.1) - 0.13 * t ** 5, body, { squash: 1.3, around: 32 }));
  for (const z of [-1, 1]) {
    soft.push(tube([[-0.42, 1.38, 0.17 * z], [-0.02, 1.42, 0.24 * z], [0.2, 1.36, 0.25 * z], [0.24, 1.02, 0.23 * z], [0.22, 0.68, 0.22 * z]], (t) => 0.175 - 0.055 * t, "#4a3a55"), tube([[0.12, 0.6, 0.22 * z], [0.3, 0.6, 0.22 * z], [0.5, 0.57, 0.22 * z]], (t) => 0.115 - 0.02 * t, "#f4f1ea"));
    soft.push(tube([[-0.26, 2.2, 0.3 * z], [-0.12, 1.92, 0.44 * z], [0.1, 1.82, 0.47 * z]], (t) => 0.135 - 0.03 * t, body), tube([[0.06, 1.83, 0.47 * z], [0.3, 1.84, 0.5 * z], [0.5, 1.84, 0.53 * z]], (t) => 0.082 - 0.012 * t, C.skin), ball(0.095, 0.55, 1.85, 0.54 * z, "#2a1a30", [1.1, 0.9, 1]));
  }
  soft.push(cyl(0.1, 0.2, -0.2, 2.46, 0, C.skin), ball(0.3, -0.12, 2.74, 0, C.skin, [0.95, 1, 0.9]), ball(0.045, 0.17, 2.7, 0, C.skin), ball(0.03, 0.115, 2.78, 0.13, "#1a0f1f"), ball(0.03, 0.115, 2.78, -0.13, "#1a0f1f"));
  const helmet = new THREE.SphereGeometry(0.385, 56, 30, 0, Math.PI * 2, 0, Math.PI * 0.56);
  shiny.push(tint(place(helmet, -0.16, 2.8, 0, 0, 0, 0.2), C.bronze), tint(place(new THREE.TorusGeometry(0.378, 0.028, 14, 64), -0.145, 2.735, 0, Math.PI / 2, 0.2, 0), C.plum), b(0.26, 0.035, 0.44, 0.24, 2.86, 0, C.plum, 0.017, 0, 0, -0.12)); dark.push(tube([[-0.14, 2.7, 0.33], [-0.06, 2.5, 0.2], [-0.02, 2.45, 0]], 0.016, "#1d1722"));
  g.add(mesh(shiny, gloss()), mesh(soft, clay()), mesh(dark, mat({ roughness: 0.6 })), mesh(wheels, mat({ roughness: 0.8 })), new THREE.Mesh(mesh(metal.map((m) => tint(m, "#ffffff"))).geometry, chrome())); g.traverse((o) => { if (o.isMesh && o.material.color && !o.material.vertexColors) o.geometry.deleteAttribute("color"); });
  return g;
}
function tree(x, z, s, seed) {
  const d = dice(seed), leaf = []; for (let i = 0; i < 16; i++) { const a = d() * 6.3, h = d(), r = (0.75 - 0.4 * h) * Math.sqrt(d()); leaf.push(shape(place(blob(0.42 + 0.2 * d(), 16), Math.cos(a) * r, 1.7 + h * 1.0, Math.sin(a) * r), (p) => 0.09 * fbm(p.x * 4 + seed, p.y * 4, p.z * 4), (p) => mix("#c3d0c0", "#eef3ea", (p.y - 1.3) / 1.9 + 0.25 * noise(p.x * 3, p.y * 3, p.z * 3)))); }
  const g = group(mesh(leaf, mat({ roughness: 0.7 })), mesh([tube([[0, 0, 0], [0.05, 0.8, 0], [0, 1.8, 0]], (t) => 0.15 - 0.05 * t, C.shade)], clay())); g.position.set(x, 0, z); g.scale.setScalar(s); return g;
}
function shop() {
  const p = [], gl = [], food = new THREE.Group();
  p.push(b(3.5, 3.0, 1.9, 0, 1.5, 0, C.white, 0.1), b(3.7, 0.22, 2.1, 0, 3.05, 0, C.white, 0.08), b(3.6, 0.16, 2.3, 0, 0.08, 0.1, C.paper, 0.05), b(2.0, 1.25, 0.1, -0.55, 1.42, 0.96, "#6a4a2c", 0.04), b(2.2, 0.14, 0.5, -0.55, 0.76, 1.1, C.white, 0.05), b(0.82, 1.9, 0.1, 1.12, 1.05, 0.96, C.plum, 0.05), b(0.5, 0.8, 0.06, 1.12, 1.42, 1.02, "#ffe3b0", 0.03), ball(0.05, 0.84, 1.0, 1.06, C.bronze));
  for (let i = 0; i < 9; i++) { const s = 3.6 / 9, x = -1.8 + s * (i + 0.5), c = i % 2 ? C.white : C.plum; p.push(b(s, 0.07, 1.05, x, 2.38, 1.36, c, 0.02, 0.42), tint(place(new THREE.CylinderGeometry(s / 2, s / 2, 0.065, 28, 1, false, 0, Math.PI), x, 2.17, 1.83, Math.PI / 2, Math.PI / 2, 0), c)); }
  p.push(b(1.9, 0.62, 0.16, 0, 3.5, 0.75, C.plum, 0.08)); for (let i = 0; i < 3; i++) p.push(tint(place(new THREE.TorusGeometry(0.13, 0.035, 12, 40), -0.5 + i * 0.5, 3.5, 0.85), "#e2b679"), ball(0.07, -0.5 + i * 0.5, 3.5, 0.85, C.white));
  const pot = turned([[0, 0], [0.24, 0], [0.33, 0.12], [0.3, 0.3], [0.34, 0.34], [0.3, 0.33], [0.26, 0.24], [0, 0.22]], { around: 64 }); for (const x of [-1.2, -0.5, 0.15]) { gl.push(place(pot, x, 0.83, 1.1)); food.add(mesh([tint(place(blob(0.27, 14), x, 1.1, 1.1, 0, 0, 0, [1, 0.45, 1]), x === -0.5 ? "#e2571d" : x < -1 ? "#e9b52c" : "#6f9d2c")], mat({ roughness: 0.35, clearcoat: 0.5 }))); }
  return group(mesh(p, clay()), new THREE.Mesh(mesh(gl.map((m) => tint(m, "#fff"))).geometry, mat({ color: "#dd9a4a", metalness: 1, roughness: 0.2 })), food);
}
function home() {
  const p = [b(2.7, 2.1, 2.0, 0, 1.05, 0, C.white, 0.09), b(2.9, 0.14, 2.3, 0, 0.07, 0.1, C.paper, 0.05), b(0.74, 1.4, 0.1, 0.55, 0.78, 1.0, C.plum, 0.05), ball(0.05, 0.32, 0.8, 1.08, C.bronze), b(0.86, 0.8, 0.1, -0.6, 1.2, 1.0, C.paper, 0.04), b(0.68, 0.62, 0.1, -0.6, 1.2, 1.02, "#ffd98f", 0.03), b(0.05, 0.62, 0.12, -0.6, 1.2, 1.03, C.paper, 0.01), b(0.68, 0.05, 0.12, -0.6, 1.2, 1.03, C.paper, 0.01), b(1.0, 0.09, 0.62, 0.55, 1.68, 1.24, C.bronze, 0.03, 0.16), b(0.95, 0.24, 0.3, -0.6, 0.66, 1.14, C.bronze, 0.05), b(0.4, 0.75, 0.4, -0.75, 2.95, -0.3, C.paper, 0.05)];
  const roof = new THREE.Shape([[-1.62, 0], [1.62, 0], [0, 1.18]].map((q) => new THREE.Vector2(...q))), e = new THREE.ExtrudeGeometry(roof, { depth: 2.2, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 5 }); e.translate(0, 2.12, -1.1); p.push(tint(e, C.shade));
  for (let i = 0; i < 9; i++) p.push(ball(0.12, -1.0 + i * 0.1, 0.83, 1.16 + (i % 2) * 0.05, i % 3 ? "#7fa06a" : C.white)); for (let i = 0; i < 9; i++) p.push(ball(0.07, 0.13 + i * 0.105, 1.6 - 0.1 * Math.sin((i / 8) * Math.PI), 1.09, i % 2 ? "#7fa06a" : "#a9c096"));
  return group(mesh(p, clay()));
}
export function street() {
  const g = new THREE.Group(), ground = [];
  ground.push(b(34, 0.5, 6.4, 0, -0.26, 0.1, C.paper, 0.22), b(34, 0.1, 1.9, 0, 0, 1.95, "#bdb7c7", 0.03), b(34, 0.16, 0.24, 0, 0.03, 0.9, C.white, 0.05), b(34, 0.16, 0.2, 0, 0.03, 3.0, C.white, 0.05), b(34, 0.07, 0.8, 0, 0.0, 0.42, C.white, 0.03));
  for (let i = 0; i < 22; i++) ground.push(b(0.75, 0.02, 0.09, -14.4 + i * 1.44, 0.055, 1.95, C.white, 0.008));
  g.add(mesh(ground, mat({ roughness: 0.85 })));
  const s = shop(); s.position.set(-6.9, 0, -1.1); s.scale.setScalar(1.12); const h = home(); h.position.set(7.0, 0, -1.0); h.scale.setScalar(1.18); g.add(s, h);
  const far = [[-3.6, 2.7, C.paper], [-1.8, 3.6, C.paper], [0.05, 2.5, C.paper], [1.9, 3.2, C.paper], [3.6, 2.4, C.paper]].flatMap(([x, y, c]) => [b(1.6, y, 1.2, x, y / 2, -1.85, c, 0.07), b(1.7, 0.12, 1.3, x, y, -1.85, C.white, 0.04), ...[0, 1, 2].filter((i) => 0.7 + i * 0.9 < y - 0.4).flatMap((i) => [-0.38, 0.38].map((q) => b(0.4, 0.5, 0.06, x + q, 0.8 + i * 0.9, -1.24, i % 2 === (q > 0 ? 1 : 0) ? "#f6ead2" : C.shade, 0.03)))]);
  g.add(mesh(far, clay()), tree(-4.4, -0.45, 0.9, 3), tree(-0.9, -0.5, 0.74, 8), tree(2.8, -0.45, 0.86, 5), tree(4.75, -0.6, 0.7, 11), tree(9.35, -0.4, 0.72, 14), tree(10.6, -0.9, 0.9, 17), tree(-9.5, -0.7, 0.8, 21), tree(-10.7, -0.5, 0.9, 6));
  const lamps = [-2.6, 1.0].flatMap((x) => [tube([[x, 0, 0.7], [x, 2.3, 0.7], [x + 0.2, 2.55, 0.8], [x + 0.5, 2.55, 0.9]], 0.04, C.shade), ball(0.12, x + 0.55, 2.47, 0.9, "#fff0b0")]); g.add(mesh(lamps, clay()));
  return g;
}
