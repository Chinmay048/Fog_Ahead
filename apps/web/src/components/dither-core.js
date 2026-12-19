// 8x8 Bayer matrix, normalised to 0..1
const BAYER = (() => {
  const m = [[0, 2], [3, 1]];
  let b = m;
  for (let n = 2; n < 8; n *= 2) {
    const next = [];
    for (let y = 0; y < n * 2; y++) {
      next[y] = [];
      for (let x = 0; x < n * 2; x++) {
        const q = b[y % n][x % n] * 4;
        const add = [[0, 2], [3, 1]][Math.floor(y / n)][Math.floor(x / n)];
        next[y][x] = q + add;
      }
    }
    b = next;
  }
  return b.map(r => r.map(v => (v + 0.5) / 64));
})();

const hash = (x, y) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const smooth = t => t * t * (3 - 2 * t);
const vnoise = (x, y) => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = smooth(x - xi), v = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};
const fbm = (x, y) =>
  vnoise(x, y) * 0.55 + vnoise(x * 2, y * 2) * 0.3 + vnoise(x * 4, y * 4) * 0.15;


export function startDither(canvas, { color, cell, coverage, animate }) {
  const ctx = canvas.getContext("2d");
  const reduced =
    matchMedia("(prefers-reduced-motion: reduce)").matches ||
    localStorage.getItem("reduceMotion") === "1";
  const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || innerWidth < 768;
  const px = lowEnd ? cell + 1 : cell;
  const fps = lowEnd ? 12 : 24;
  const [r, g, b] = color.split(",").map(Number);
  let w, h, img, raf, last = 0, t = 0, timer;

  const size = () => {
    w = Math.ceil(innerWidth / px); h = Math.ceil(innerHeight / px);
    canvas.width = w; canvas.height = h;
    img = ctx.createImageData(w, h);
  };
  const draw = () => {
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const mask = Math.min(1, Math.max(0, (y / h - (1 - coverage)) / coverage));
      const m = Math.pow(mask, 1.1) * 1.25;
      for (let x = 0; x < w; x++) {
        const n = fbm(x * 0.035 + t * 0.35, y * 0.05 - t * 0.12);
        const on = n * m > 0.28 + BAYER[y & 7][x & 7] * 0.5; // hard 2-state
        const i = (y * w + x) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = on ? 255 : 0;
      }
    }
    ctx.putImageData(img, 0, 0);
  };
  const loop = ts => {
    raf = requestAnimationFrame(loop);
    if (document.hidden || ts - last < 1000 / fps) return;
    last = ts; t += 0.04; draw();
  };
  const onResize = () => { clearTimeout(timer); timer = setTimeout(() => { size(); draw(); }, 200); };
  size(); draw();
  if (animate && !reduced) raf = requestAnimationFrame(loop);
  addEventListener("resize", onResize);
  return () => { cancelAnimationFrame(raf); clearTimeout(timer); removeEventListener("resize", onResize); };
}
