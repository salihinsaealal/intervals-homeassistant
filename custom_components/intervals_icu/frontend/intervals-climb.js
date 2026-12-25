// The Climb scene: a rider on a mountain road, moved by the athlete's numbers.

import { cadence, climb, esc } from "./intervals-core.js";

const FOOT = 34; // where the road stands for height 0
const TOP = 262; // the summit
const OPENING = 1.5; // seconds
const TURN = 2 * Math.PI;

/** What sceneSvg draws: climb()'s values, with the form and today's riding. */
export function sceneModel(payload) {
  const { form } = payload?.fitness ?? {};
  return {
    ...climb(payload),
    form: Number.isFinite(form) ? form : null,
    riding: payload?.trained_today === true,
  };
}

const summitText = ({ best, isNewBest }) =>
  isNewBest ? "New best" : best === null ? "" : `Best ${best}`;

/** Why the rider has stopped; nothing for a card that has no numbers at all. */
function stopped(payload, { at, form, riding }, today) {
  if (!today || riding || (at === null && form === null)) return "";
  return payload.next_workout?.date === today ? "Workout planned today." : "Rest day.";
}

/**
 * The card's words, and one label that says all the scene shows. `today` is null
 * once the data is from another day, `notice` says how old it is.
 */
export function words(payload, { today = payload?.today, notice } = {}) {
  const model = sceneModel(payload);
  const race = today ? model.raceText : "";
  const name = model.zone?.name ?? "No form value yet";
  const say = [stopped(payload, model, today), model.zone?.meaning].filter(Boolean).join(" ");
  const parts = [notice, name, say, model.line, summitText(model), race];
  const label = parts
    .filter(Boolean)
    .map((part) => (part.endsWith(".") ? part : `${part}.`))
    .join(" ");
  return { name, say, race, label };
}

// ---------- drawing ----------

/** The road's y at x. It only ever climbs, up to the summit. */
const road = (x) =>
  x <= TOP
    ? 166 - 90 * Math.pow(Math.max(0, x) / TOP, 1.12) - Math.sin(x / 19) * 1.4
    : road(TOP) + (x - TOP) * 0.55;

const roadX = (height) => FOOT + height * (TOP - FOOT);

function roadPath(from, to) {
  let path = "";
  for (let x = from; x < to; x += 4) path += `${path ? "L" : "M"}${x} ${road(x).toFixed(1)}`;
  return `${path || "M"}${path ? "L" : ""}${to} ${road(to).toFixed(1)}`;
}

const cloud = (x, y, scale, opacity) =>
  `<g class="cloud" transform="translate(${x} ${y}) scale(${scale})" fill="var(--cloud)" opacity="${opacity}"><circle r="11"/><circle cx="14" cy="-6" r="14"/><circle cx="30" r="11"/><rect x="-6" width="42" height="11" rx="5.5"/></g>`;

/** Where the knee bends between hip and foot, for a leg of two equal parts. */
function knee(hip, foot, part) {
  const dx = foot[0] - hip[0];
  const dy = foot[1] - hip[1];
  const length = Math.hypot(dx, dy);
  const reach = Math.min(length, 2 * part - 0.01);
  const out = Math.sqrt(part * part - (reach * reach) / 4);
  return [(hip[0] + foot[0]) / 2 + (dy / length) * out, (hip[1] + foot[1]) / 2 - (dx / length) * out];
}

/** The rider: upright when fresh (1), hunched when tired (0). */
function rider(fresh, riding, wheel) {
  const tired = 1 - fresh;
  const hip = [-6, -27.5];
  const hand = [11.5, -23];
  const shoulder = [6 + tired, -35 + tired * 4];
  const head = [shoulder[0] + 4 + tired * 1.5, shoulder[1] - 6 + tired * 3];
  const pedal = (offset) => [-1 + Math.cos(wheel + offset) * 4, -9 + Math.sin(wheel + offset) * 4];
  const leg = (foot, opacity) =>
    `<polyline points="${hip} ${knee(hip, foot, 11.8)} ${foot}" stroke-opacity="${opacity}"/>`;
  const spoke = (x, i) => {
    const angle = wheel * 2.4 + (i * Math.PI) / 3;
    const dx = Math.cos(angle) * 8;
    const dy = Math.sin(angle) * 8;
    return `<line x1="${x - dx}" y1="${-9 - dy}" x2="${x + dx}" y2="${-9 + dy}" stroke-width=".7" stroke-opacity=".6"/>`;
  };
  const rim = (x) =>
    `<circle cx="${x}" cy="-9" r="8.6"/>${[0, 1, 2].map((i) => spoke(x, i)).join("")}`;
  const farFoot = riding ? pedal(Math.PI) : [-9, -0.5]; // on the ground
  return (
    `<g fill="none" stroke="var(--ink)" stroke-linecap="round" stroke-linejoin="round">` +
    `<g stroke-width="1.7">${rim(-13)}${rim(13)}<path d="M-13 -9L-1 -9L9 -21L-5 -21ZM-1 -9L-6 -25M9 -21L13 -9M9 -21L9.5 -23.5L12 -23.5"/></g>` +
    `<g stroke-width="3">${leg(farFoot, 0.55)}${leg(pedal(0), 1)}<polyline points="${hip} ${shoulder} ${hand}"/></g>` +
    `<circle cx="${head[0]}" cy="${head[1]}" r="4" fill="var(--ink)" stroke="none"/></g>`
  );
}

/** 0 at form -40, 1 at 35, as the scene's light and posture go. */
const freshness = (form) => Math.min(1, Math.max(0, (form + 40) / 75));

const cloudCover = (form) => (form === null ? 0 : Math.max(0, 1 - freshness(form) * 1.35));

function sky({ form, rain }, drift) {
  if (form === null) return "";
  const fresh = freshness(form);
  const cover = cloudCover(form);
  const across = (x, speed) => ((((x + drift * speed + 60) % 440) + 440) % 440) - 60;
  const clouds = cover
    ? cloud(across(190, 1), 66, 1.1, cover) +
      cloud(across(40, 0.7), 58, 0.8, cover * 0.85) +
      cloud(across(310, 0.85), 52, 0.95, cover * 0.9)
    : "";
  const drops = Array.from({ length: rain }, (_, i) => {
    const x = (i * 47 + 13) % 320;
    const y = 62 + ((i * 31 + drift * 9) % 62);
    return `<line x1="${x}" y1="${y}" x2="${x - 3}" y2="${y + 8}"/>`;
  }).join("");
  return (
    `<circle class="sun" cx="108" cy="${122 - fresh * 68}" r="16" fill="var(--sun)" opacity="${0.1 + fresh * 0.9}"/>${clouds}` +
    (drops
      ? `<g class="rain" stroke="var(--ink2)" stroke-width="1.6" stroke-linecap="round" opacity=".8">${drops}</g>`
      : "")
  );
}

/**
 * The scene as SVG content. `frame.wheel` is the pedals' angle, `drift` how far
 * the clouds have moved, `progress` the way from the marker (0) to today (1).
 */
export function sceneSvg(model, { wheel, drift, progress }) {
  const { at, marker, change, form, riding, line, id = "sky" } = model;
  const ground = `${roadPath(0, 320)}V190H0Z`;
  const markerX = marker === null ? null : roadX(marker);
  let climber = "";
  if (at !== null) {
    const today = roadX(at);
    const x = markerX === null ? today : markerX + (today - markerX) * progress;
    if (markerX !== null) {
      const fell = change < 0;
      climber +=
        `<path class="stretch" d="${roadPath(Math.min(x, markerX), Math.max(x, markerX))}" fill="none" stroke="var(${fell ? "--ink2" : "--ink"})" stroke-width="3"${fell ? ' stroke-dasharray="3 5"' : ""}/>` +
        `<circle class="marker" cx="${markerX}" cy="${road(markerX)}" r="4.5" fill="var(--card)" stroke="var(--ink)" stroke-width="2"/>`;
    }
    const front = Math.min(TOP, x + 13);
    const slope = (Math.atan2(road(front) - road(x - 13), front - (x - 13)) * 180) / Math.PI;
    const fresh = form === null ? 0.5 : freshness(form);
    climber += `<g class="rider" transform="translate(${x} ${road(x) - 1.5}) rotate(${slope}) scale(1.12)">${rider(fresh, riding, wheel)}</g>`;
  }
  return (
    `<defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="var(--zc)" stop-opacity="0"/><stop offset=".55" stop-color="var(--zc)" stop-opacity=".34"/></linearGradient></defs>` +
    `<rect width="320" height="190" fill="url(#${id})"/>` +
    sky(model, drift) +
    `<path d="M0 150L46 116L82 140L140 98L188 134L320 120V190H0Z" fill="var(--zc)" opacity=".28"/>` +
    `<path d="${ground}" fill="var(--card)"/><path d="${ground}" fill="var(--zc)" opacity=".55"/>` +
    `<path d="${roadPath(0, TOP)}" fill="none" stroke="var(--zc)" stroke-width="2.5" opacity=".55"/>` +
    `<g transform="translate(${TOP} ${road(TOP)})"><line y2="-20" stroke="var(--ink)" stroke-width="2"/><path d="M0 -20L13 -16L0 -12Z" fill="var(--ink)"/></g>` +
    `<text x="${TOP + 4}" y="${road(TOP) + 30}" font-size="11" text-anchor="middle">${esc(summitText(model))}</text>` +
    climber +
    `<text x="12" y="181" font-size="12" font-weight="600">${esc(line)}</text>`
  );
}

// ---------- motion ----------

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

let scenes = 0;

/** Draws a scene into `svg`, and moves it only while someone can see it. */
export class Scene {
  #svg;
  #id = `intervals-sky-${++scenes}`;
  #model = null;
  #mode = "off";
  #seen = false;
  #opened = null; // seconds into the opening; null before there is one
  #wheel = 0.6;
  #drift = 0;
  #request = null;
  #last = null;
  #observer;

  constructor(svg) {
    this.#svg = svg;
    this.#observer = new IntersectionObserver((entries) => {
      this.#seen = entries.at(-1).isIntersecting;
      this.#run();
    });
    this.#observer.observe(svg);
    document.addEventListener("visibilitychange", this.#run);
  }

  /** `mode` is "live", "opening" (stops once the rider is there) or "off". */
  setMotion(mode) {
    this.#mode = mode;
    if (mode === "off") this.#opened = OPENING;
    if (this.#model) this.#draw();
    this.#run();
  }

  update(model) {
    this.#model = { ...model, id: this.#id };
    if (this.#opened === null && model.at !== null) {
      this.#opened = model.marker === null ? OPENING : 0;
    }
    this.#draw();
    this.#run();
  }

  destroy() {
    this.#observer.disconnect();
    document.removeEventListener("visibilitychange", this.#run);
    this.#model = null;
    this.#run();
  }

  #moves() {
    if (!this.#model || this.#mode === "off" || !this.#seen || document.hidden) return false;
    if (this.#opened !== null && this.#opened < OPENING) return true;
    const { at, form, riding } = this.#model;
    if (this.#mode !== "live" || form === null) return false;
    return (riding && at !== null) || cloudCover(form) > 0;
  }

  /** Starts or stops the frames, whichever is due. */
  #run = () => {
    const moves = this.#moves();
    if (moves && this.#request === null) {
      this.#last = null;
      this.#request = requestAnimationFrame(this.#step);
    } else if (!moves && this.#request !== null) {
      cancelAnimationFrame(this.#request);
      this.#request = null;
    }
  };

  #step = (now) => {
    const seconds = this.#last === null ? 0 : Math.max(0, now - this.#last) / 1000;
    this.#last = now;
    const { form, riding } = this.#model;
    if (this.#opened !== null) this.#opened = Math.min(OPENING, this.#opened + seconds);
    if (form !== null) {
      if (riding) this.#wheel += ((seconds * cadence(form)) / 60) * TURN;
      this.#drift += seconds * (4 + Math.max(0, -form) * 0.25);
    }
    this.#draw();
    this.#request = this.#moves() ? requestAnimationFrame(this.#step) : null;
  };

  #draw() {
    this.#svg.innerHTML = sceneSvg(this.#model, {
      wheel: this.#wheel,
      drift: this.#drift,
      progress: ease((this.#opened ?? OPENING) / OPENING),
    });
  }
}

// ---------- the card ----------

// The scene's colour eases from one zone to the next. @property is ignored in a
// shadow root, so it is registered here; without it the colour just changes.
try {
  CSS.registerProperty({
    name: "--zc",
    syntax: "<color>",
    inherits: true,
    initialValue: "#888",
  });
} catch {
  // an older browser, or already registered
}

export const CLIMB_CSS = `
  .climb { --zc: var(--ink2); overflow: hidden; }
  .climb.eases { transition: --zc .6s; }
  .climb .top { position: relative; padding: 16px 16px 0; }
  .climb .head { display: flex; justify-content: space-between; gap: 12px; }
  .climb .zone { font-size: 20px; font-weight: 600; }
  .climb .race { font-size: 14px; font-weight: 600; padding-top: 3px; white-space: nowrap; }
  .climb .say { min-height: 1.45em; font-size: 13px; color: var(--ink2); }
  .climb svg { display: block; width: 100%; height: auto; }
  /* The sky reaches up behind the words, less on a narrow card, where the rider
     at the summit would touch them. */
  .climb .scene { margin-top: max(-34px, -7.5%); }
  .climb svg text { fill: var(--ink); font-family: inherit; }
  .climb.old svg { opacity: .7; }
`;

export function climbBody(payload, ctx) {
  const { name, say, race, label } = words(payload, ctx);
  const { zone } = climb(payload);
  // The card sets a --name-... where the zone's own colour is too faint to read.
  const colour = zone ? `var(--name-${zone.key}, ${zone.colour})` : "var(--ink)";
  return (
    `<div class="top"><div class="head"><div class="zone" style="color:${colour}">${esc(name)}</div>` +
    (race ? `<div class="race">${esc(race)}</div>` : "") +
    `</div><div class="say">${esc(say)}</div></div>` +
    `<div class="scene" role="img" aria-label="${esc(label)}"></div>`
  );
}

/** Puts the scene in the body. `root` outlives it, so the colour can ease. */
export function climbAfter(root, payload, { keep, motion, notice }) {
  const first = !keep.climb;
  if (first) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 320 190");
    const scene = new Scene(svg);
    keep.climb = { svg, scene, destroy: () => scene.destroy() };
  }
  const { svg, scene } = keep.climb;
  const place = root.querySelector(".scene");
  if (svg.parentNode !== place) place.append(svg);

  const model = sceneModel(payload);
  root.classList.toggle("eases", !first && motion !== "off");
  root.classList.toggle("old", Boolean(notice));
  root.style.setProperty("--zc", model.zone?.colour ?? "var(--ink2)");
  scene.setMotion(motion);
  scene.update(model);
}
