// gradient backgrounds, drawn once to an image and stored like an uploaded one

export type Gradient = { name: string; stops: string[]; angle: number };

export const GRADIENTS: Gradient[] = [
  { name: "dusk", stops: ["#2b1b3d", "#6b2f4f", "#e07a5f"], angle: 135 },
  {
    name: "ocean",
    stops: ["#0b132b", "#1c2541", "#3a506b", "#5bc0be"],
    angle: 160,
  },
  { name: "forest", stops: ["#0f1f17", "#1f3b2c", "#4e6e58"], angle: 120 },
  { name: "peach", stops: ["#ffd6a5", "#ffadad", "#bdb2ff"], angle: 135 },
  { name: "mono", stops: ["#111111", "#2a2a2a", "#444444"], angle: 90 },
  {
    name: "aurora",
    stops: ["#03001e", "#7303c0", "#ec38bc", "#fdeff9"],
    angle: 150,
  },
];

export function cssGradient(g: Gradient): string {
  return `linear-gradient(${g.angle}deg, ${g.stops.join(", ")})`;
}

export function gradientDataUrl(g: Gradient, w = 1920, h = 1080): string {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return "";
  // css angles: 0deg points up, 90deg points right
  const rad = ((g.angle - 90) * Math.PI) / 180;
  const half =
    Math.abs(w * Math.cos(rad)) / 2 + Math.abs(h * Math.sin(rad)) / 2;
  const cx = w / 2;
  const cy = h / 2;
  const grad = ctx.createLinearGradient(
    cx - Math.cos(rad) * half,
    cy - Math.sin(rad) * half,
    cx + Math.cos(rad) * half,
    cy + Math.sin(rad) * half,
  );
  g.stops.forEach((stop, i) =>
    grad.addColorStop(i / (g.stops.length - 1), stop),
  );
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.9);
}
