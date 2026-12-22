// Runs in the browser: builds one model, traces its light, and hands back a finished picture.
import { DenoiseMaterial, WebGLPathTracer } from "three-gpu-pathtracer";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import * as dishes from "./dishes.js";
import { studio, THREE } from "./kit.js";
import { rider, street } from "./street.js";
import * as thali from "./thali.js";

const above = (fov, size) => ({ from: [0, 60, 0.001], to: [0, 0, 0], up: [0, 0, -1], fov, size: [size, size] });
const picture = (folder, build, look, width, shadow = false) => ({ folder, build, look, width, shadow });
export const PICTURES = {
  plate: picture("art", () => thali.thali({ full: false }), above(9.7, 1100), 960),
  ...Object.fromEntries(thali.BOWLS.map((b) => [b, picture("art", () => thali.single(b), above(2.33, 640), 320)])),
  rider: picture("art", rider, { from: [0, 13, 40], to: [0, 1.5, 0], fov: 5, size: [440, 440] }, 300),
  street: picture("art", street, { from: [0, 13, 40], to: [0, 1.75, 0.4], fov: 8.7, size: [1760, 560] }, 1400),
  ...Object.fromEntries(Object.entries(dishes.parts).map(([name, build]) => [name, picture("dishes", build, { from: [0, 32, 31], to: [0, 0.02, 0], fov: 5.5, size: [840, 840] }, 420, true)])),
};
window.list = () => Object.entries(PICTURES).map(([name, { folder }]) => ({ name, folder }));

const PIECE = 440, MARGIN = 8;
window.draw = async (name, samples, scale = 1) => {
  const { build, look, width, shadow } = PICTURES[name];
  const [w, h] = look.size.map((n) => Math.round(n * scale));
  // Large pictures are drawn in pieces and joined, because Windows resets a graphics chip that is busy for too long.
  const cols = Math.ceil(w / PIECE), rows = Math.ceil(h / PIECE);
  const pw = Math.ceil(w / cols), ph = Math.ceil(h / rows);
  const cw = pw + 2 * MARGIN, ch = ph + 2 * MARGIN;
  const renderer = new THREE.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(cw, ch);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.6;
  document.body.replaceChildren(renderer.domElement);

  const scene = new THREE.Scene();
  scene.environment = studio();
  scene.add(build());
  const camera = new THREE.PerspectiveCamera(look.fov, w / h, 0.1, 400);
  if (look.up) camera.up.set(...look.up);
  camera.position.set(...look.from);
  camera.lookAt(...look.to);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);

  const tracer = new WebGLPathTracer(renderer);
  Object.assign(tracer, { rasterizeScene: false, dynamicLowRes: false, minSamples: 0, fadeDuration: 0, renderDelay: 0, bounces: 5, transmissiveBounces: 6, filterGlossyFactor: 0.25 });
  const tiles = Math.max(3, Math.ceil(Math.sqrt((cw * ch) / 16000)));
  tracer.tiles.set(tiles, tiles);
  tracer.setScene(scene, camera);
  // Pictures shown at nearly the size they are drawn need their grain cleaned. The margin around each piece hides the seams.
  const clean = width / look.size[0] > 0.7;
  const denoise = new FullScreenQuad(new DenoiseMaterial({ sigma: 2.6, threshold: 0.045, kSigma: 1.2, transparent: true, blending: THREE.NoBlending, premultipliedAlpha: true }));

  const whole = Object.assign(document.createElement("canvas"), { width: w, height: h });
  for (let i = 0; i < cols * rows; i++) {
    const x = (i % cols) * pw, y = Math.floor(i / cols) * ph;
    camera.setViewOffset(w, h, x - MARGIN, y - MARGIN, cw, ch);
    camera.updateProjectionMatrix();
    tracer.updateCamera();
    while (tracer.samples < samples) {
      tracer.renderSample();
      await new Promise((next) => setTimeout(next));
    }
    if (clean) {
      denoise.material.map = tracer.target.texture;
      renderer.setRenderTarget(null);
      renderer.clear();
      denoise.render(renderer);
    }
    if (renderer.getContext().isContextLost()) throw new Error("The graphics chip was reset. Run this picture again.");
    whole.getContext("2d").drawImage(renderer.domElement, MARGIN, MARGIN, pw, ph, x, y, pw, ph);
  }
  renderer.dispose();
  // A reset chip can also hand back an empty picture without saying so
  if (whole.getContext("2d").getImageData(w * 0.5, h * 0.55, 1, 1).data[3] < 200) throw new Error("The picture came out blank. Run it again.");
  return window.finish(whole, width, shadow);
};

/** Shrinking to half size turns the last of the grain into detail. Dishes also get a soft shadow on the table. */
window.finish = (image, width, shadow) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * image.height) / image.width);
  const paper = canvas.getContext("2d");
  paper.imageSmoothingQuality = "high";
  if (shadow) {
    const dark = Object.assign(document.createElement("canvas"), { width, height: canvas.height }), ink = dark.getContext("2d");
    ink.drawImage(image, 0, 0, width, canvas.height);
    ink.globalCompositeOperation = "source-in";
    ink.fillStyle = "#1c0a05";
    ink.fillRect(0, 0, width, canvas.height);
    paper.filter = `blur(${width * 0.022}px) opacity(0.34)`;
    paper.drawImage(dark, 0, width * 0.034);
  }
  paper.filter = "contrast(1.1) saturate(1.04)";
  paper.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/webp", 0.84);
};
