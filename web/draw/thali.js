import { THREE, FOODS, blob, box, dice, fbm, halfEgg, hammered, limb, mat, mesh, mix, noise, place, pool, settle, shape, tint, turned } from "./kit.js";
export const BOWLS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"];
const steel = () => mat({ color: "#dfe3e6", metalness: 1, roughness: 0.24 });
const brass = () => mat({ color: "#e0a95a", metalness: 1, roughness: 0.2 });
// Inside of a katori: nearly flat in the middle, steep at the side
const R = 1.06, DEEP = 0.62, floor = (x, z) => 0.13 + DEEP * Math.pow(Math.min(1, Math.hypot(x, z) / R), 3.4);
// Heaps rest on a raised floor, so the bowl looks full without filling it to the bottom
const heap = (x, z) => 0.5 + 0.2 * (1 - Math.min(1, Math.hypot(x, z) / R) ** 2);
const katori = () => mesh(turned([[0, 0.02], [0.6, 0.02], [0.92, 0.22], [1.06, 0.6], [1.15, 0.82], [1.185, 0.845], [1.165, 0.885], [1.1, 0.87], [1.04, 0.7], [0.93, 0.42], [0.66, 0.18], [0.3, 0.12], [0, 0.115]], { around: 120, smooth: 9, dent: (p) => (p.y < 0.78 && Math.hypot(p.x, p.z) < 1.05 ? hammered(0.2, 0.014, 3)(p) : 0) }), brass());
const pile = (pts, make, size, material, flat = 1) => mesh(pts.map((p, i) => place(make(i + 1), p.x, p.y, p.z, p.rx * flat, p.ry, p.rz * flat, size)), material);
const bed = (a, b) => mesh(pool(1.02, (x, z) => mix(a, b, 0.5 + fbm(x * 4, 1, z * 4)), { height: () => 0.44, wave: 0.04 }), mat({ roughness: 0.8 }));
const on = (under, ...top) => { const g = new THREE.Group(); g.add(under, ...top); return g; };
const FILL = {
  dairy() { const d = dice(4), g = new THREE.Group(); g.add(mesh(pool(1.05, (x, z) => mix("#fffdf6", "#efe2c8", 0.3 + 0.5 * fbm(x * 2, 1, z * 2)), { wave: 0.05, scale: 2.6, height: (x, z) => 0.5 + 0.035 * Math.sin(Math.hypot(x, z) * 13 - Math.atan2(z, x)) }), mat({ roughness: 0.28, clearcoat: 0.5, clearcoatRoughness: 0.2 })));
    const at = [[-0.32, 0.72, -0.26, 0.2], [0.3, 0.73, -0.34, 0.9], [0.42, 0.72, 0.28, 0.4], [-0.2, 0.73, 0.4, 1.2], [0.05, 1.06, -0.02, 0.6]]; g.add(mesh(at.map(([x, y, z, r], i) => place(FOODS.paneer(i + 1), x, y, z, d.between(-0.12, 0.12), r, d.between(-0.1, 0.1), 0.47)), mat({ roughness: 0.6 }))); return g; },
  gluten() { const g = new THREE.Group(); g.add(pile(settle(230, 0.075, heap, 1.03, 5), (i) => FOODS.wheat(i), 0.21, mat({ roughness: 0.5 }), 0.4)); g.add(mesh([[-0.36, 0.86, 0.12, 0.2], [0.36, 0.86, 0.22, 0.5], [0.02, 0.9, -0.42, 1]].map(([x, y, z, r], i) => place(FOODS.bun(i + 3), x, y, z, 0.06, r, 0.05, 0.72)), mat({ roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.35 }))); return g; },
  soy: () => on(bed("#7e9d2c", "#5d7a1c"), pile(settle(104, 0.125, heap, 1.05, 9), (i) => FOODS.bean(i), 0.3, mat({ roughness: 0.34, clearcoat: 0.45, clearcoatRoughness: 0.25 }))),
  peanut: () => on(bed("#b07a3e", "#8a5626"), pile(settle(27, 0.225, heap, 1.06, 12), (i) => FOODS.peanut(i), 0.6, mat({ roughness: 0.75 }), 0.22)),
  tree_nut() { const pts = settle(50, 0.165, heap, 1.05, 21), g = new THREE.Group(); g.add(bed("#8a4a20", "#b98247"), pile(pts.filter((_, i) => i % 2), (i) => FOODS.almond(i), 0.5, mat({ roughness: 0.55 }), 0.3), pile(pts.filter((_, i) => !(i % 2)), (i) => FOODS.cashew(i), 0.52, mat({ roughness: 0.42, clearcoat: 0.2 }), 0.25)); return g; },
  egg() { const g = new THREE.Group(); g.add(mesh(settle(130, 0.07, (x, z) => 0.55, 1.05, 5).map((p, i) => place(FOODS.coriander(i), p.x, p.y, p.z, p.rx * 0.2, p.ry, p.rz * 0.2, 0.36)), mat({ roughness: 0.5, side: THREE.DoubleSide }))); [[-0.42, 0.84, -0.12, 1.1, 0.12, 0.1], [0.4, 0.84, -0.26, 2.2, 0.1, -0.12], [0.08, 0.88, 0.44, 0.15, 0.16, 0]].forEach(([x, y, z, ry, rx, rz]) => { const e = halfEgg(); e.position.set(x, y, z); e.rotation.set(rx, ry, rz); e.scale.multiplyScalar(0.8); g.add(e); });
    const d = dice(3); g.add(mesh(Array.from({ length: 26 }, () => { const a = d() * 6.3, r = 0.7 * Math.sqrt(d()); return tint(place(box(1, 1, 1, 0.2), Math.cos(a) * r, 0.885, Math.sin(a) * r, d() * 6, d() * 6, 0, 0.022), d() > 0.5 ? "#3a2417" : "#b3341a"); }), mat())); return g; },
  shellfish() { const g = new THREE.Group(); g.add(mesh(pool(1.05, (x, z) => mix("#d9772c", "#a8431a", 0.4 + fbm(x * 3, 2, z * 3)), { height: () => 0.5 }), mat({ roughness: 0.2, clearcoat: 0.8 }))); g.add(mesh([[-0.4, 0.64, -0.38, 0.25], [0.42, 0.66, -0.26, 0.6], [-0.26, 0.76, 0.34, 0.05], [0.36, 0.72, 0.42, 0.45]].map(([x, y, z, r], i) => place(FOODS.prawn(i + 1).rotateX(Math.PI / 2), x, y, z, 0.1 * (i % 3) - 0.08, r, 0.1, 0.72)), mat({ roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 }))); g.add(mesh([[0.02, 0.92, 0.12], [-0.8, 0.66, 0.12], [0.1, 0.66, -0.78]].map(([x, y, z], i) => place(FOODS.coriander(i), x, y, z, 0.3, i * 2, 0.2, 0.34)), mat({ side: THREE.DoubleSide }))); return g; },
  fish() { const g = new THREE.Group();
    const one = (s) => { const len = 1.5, body = limb([[-len / 2, 0, 0], [-0.3, 0, 0.03], [0.3, 0, 0], [len / 2, 0, 0]], (t) => 0.012 + 0.29 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.8) * (1 - 0.35 * t) , { along: 120, around: 48, squash: 0.62, colour: (t, a) => { const back = Math.cos(a), scales = Math.sin(t * 190 + (Math.round(a * 6) % 2) * 3) * Math.sin(a * 14); return mix("#eef3f5", "#386a8c", 0.42 + 0.62 * back + 0.14 * scales + 0.1 * noise(t * 9 + s, a * 2, 0)); } });
      const fin = (pts, y = 0) => { const f = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))); const e = new THREE.ExtrudeGeometry(f, { depth: 0.02, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 }); e.translate(0, 0, -0.01); return tint(place(e, 0, y, 0), "#4d7f9d"); };
      return { body: mesh([body, fin([[0.64, 0.03], [0.98, 0.3], [0.9, 0], [0.98, -0.3], [0.64, -0.03]]), fin([[-0.22, 0.24], [0.02, 0.42], [0.34, 0.16]]), fin([[-0.05, -0.24], [0.16, -0.38], [0.24, -0.17]])]).geometry, eye: place(blob(0.036), -0.55, 0.07, 0.145) }; };
    const lay = (g0, x, y, z, r) => { const q = g0.clone(); q.rotateX(-Math.PI / 2); return place(q, x, y, z, 0, r, 0, 0.88); }; const a = one(1), b = one(5), spots = [[0.02, 0.72, -0.27, 0.32], [-0.03, 0.75, 0.3, 0.32]];
    g.add(mesh([a, b].map((f, i) => lay(f.body, ...spots[i])), mat({ roughness: 0.24, metalness: 0.25, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide })), mesh([a, b].map((f, i) => tint(lay(place(blob(0.045), -0.53, 0.08, 0.15), ...spots[i]), "#0d1418")), mat({ roughness: 0.1 })));
    g.add(mesh(settle(150, 0.07, (x, z) => 0.42, 1.03, 5).map((p, i) => place(shape(box(1, 0.8, 0.9, 0.18), (q) => 0.1 * noise(q.x * 3 + i, q.y * 3, q.z * 3), () => "#cfe6f0"), p.x, p.y, p.z, p.rx, p.ry, p.rz, 0.2)), mat({ roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }))); return g; },
};
export function thali({ full }) {
  const scene = new THREE.Group();
  scene.add(mesh(turned([[0, -0.12], [4.3, -0.12], [4.72, 0.1], [4.94, 0.4], [4.98, 0.46], [4.94, 0.5], [4.86, 0.48], [4.66, 0.2], [4.4, 0.03], [4.15, 0], [3, 0], [1.5, 0], [0, 0]], { around: 400, smooth: 18, dent: (p) => { const r = Math.hypot(p.x, p.z); return p.y > -0.06 && r < 4.3 ? hammered(0.44, 0.03)(p) * Math.min(1, (4.3 - r) * 3) : 0; } }), steel()));
  scene.add(place3(new THREE.TorusGeometry(4.955, 0.05, 20, 260), brass()));
  BOWLS.forEach((name, i) => { const a = (i / 8) * Math.PI * 2 - Math.PI / 2, g = new THREE.Group(); g.add(katori()); if (full) g.add(FILL[name]()); g.position.set(Math.cos(a) * 3.36, 0, Math.sin(a) * 3.36); g.rotation.y = 0; scene.add(g); });
  return scene;
}
const place3 = (geometry, material) => { const m = new THREE.Mesh(geometry, material); m.geometry.deleteAttribute("uv"); m.rotation.x = Math.PI / 2; m.position.y = 0.48; return m; };
export function single(name) { const g = new THREE.Group(); g.add(katori(), FILL[name]()); return g; }
