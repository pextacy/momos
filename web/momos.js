// Momos himself: a ball of wool with craft-shop eyes, stuck in the sweater he is judging.
// Plain canvas. Nothing here touches the DOM at import time.
//
// Units are the sweater's. (0, 0) is the middle of its neckline, y points down.

/** The part of the drawing that he can fill, in units. */
export const HEAD = { left: -190, top: -300, width: 380, height: 400 };

const TAU = Math.PI * 2;
const WOOL = ["#0c7f86", "#12969b", "#1bb0b0", "#33c6c1", "#63dcd2"];
const WOOL_DARK = "#075b66";
const PLUM = "#3a0b2e";
const GOLD = ["#a86f08", "#d99a12", "#f4c430", "#ffe27a"];

const LEFT_EYE = { x: -52, y: -122, r: 53 };
const RIGHT_EYE = { x: 55, y: -132, r: 41 };

/**
 * brow: how far up, tilt: angry (+) or worried (-), smile: -1 to 1, open: the mouth, lid: 0 to 1,
 * pupil: its size, skew: how crooked the grin is.
 */
export const MOODS = {
  smirk: { brow: 6, tilt: 0.16, smile: 0.75, open: 0.18, lid: 0.24, pupil: 1, skew: 1 },
  watching: { brow: -4, tilt: 0.1, smile: 0.1, open: 0.05, lid: 0.12, pupil: 0.95, skew: 0.5 },
  horror: { brow: 26, tilt: -0.34, smile: -0.5, open: 1, lid: 0, pupil: 0.62, skew: 0 },
  gloat: { brow: 12, tilt: 0.3, smile: 1, open: 0.62, lid: 0.3, pupil: 1, skew: 0.8 },
  shrug: { brow: 4, tilt: -0.1, smile: 0.12, open: 0, lid: 0.38, pupil: 1, skew: 0.9 },
  annoyed: { brow: -12, tilt: 0.42, smile: -0.75, open: 0, lid: 0.32, pupil: 0.9, skew: 0.3 },
  awe: { brow: 30, tilt: -0.12, smile: 0.25, open: 0.9, lid: 0, pupil: 1.28, skew: 0 },
  sorry: { brow: 10, tilt: -0.42, smile: -0.55, open: 0, lid: 0.18, pupil: 1.1, skew: 0 },
};

/** The same numbers every time, so he looks the same in every picture. */
function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function strand(ctx, x, y, angle, length, bend) {
  const ex = x + Math.cos(angle) * length;
  const ey = y + Math.sin(angle) * length;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo((x + ex) / 2 - Math.sin(angle) * bend, (y + ey) / 2 + Math.cos(angle) * bend, ex, ey);
  ctx.stroke();
}

/** Everything that never moves: wool, beard and the wreath behind the face. */
function drawWool(ctx) {
  const next = random(7);
  ctx.save();
  ctx.lineCap = "round";
  ctx.shadowColor = "rgba(30,5,20,0.42)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 7;
  ctx.fillStyle = WOOL_DARK;
  ctx.beginPath();
  ctx.ellipse(0, -112, 132, 122, 0, 0, TAU);
  ctx.ellipse(0, -10, 92, 72, 0, 0, TAU);
  ctx.fill();
  ctx.shadowColor = "transparent";

  const strands = [];
  for (let i = 0; i < 1500; i += 1) {
    const a = next() * TAU;
    const far = Math.sqrt(next());
    const beard = i % 4 === 0;
    const x = Math.cos(a) * far * (beard ? 86 : 130);
    const y = beard ? -14 + Math.sin(a) * far * 62 : -112 + Math.sin(a) * far * 118;
    strands.push({ x, y, far: far + (beard ? -0.25 : 0), beard, pick: next(), turn: next() - 0.5, long: next() });
  }
  // From the outside in, so that every strand lies on the one behind it.
  strands.sort((a, b) => b.far - a.far);
  for (const { x, y, beard, pick, turn, long } of strands) {
    const out = Math.atan2(y + 112, x);
    const angle = beard ? Math.PI / 2 + x / 190 + turn * 0.7 : out + turn * 1.1;
    const light = pick * 2.6 + (-x * 0.25 - (y + 112)) / 105 + 0.9;
    ctx.strokeStyle = WOOL[Math.max(0, Math.min(4, Math.round(light)))];
    ctx.lineWidth = 4.5 + pick * 3;
    strand(ctx, x, y, angle, (beard ? 24 : 18) + long * 18, turn * 26);
  }
  ctx.restore();
  drawWreath(ctx);
}

function leaf(ctx, x, y, angle, size, shade) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = "rgba(40,10,10,0.45)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = GOLD[shade];
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(size * 0.5, -size * 0.42, size, 0);
  ctx.quadraticCurveTo(size * 0.5, size * 0.42, 0, 0);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = GOLD[shade === 3 ? 1 : 0];
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(size * 0.12, 0);
  ctx.lineTo(size * 0.84, 0);
  ctx.stroke();
  ctx.restore();
}

/** Gold laurel, as worn by winners. It has slipped. */
function drawWreath(ctx) {
  ctx.save();
  ctx.translate(0, -146);
  ctx.rotate(0.13);
  const at = (a) => ({ x: Math.cos(a) * 128, y: Math.sin(a) * 92 });
  ctx.strokeStyle = GOLD[0];
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.ellipse(0, 0, 128, 92, 0, Math.PI * 1.0, Math.PI * 2);
  ctx.stroke();
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i += 1) {
      const a = -Math.PI / 2 + side * (Math.PI / 2 - (i / 8) * (Math.PI / 2 - 0.12));
      const { x, y } = at(a);
      const along = a - side * (Math.PI / 2);
      leaf(ctx, x, y, along - side * 0.62, 47, (i + 1) % 2 ? 2 : 1);
      leaf(ctx, x, y, along + side * 0.5, 43, i % 2 ? 3 : 2);
    }
  }
  ctx.restore();
}

function drawEye(ctx, eye, look, face, blink) {
  const { x, y, r } = eye;
  ctx.save();
  ctx.shadowColor = "rgba(20,5,20,0.5)";
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = "#fffdf7";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.clip();
  const size = r * 0.5 * face.pupil;
  const room = r - size - 4;
  ctx.fillStyle = "#160611";
  ctx.beginPath();
  ctx.arc(x + look.x * room, y + look.y * room, size, 0, TAU);
  ctx.fill();
  // The lid is felt, with a seam at its edge.
  const lid = Math.max(face.lid, blink);
  if (lid > 0.01) {
    const edge = y - r + lid * 2 * r;
    ctx.fillStyle = "#0f8a90";
    ctx.beginPath();
    ctx.rect(x - r, y - r - 2, 2 * r, edge - y + r + 2);
    ctx.fill();
    ctx.strokeStyle = WOOL_DARK;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x - r, edge);
    ctx.lineTo(x + r, edge);
    ctx.stroke();
  }
  ctx.restore();

  // Cheap clear plastic.
  ctx.save();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "rgba(58,11,46,0.85)";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = r * 0.12;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.beginPath();
  ctx.arc(x, y, r * 0.76, Math.PI * 1.12, Math.PI * 1.42);
  ctx.stroke();
  ctx.restore();
}

function drawBrow(ctx, eye, side, face) {
  ctx.save();
  ctx.translate(eye.x + side * 2, eye.y - eye.r - 5 - face.brow * (side < 0 ? 1.25 : 0.8));
  ctx.rotate(-side * face.tilt + side * 0.03);
  ctx.strokeStyle = PLUM;
  ctx.lineCap = "round";
  ctx.lineWidth = 9;
  const next = random(side + 40);
  for (let i = -5; i <= 5; i += 1) strand(ctx, i * 7.4, 4, -Math.PI / 2 + side * 0.7 + (next() - 0.5) * 0.5, 13 + next() * 7, 2);
  ctx.restore();
}

function drawNose(ctx) {
  const next = random(23);
  ctx.save();
  ctx.lineCap = "round";
  ctx.shadowColor = "rgba(30,5,20,0.5)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = "#a01230";
  ctx.beginPath();
  ctx.arc(6, -84, 24, 0, TAU);
  ctx.fill();
  ctx.shadowColor = "transparent";
  for (let i = 0; i < 130; i += 1) {
    const a = next() * TAU;
    const far = Math.sqrt(1 - i / 130) * 23;
    ctx.strokeStyle = ["#c01a3a", "#e32c4b", "#ff5a6e"][Math.floor(next() * 2.2 + (Math.sin(a) < 0 ? 0.7 : 0))];
    ctx.lineWidth = 3.4;
    strand(ctx, 6 + Math.cos(a) * far, -84 + Math.sin(a) * far, a, 7, 1);
  }
  ctx.restore();
}

function drawMouth(ctx, face) {
  const { smile, open, skew } = face;
  const half = 58 - open * 14;
  const left = { x: -half, y: -38 - smile * 13 + skew * 4 };
  const right = { x: half, y: -38 - smile * 13 - skew * 11 };
  const dip = smile * 24;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const lips = () => {
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.quadraticCurveTo(0, -38 + dip * 0.9 - open * 24, right.x, right.y);
    ctx.quadraticCurveTo(right.x * 0.86, -30 + dip + open * 74, 0, -32 + dip + open * 62);
    ctx.quadraticCurveTo(left.x * 0.86, -30 + dip + open * 74, left.x, left.y);
    ctx.closePath();
  };
  lips();
  ctx.fillStyle = PLUM;
  ctx.strokeStyle = PLUM;
  ctx.lineWidth = 10;
  ctx.fill();
  ctx.stroke();
  if (open > 0.3) {
    ctx.save();
    lips();
    ctx.clip();
    ctx.fillStyle = "#ff6f91";
    ctx.beginPath();
    ctx.ellipse(6, -24 + dip + open * 66, 34, 26, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // One tooth, not in the middle.
  const lipY = -38 + dip * 0.42 - open * 11 - smile * 5;
  ctx.fillStyle = "#fff8e2";
  ctx.beginPath();
  ctx.moveTo(-26, lipY - 2);
  ctx.lineTo(-7, lipY);
  ctx.lineTo(-9, lipY + 18);
  ctx.quadraticCurveTo(-17, lipY + 22, -24, lipY + 16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawFace(ctx, face, look, blink) {
  drawMouth(ctx, face);
  drawEye(ctx, LEFT_EYE, look.left, face, blink);
  drawEye(ctx, RIGHT_EYE, look.right, face, blink);
  drawNose(ctx);
  drawBrow(ctx, LEFT_EYE, -1, face);
  drawBrow(ctx, RIGHT_EYE, 1, face);
}

/** One still picture of him. The context's units must already be the sweater's. */
export function drawMomos(ctx, mood = "smirk", look = { x: 0.2, y: 0.55 }) {
  drawWool(ctx);
  drawFace(ctx, MOODS[mood] ?? MOODS.smirk, { left: look, right: { x: look.x * 0.7, y: look.y } }, 0);
}

/**
 * Puts him on a canvas that lies over the sweater. He follows the pointer, blinks, and has moods.
 * @param {HTMLCanvasElement} canvas
 * @param {{ reducedMotion?: boolean }} [options]
 */
export function createMomos(canvas, options = {}) {
  const ctx = canvas.getContext("2d");
  const still = options.reducedMotion === true;
  const face = { ...MOODS.smirk };
  let goal = MOODS.smirk;
  let target = { x: 0.35, y: 0.45 };
  const eyes = [LEFT_EYE, RIGHT_EYE].map((eye) => ({ eye, x: 0.2, y: 0.6, vx: 0, vy: 0 }));
  let wool = null;
  let scale = 0;
  let frame = 0;
  let last = 0;
  let blinkAt = Infinity;
  let blinkTimer = null;
  let destroyed = false;

  function paint(blink) {
    if (!wool || destroyed) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(wool, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, -HEAD.left * scale, -HEAD.top * scale);
    drawFace(ctx, face, { left: eyes[0], right: eyes[1] }, blink);
  }

  function tick(now) {
    frame = 0;
    if (destroyed || document.hidden) return;
    const time = Math.min(0.04, Math.max(0.001, (now - last) / 1000));
    last = now;
    let busy = false;
    for (const key of Object.keys(goal)) {
      const gap = goal[key] - face[key];
      face[key] += gap * Math.min(1, time * 11);
      if (Math.abs(gap) > 0.01) busy = true;
    }
    eyes.forEach((pupil, i) => {
      // Loose pupils: each eye has its own spring, so they never quite agree.
      const stiff = i ? 150 : 95;
      const drag = i ? 11 : 7.5;
      pupil.vx += ((target.x - pupil.x) * stiff - pupil.vx * drag) * time;
      pupil.vy += ((target.y - pupil.y) * stiff - pupil.vy * drag) * time;
      pupil.x += pupil.vx * time;
      pupil.y += pupil.vy * time;
      const far = Math.hypot(pupil.x, pupil.y);
      if (far > 1) {
        pupil.x /= far;
        pupil.y /= far;
        pupil.vx *= -0.35;
        pupil.vy *= -0.35;
      }
      if (Math.abs(pupil.vx) + Math.abs(pupil.vy) > 0.02 || Math.hypot(target.x - pupil.x, target.y - pupil.y) > 0.02) busy = true;
    });
    const since = now - blinkAt;
    const blinking = since >= 0 && since < 190;
    paint(blinking ? Math.sin((since / 190) * Math.PI) : 0);
    if (busy || blinking) ask();
  }

  function ask() {
    if (frame || destroyed || document.hidden) return;
    if (last === 0 || performance.now() - last > 100) last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function change() {
    if (!still) return ask();
    Object.assign(face, goal);
    for (const pupil of eyes) Object.assign(pupil, target);
    paint(0);
  }

  function blinkLater() {
    if (still || destroyed) return;
    blinkTimer = setTimeout(() => {
      blinkAt = performance.now();
      ask();
      blinkLater();
    }, 2200 + Math.random() * 4200);
  }

  function lookAt(x, y) {
    const box = canvas.getBoundingClientRect();
    if (box.width === 0) return;
    const dx = x - (box.left + box.width / 2);
    const dy = y - (box.top + box.height * 0.42);
    const far = Math.hypot(dx, dy) || 1;
    const strength = Math.min(1, far / (box.width * 0.6));
    target = { x: (dx / far) * strength, y: (dy / far) * strength };
    change();
  }

  const onPointer = (event) => lookAt(event.clientX, event.clientY);
  const onVisibility = () => !document.hidden && change();
  if (!still) window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  blinkLater();

  return {
    /** Where the neckline is, in CSS pixels of the canvas's parent, and how big a unit is. */
    place({ x, y, unit }) {
      canvas.style.left = `${x + HEAD.left * unit}px`;
      canvas.style.top = `${y + HEAD.top * unit}px`;
      canvas.style.width = `${HEAD.width * unit}px`;
      canvas.style.height = `${HEAD.height * unit}px`;
      const wanted = unit * Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      if (Math.abs(wanted - scale) < 0.001 && wool) return;
      scale = wanted;
      canvas.width = Math.max(1, Math.round(HEAD.width * scale));
      canvas.height = Math.max(1, Math.round(HEAD.height * scale));
      wool = document.createElement("canvas");
      wool.width = canvas.width;
      wool.height = canvas.height;
      const pen = wool.getContext("2d");
      pen.setTransform(scale, 0, 0, scale, -HEAD.left * scale, -HEAD.top * scale);
      drawWool(pen);
      paint(0);
    },
    mood(name) {
      const next = MOODS[name] ?? MOODS.smirk;
      if (next === goal) return;
      goal = next;
      // A start, and the eyes rattle.
      if (!still) for (const pupil of eyes) pupil.vy -= 9;
      change();
    },
    lookAt,
    destroy() {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(blinkTimer);
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
