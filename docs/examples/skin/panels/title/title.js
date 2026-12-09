// The title screen of the Night Watch example skin. It draws a beacon on a
// hill with a canvas, and its buttons ask Coilbox to go somewhere or to quit.

const canvas = document.getElementById("scene");
const ctx = canvas.getContext("2d");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Coilbox sends the theme's colours as HSL triples, such as "38 92% 50%".
let accent = "38 92% 50%";
let text = "0 0% 98%";

addEventListener("message", (event) => {
  const msg = event.data;
  if (msg?.coilbox !== 1 || msg.type !== "theme") return;
  accent = msg.colors["--primary"] ?? accent;
  text = msg.colors["--foreground"] ?? text;
  document.body.style.setProperty("--line", `hsl(${accent})`);
  document.body.style.setProperty("--text", `hsl(${text})`);
  draw(performance.now());
});

for (const button of document.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    const message = button.dataset.route
      ? { coilbox: 1, action: "navigate", route: button.dataset.route }
      : { coilbox: 1, action: "quit" };
    parent.postMessage(message, "*");
  });
}

function resize() {
  const ratio = devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * ratio);
  canvas.height = Math.round(innerHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function draw(time) {
  const w = innerWidth;
  const h = innerHeight;
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "hsl(230 40% 5%)");
  sky.addColorStop(1, "hsl(250 30% 14%)");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // The hill.
  ctx.fillStyle = "hsl(230 30% 3%)";
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.quadraticCurveTo(w * 0.5, h * 0.45, w, h);
  ctx.fill();

  // The beacon's glow, which pulses unless the player asked for less motion.
  const pulse = still ? 1 : 0.85 + 0.15 * Math.sin(time / 600);
  const glow = ctx.createRadialGradient(
    w / 2,
    h * 0.62,
    0,
    w / 2,
    h * 0.62,
    h * 0.35 * pulse,
  );
  glow.addColorStop(0, `hsl(${accent} / 0.9)`);
  glow.addColorStop(1, `hsl(${accent} / 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = `hsl(${text})`;
  ctx.textAlign = "center";
  ctx.font = `700 ${Math.round(Math.min(w / 9, 96))}px system-ui, sans-serif`;
  ctx.fillText("NIGHT WATCH", w / 2, h * 0.28);
}

function frame(time) {
  draw(time);
  requestAnimationFrame(frame);
}

addEventListener("resize", () => {
  resize();
  draw(performance.now());
});

// The first frame is drawn now, so the screen is never blank, even in a
// window that is not running animation frames.
resize();
draw(0);
if (!still) requestAnimationFrame(frame);
