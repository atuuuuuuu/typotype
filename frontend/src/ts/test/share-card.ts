import { getConfig } from "../config/store";
import { showNoticeNotification } from "../states/notifications";
import { getTheme } from "../theme/state";
import * as MissedMode from "./engine/missed-mode";
import { getResultData } from "./engine/state";

// a 1200x630 image of the last result, sized for social previews

const W = 1200;
const H = 630;

export function describeTest(mode: string, mode2: string): string {
  if (mode === "time") return `time ${mode2}s`;
  if (mode === "words") return `${mode2} words`;
  return mode;
}

function sparkline(
  ctx: CanvasRenderingContext2D,
  values: number[],
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (values.length < 2) return;
  const max = Math.max(...values);
  // a little headroom so a steady run is not a flat line on the edge
  const min = Math.max(0, Math.min(...values) - 10);
  const span = Math.max(max - min, 1);
  ctx.beginPath();
  values.forEach((v, i) => {
    const px = x + (i / (values.length - 1)) * w;
    const py = y + h - ((v - min) / span) * h;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
}

export async function makeShareCard(): Promise<Blob | null> {
  const ce = getResultData()?.completedEvent;
  if (ce === undefined) return null;
  const theme = getTheme();
  const font = getConfig.fontFamily.replace(/_/g, " ");
  await document.fonts.ready;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return null;

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = theme.sub;
  ctx.font = `32px "${font}", monospace`;
  ctx.fillText(
    `${MissedMode.kind() === "daily" ? `daily challenge ${new Date().toISOString().slice(0, 10)}` : describeTest(ce.mode, ce.mode2)} · ${(ce.language ?? "english").replace(/_/g, " ")}`,
    80,
    110,
  );

  ctx.fillStyle = theme.sub;
  ctx.font = `40px "${font}", monospace`;
  ctx.fillText("wpm", 80, 210);
  ctx.fillStyle = theme.main;
  ctx.font = `160px "${font}", monospace`;
  ctx.fillText(`${Math.round(ce.wpm)}`, 72, 360);

  const stats: [string, string][] = [
    ["acc", `${Math.round(ce.acc)}%`],
    ["raw", `${Math.round(ce.rawWpm)}`],
    ["consistency", `${Math.round(ce.consistency)}%`],
  ];
  stats.forEach(([label, value], i) => {
    const x = 80 + i * 300;
    ctx.fillStyle = theme.sub;
    ctx.font = `30px "${font}", monospace`;
    ctx.fillText(label, x, 440);
    ctx.fillStyle = theme.text;
    ctx.font = `56px "${font}", monospace`;
    ctx.fillText(value, x, 505);
  });

  if (ce.chartData !== "toolong") {
    ctx.strokeStyle = theme.main;
    ctx.lineWidth = 5;
    ctx.lineJoin = "round";
    sparkline(ctx, ce.chartData.wpm, 560, 170, 560, 200);
  }

  ctx.fillStyle = theme.main;
  ctx.font = `bold 44px "${font}", monospace`;
  ctx.fillText("typotype", 80, 585);
  ctx.fillStyle = theme.sub;
  ctx.font = `26px "${font}", monospace`;
  ctx.textAlign = "right";
  ctx.fillText("atuuuuuuu.github.io · a monkeytype fork", W - 80, 585);

  return await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** Copies the card to the clipboard, or downloads it when copying fails. */
export async function shareCard(): Promise<void> {
  const blob = await makeShareCard();
  if (blob === null) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showNoticeNotification("Result card copied to clipboard");
  } catch {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `typotype-${Date.now()}.png`;
    a.click();
    URL.revokeObjectURL(url);
    showNoticeNotification("Result card downloaded");
  }
}
