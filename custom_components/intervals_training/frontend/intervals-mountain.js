// The mountain: rendered pictures, with everything that moves drawn on a canvas
// over them. Places are shares of the picture's width and height, from
// intervals-road.js, so the drawing fits the picture at any size.

import { RIDER, ROAD } from "./intervals-road.js";
import { freshness } from "./intervals-scene.js";

const HERE = new URL(".", import.meta.url);
const RATIO = 0.72; // the picture's height for a width of 1
const HOUSE = [0.7475, 0.752]; // its chimney
const LIGHTS = ["day", "dusk", "night", "grey"];
const LONGEST = 60; // seconds at most before a picture that failed is asked for again
const REST = 5; // seconds at the top before the ride starts again
const TIRED = -22; // the form below which the rider hangs their head

// The zone's colour as light on the road, brighter than the card's own.
const GLOW = {
  high_risk: "#ff6377",
  optimal: "#2fd9c4",
  grey: "#e6edf2",
  fresh: "#5fa8ff",
  transition: "#ffc02e",
};
// The rider is rendered by day only, and takes the colour of other lights here.
const TINT = { dusk: "#dcb0a2", grey: "#a9b0b5", night: "#66779c" };
const SHADE = { day: 1, grey: 0.86, dusk: 0.74, night: 0.5 };
const RED = [211, 32, 44];
const WHITE = [240, 241, 240];
const GOLD = [255, 190, 46];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const part = (value) => value - Math.floor(value);
/** The same "random" number from 0 to 1 every time. */
const noise = (i, k) => part(Math.sin(i * k + 1) * 43758.5453);

export const VIEW_HTML =
  LIGHTS.map((light) => `<div class="sky ${light}"></div>`).join("") +
  `<div class="clouds"><i></i><i></i><i></i><i></i></div>` +
  `<div class="box"><div class="ground"></div>${LIGHTS.map((light) => `<img class="${light}" alt="">`).join("")}</div>` +
  `<svg class="leads"></svg><canvas></canvas>` +
  ["now", "was", "best"].map((key) => `<div class="tag ${key}"><b></b><span></span></div>`).join("");

export const MOUNTAIN_CSS = `
  .view { position: relative; overflow: hidden; height: 400px; color: #1a1e21; transition: color .6s; }
  .view.white { color: #fff; }
  .view > canvas, .view > .leads, .view > .clouds, .view > .sky { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .view > .sky { opacity: 0; transition: opacity .8s; }
  .view > .sky.day { background: linear-gradient(#cbd9e3, #eef0ed 72%); }
  .view > .sky.dusk { background: linear-gradient(#3a3c55, #6d5a66 70%, #7a6261); }
  .view > .sky.night { background: linear-gradient(#0d1118, #1b222d); }
  .view > .sky.grey { background: linear-gradient(#a5afb6, #cdd1d1); }
  .view .box { position: absolute; }
  .view .box img { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; transition: opacity .8s; }
  .view .ground { position: absolute; left: 3%; right: 3%; top: 60%; height: 42%; background: radial-gradient(closest-side, #000a, #0000); opacity: .34; }
  ${LIGHTS.map((light) => `.view.${light} .sky.${light}, .view.${light} .box img.${light}`).join(", ")} { opacity: 1; }
  .view .clouds { opacity: 0; transition: opacity 1.2s; }
  .view .clouds i { position: absolute; left: 0; top: -4%; width: 46%; height: 30%; border-radius: 50%; background: radial-gradient(closest-side, #fffc, #fff0); animation: intervals-cloud 70s ease-in-out infinite alternate; }
  .view .clouds i:nth-child(2) { left: 46%; top: -10%; width: 58%; animation-duration: 95s; }
  .view .clouds i:nth-child(3) { left: 22%; top: 8%; width: 34%; opacity: .7; animation-duration: 55s; }
  .view .clouds i:nth-child(4) { left: 70%; top: 9%; width: 38%; opacity: .6; animation-duration: 80s; }
  .view.still .clouds i { animation-play-state: paused; }
  @keyframes intervals-cloud { from { transform: translateX(-9%); } to { transform: translateX(14%); } }
  .view .tag { position: absolute; left: 0; top: 0; line-height: 1.15; font-size: 14px; font-weight: 500; white-space: nowrap; }
  .view .tag b { display: block; font-size: 27px; font-weight: 700; }
  .view.narrow .tag { font-size: 13px; }
  .view.narrow .tag b { font-size: 21px; }
  .view .tag[hidden] { display: none; }
  .view.bare .tag, .view.bare .leads, .view.bare .box { visibility: hidden; }
  .view .leads path { fill: none; stroke: currentColor; opacity: .55; }
  .view .leads circle { fill: currentColor; }
`;

/** Draws the mountain into `view`, and moves it only while someone can see it. */
export class Mountain {
  #view;
  #pen;
  #canvas;
  #starry = null; // { width, stars }: the stars that can be seen
  #small; // one picture of the rider, while it takes the colour of the light
  #model = null;
  #sky = { light: null, cloud: 0, falls: "" };
  #mode = "off";
  #seen = false;
  #gone = false;
  #request = null;
  #last = null;
  #time = 0;
  #pictures = new Map(); // name -> { image, ready, timer }
  #shown = null; // the light whose mountain can be seen, null before the first
  #onWhite;
  #sizes;
  #visible;
  #width = 0; // of the view
  #height = 0;
  #x = 0; // the picture in the view
  #y = 0;
  #w = 0;
  #h = 0;
  #unit = 0; // a metre or so: the scene's own unit, in pixels
  #now = 0; // places on the road, 0 at its foot and 1 at its end
  #was = null;
  #from = 0;
  #at = 0;
  #speed = 0;
  #born = 0; // seconds since the ride began
  #waited = 0; // seconds since it ended
  #ridden = false; // the first ride is over
  #glow = 0;
  #sparks = [];

  /** `onWhite` is told whether words over the scene have to be white. */
  constructor(view, onWhite) {
    this.#view = view;
    this.#onWhite = onWhite;
    view.classList.toggle("bare", true);
    this.#canvas = view.querySelector("canvas");
    this.#pen = this.#canvas.getContext("2d");
    this.#sizes = new ResizeObserver(() => this.#arrange());
    this.#sizes.observe(view);
    this.#visible = new IntersectionObserver((entries) => {
      this.#seen = entries.at(-1).isIntersecting;
      this.#run();
    });
    this.#visible.observe(view);
    document.addEventListener("visibilitychange", this.#run);
  }

  /** Where the rider is on the road, for tests and nothing else. */
  get at() {
    return this.#at;
  }

  /** `mode` is "live", "opening" (stops once the rider is there) or "off". */
  setMotion(mode) {
    if (mode === this.#mode) return;
    this.#mode = mode;
    if (mode === "off") this.#arrive();
    this.#draw(0);
    this.#run();
  }

  setSky(sky) {
    const { light, cloud, falls } = this.#sky;
    if (sky.light === light && sky.cloud === cloud && sky.falls === falls) return;
    this.#sky = sky;
    this.#light(sky.light);
    const thin = { night: 0.12, dusk: 0.35 }[sky.light] ?? 1;
    this.#view.querySelector(".clouds").style.opacity = sky.cloud * thin;
    this.#draw(0);
  }

  update(model) {
    const first = this.#model === null || this.#model.at === null;
    this.#model = model;
    this.#now = (model.at ?? 0) * ROAD.end;
    this.#was = model.marker === null ? null : model.marker * ROAD.end;
    this.#from = clamp(Math.min(this.#was ?? 1, this.#now - 0.3), 0, 1);
    if (first && this.#mode !== "off") this.#start();
    else if (this.#ridden || this.#mode === "off") this.#at = this.#now;
    else this.#at = Math.min(this.#at, this.#now);
    this.#arrange();
    this.#run();
  }

  destroy() {
    this.#gone = true;
    this.#sizes.disconnect();
    this.#visible.disconnect();
    document.removeEventListener("visibilitychange", this.#run);
    this.#run();
    for (const { timer } of this.#pictures.values()) clearTimeout(timer);
    this.#pictures.clear();
  }

  // ---------- pictures ----------

  /** A picture's image once it can be drawn at once, else null while it loads. */
  #picture(name, then) {
    let entry = this.#pictures.get(name);
    if (!entry) {
      entry = { image: null, ready: false, timer: null };
      this.#pictures.set(name, entry);
      this.#load(name, entry, then, 0);
    }
    return entry.ready ? entry.image : null;
  }

  /** Asks for a picture, and again after ever longer waits when it fails. */
  #load(name, entry, then, tries) {
    const url = new URL(name, HERE);
    // Always another address: a browser or a proxy may keep a "not found" for hours,
    // as from a page opened while Home Assistant was starting.
    if (tries) url.search = `again=${Date.now()}`;
    const image = new Image();
    entry.image = image;
    image.src = url.href;
    // Unpacked before it is drawn, or its first frame would be late. Some browsers
    // refuse to unpack a picture that has loaded and can be drawn all the same.
    image
      .decode()
      .catch((error) => {
        if (!(image.complete && image.naturalWidth)) throw error;
      })
      .then(
        () => {
          if (this.#gone) return;
          entry.ready = true;
          then?.();
          this.#draw(0);
        },
        () => {
          if (this.#gone) return;
          const wait = Math.min(LONGEST, 2 ** tries);
          entry.timer = setTimeout(() => this.#load(name, entry, then, tries + 1), wait * 1000);
        },
      );
  }

  /** Changes to another light once its picture is there, not before. */
  #light(light) {
    const show = () => {
      if (this.#sky.light !== light) return; // it changed again
      const image = this.#view.querySelector(".box").querySelector(`.${light}`);
      if (!image.src) image.src = this.#pictures.get(`mountain-${light}.webp`).image.src;
      this.#view.classList.toggle("bare", false);
      this.#shown = light;
      this.#wear(light);
    };
    if (this.#picture(`mountain-${light}.webp`, show)) show();
    // With no mountain yet, the sky and the colour of the words need not wait.
    else if (!this.#shown) this.#wear(light);
  }

  #wear(light) {
    const { classList } = this.#view;
    const white = light === "dusk" || light === "night";
    for (const other of LIGHTS) classList.toggle(other, other === light);
    classList.toggle("white", white);
    this.#onWhite?.(white);
  }

  get #kind() {
    const { form } = this.#model;
    return form !== null && form < TIRED ? "tired" : "fresh";
  }

  #sheet = (n) => this.#picture(`rider-${this.#kind}-${n}.webp`);

  /** The number of the rider's picture for a place on the road. */
  #frame(at) {
    const { use } = RIDER;
    return use[clamp(Math.floor(at * use.length), 0, use.length - 1)];
  }

  /** Asks for every picture of the ride ahead; true once they are all there. */
  #ready() {
    const { use, sheet } = RIDER;
    const sheets = new Set();
    const to = Math.min(use.length - 1, Math.ceil(this.#now * use.length));
    for (let i = Math.floor(this.#from * use.length); i <= to; i++) {
      sheets.add(Math.floor(use[i] / sheet));
    }
    const all = [this.#picture("rider-rest.webp"), ...[...sheets].map(this.#sheet)];
    return all.every(Boolean);
  }

  // ---------- motion ----------

  #start() {
    this.#at = this.#from;
    this.#speed = 0;
    this.#born = 0;
    this.#waited = 0;
  }

  #arrive() {
    this.#at = this.#now;
    this.#waited = 1;
    this.#ridden = true;
    this.#sparks = [];
  }

  #moves() {
    if (this.#gone || !this.#model || !this.#seen || document.hidden) return false;
    if (this.#mode === "live") return true;
    if (this.#mode !== "opening" || this.#model.at === null) return false;
    return !this.#ridden || this.#waited < 0.5 || this.#sparks.length > 0;
  }

  /** Starts or stops the frames, whichever is due. */
  #run = () => {
    const moves = this.#moves();
    this.#view.classList.toggle("still", !moves);
    if (moves && this.#request === null) {
      this.#last = null;
      this.#request = requestAnimationFrame(this.#step);
    } else if (!moves && this.#request !== null) {
      cancelAnimationFrame(this.#request);
      this.#request = null;
    }
  };

  #step = (now) => {
    this.#request = null;
    // All frames while the rider moves; half of them are enough for flags.
    const due = this.#last === null || this.#at < this.#now || now - this.#last > 31;
    if (due) {
      const seconds = this.#last === null ? 0 : clamp((now - this.#last) / 1000, 0, 0.1);
      this.#last = now;
      this.#ride(seconds);
      this.#draw(seconds);
    }
    if (this.#moves()) this.#request = requestAnimationFrame(this.#step);
    else this.#view.classList.toggle("still", true);
  };

  #ride(seconds) {
    const { at, form, riding, isNewBest } = this.#model;
    if (at === null || !this.#shown || !this.#ready()) return;
    this.#born += seconds;
    if (this.#at < this.#now) {
      // They speed up, hold their pace, and brake for the place they have reached.
      const top = 0.026 + 0.03 * freshness(form);
      const brake = Math.sqrt(0.056 * (this.#now - this.#at)) + 0.0015;
      this.#speed = Math.min(this.#speed + 0.036 * seconds, top, brake);
      this.#at = Math.min(this.#now, this.#at + this.#speed * seconds);
      if (this.#at >= this.#now) {
        this.#waited = 0;
        if (isNewBest && !this.#ridden) this.#burst();
        this.#ridden = true;
      }
      return;
    }
    this.#ridden = true;
    this.#waited += seconds;
    if (riding && this.#mode === "live" && this.#waited > REST + 0.5) this.#start();
  }

  // ---------- layout ----------

  #point(at) {
    const { road } = ROAD;
    const i = clamp(at, 0, 1) * (road.length - 1);
    const k = Math.min(road.length - 2, Math.floor(i));
    const [a, b] = [road[k], road[k + 1]];
    return [(a[0] + (b[0] - a[0]) * (i - k)) * this.#w, (a[1] + (b[1] - a[1]) * (i - k)) * this.#h];
  }

  #arrange() {
    const width = this.#view.clientWidth;
    if (!width || !this.#model || this.#gone) return;
    const narrow = width < 560;
    const height = Math.round(narrow ? Math.min(430, width * 1.03) : clamp(width * 0.64, 400, 590));
    this.#width = width;
    this.#height = height;
    this.#view.style.height = `${height}px`;
    this.#view.classList.toggle("narrow", narrow);
    this.#w = narrow
      ? Math.min(width * 1.1, (height - 60) / RATIO)
      : Math.min((height * 1.04) / RATIO, width * 0.94);
    this.#h = this.#w * RATIO;
    this.#x = (width - this.#w) / 2 + (narrow ? 0 : width * 0.01);
    this.#y = height - this.#h;
    this.#unit = this.#w * ROAD.unit;
    Object.assign(this.#view.querySelector(".box").style, {
      left: `${this.#x}px`,
      top: `${this.#y}px`,
      width: `${this.#w}px`,
      height: `${this.#h}px`,
    });
    const sharp = Math.min(globalThis.devicePixelRatio || 1, 2);
    const [across, down] = [Math.round(width * sharp), Math.round(height * sharp)];
    if (this.#canvas.width !== across) this.#canvas.width = across;
    if (this.#canvas.height !== down) this.#canvas.height = down;
    this.#labels(narrow);
    this.#draw(0);
  }

  /** The numbers, each joined to its place by a thin line. */
  #labels(narrow) {
    const { at, best, isNewBest, change, fitness } = this.#model;
    const [W, H, u] = [this.#width, this.#height, this.#unit];
    const place = ([x, y]) => [x + this.#x, y + this.#y];
    let lines = "";
    const put = (key, number, name, from, corner, [x, y], side) => {
      const tag = this.#view.querySelector(`.${key}`);
      tag.querySelector("b").textContent = `${number}`;
      tag.querySelector("span").textContent = name;
      tag.hidden = false;
      const left = clamp(side < 0 ? x - tag.offsetWidth - 8 : x + 8, 6, W - tag.offsetWidth - 6);
      tag.style.transform = `translate(${Math.round(left)}px, ${Math.round(clamp(y - 15, 4, H - 50))}px)`;
      const path = [from, corner, [x, y]].map((p) => p.map((v) => v.toFixed(1)));
      lines += `<path d="M${path.join("L")}"/><circle cx="${path[0][0]}" cy="${path[0][1]}" r="3.2"/>`;
    };
    for (const key of ["now", "was", "best"]) this.#view.querySelector(`.${key}`).hidden = true;

    // The words at the top left need their place too.
    const words = this.#view.parentNode?.parentNode?.querySelector(".words");
    const under = (words?.offsetTop ?? 0) + (words?.offsetHeight ?? 0) + 22;
    let beside = null; // the height of the other label on the right
    if (this.#was !== null && !narrow && Math.abs(this.#was - this.#now) > 0.02) {
      const old = place(this.#point(this.#was));
      const x = this.#x + this.#w * 0.87;
      const y = Math.min(old[1] - this.#h * 0.1, this.#y + this.#h * 0.5);
      beside = y;
      put("was", fitness - change, "6 weeks ago", old, [old[0] + Math.abs(old[1] - y), y], [x, y], 1);
    }
    // At a new best the finish says it already, and beside it there is no room.
    if (at !== null && !isNewBest && !(narrow && this.#now > 0.8)) {
      const me = place(this.#point(this.#now));
      // On a phone the finish is in the way of a line from the right half to the left.
      const left = me[0] < (narrow ? W * 0.46 : this.#x + this.#w * 0.62);
      let edge = this.#x + this.#w * (left ? 0.13 : 0.88);
      let y = Math.max(left ? under : 0, me[1] - u * 1.75);
      if (narrow && left) [edge, y] = [84, Math.max(under, this.#y + this.#h * 0.13)];
      else if (narrow) [edge, y] = [Math.max(me[0] + 8, W - 112), Math.min(this.#y + this.#h * 0.3, me[1] - u * 0.6)];
      if (!left && beside !== null && Math.abs(y - beside) < 58) y = beside + 58;
      put("now", fitness, "Fitness today", me, [me[0], y], [edge, y], left ? -1 : 1);
    }
    if (best !== null) {
      const corner = ROAD.clock[1];
      const top = place([corner[0] * this.#w + u * 0.1, corner[1] * this.#h - u * 0.2]);
      const y = top[1] - u * 0.3; // over the flags
      const x = top[0] + u * 1.45;
      put("best", isNewBest ? fitness : best, isNewBest ? "New best" : "Best", top, [top[0] + u * 0.3, y], [x, y], 1);
    }
    this.#view.querySelector(".leads").innerHTML = lines;
  }

  // ---------- drawing ----------

  #draw(seconds) {
    if (!this.#model || !this.#w || this.#gone) return;
    const p = this.#pen;
    const sharp = this.#canvas.width / this.#width;
    const { at, form } = this.#model;
    const { cloud, falls } = this.#sky;
    const light = this.#shown;
    this.#time += seconds;
    p.setTransform(sharp, 0, 0, sharp, 0, 0);
    p.globalAlpha = 1;
    p.clearRect(0, 0, this.#width, this.#height);
    if (!light) return; // nothing without the mountain under it
    p.lineCap = "round";
    p.lineJoin = "round";
    if (light === "night" && cloud < 1) this.#stars(p);
    p.save();
    p.translate(this.#x, this.#y);
    if (light === "day" && cloud < 0.5) this.#birds(p);
    this.#smoke(p);
    this.#clock(p);
    this.#flags(p, falls ? 1.9 : 1);
    if (at !== null) {
      this.#lightRoad(p, seconds, freshness(form));
      this.#cyclist(p);
    }
    this.#confetti(p, seconds);
    p.restore();
    if (falls) this.#fall(p, falls);
    p.globalAlpha = 1;
  }

  #trace(p, from, to) {
    const n = Math.max(2, Math.ceil(Math.abs(to - from) * 200));
    p.beginPath();
    for (let i = 0; i <= n; i++) p[i ? "lineTo" : "moveTo"](...this.#point(from + ((to - from) * i) / n));
  }

  #lightRoad(p, seconds, fresh) {
    const [now, was] = [this.#now, this.#was];
    const colour = GLOW[this.#model.zone?.key] ?? GLOW.grey;
    const px = Math.max(0.7, this.#w / 1000);
    const line = (style, alpha, width) => {
      p.strokeStyle = style;
      p.globalAlpha = alpha;
      p.lineWidth = width * px;
      p.stroke();
    };
    this.#trace(p, 0, now);
    line("#0c0f12", 0.5, 4.4);
    line(colour, 0.42, 2);
    if (was !== null && Math.abs(now - was) > 0.01) {
      if (was > now) {
        this.#trace(p, now, was); // lost since then
        p.setLineDash([5 * px, 8 * px]);
        line("#fff", 0.75, 2.2);
        p.setLineDash([]);
      } else {
        this.#trace(p, was, now); // gained since then
        line(colour, 0.2, 15);
        line(colour, 0.95, 3.6);
      }
      const [x, y] = this.#point(was);
      p.beginPath();
      p.ellipse(x, y, 8 * px, 4.6 * px, 0, 0, 7);
      p.globalAlpha = 1;
      p.fillStyle = "#15191d";
      p.fill();
      line("#fff", 1, 2.2);
    }
    if (this.#mode !== "live") return;
    // Light that runs up to the rider, faster when fresh.
    const [gap, tail, steps] = [0.105, 0.045, 8];
    this.#glow = (this.#glow + seconds * (0.05 + 0.07 * fresh)) % gap;
    for (let head = this.#glow; head < now + tail; head += gap) {
      for (let k = 0; k < steps; k++) {
        const from = head - tail * (1 - k / steps);
        const to = from + tail / steps;
        if (from < 0 || to > now) continue;
        const share = (k + 1) / steps;
        this.#trace(p, from, to);
        line(colour, 0.17 * share, 12);
        line(k < 6 ? colour : "#f7fffd", share * share, 3.4);
      }
    }
  }

  /** One picture of the rider from a sheet, in the colour of the light. */
  #tile(p, sheet, i, columns, alpha, [x, y], size) {
    if (!sheet || alpha <= 0) return;
    const tile = sheet.width / columns;
    let from = [sheet, (i % columns) * tile, Math.floor(i / columns) * tile];
    const colour = TINT[this.#shown];
    if (colour) {
      if (!this.#small) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = tile;
        this.#small = { canvas, pen: canvas.getContext("2d") };
      }
      const { canvas, pen, shows } = this.#small;
      if (shows?.sheet !== sheet || shows.i !== i || shows.colour !== colour) {
        const put = () => pen.drawImage(...from, tile, tile, 0, 0, tile, tile);
        pen.globalCompositeOperation = "source-over";
        pen.clearRect(0, 0, tile, tile);
        put();
        pen.globalCompositeOperation = "multiply";
        pen.fillStyle = colour;
        pen.fillRect(0, 0, tile, tile);
        pen.globalCompositeOperation = "destination-in";
        put();
        this.#small.shows = { sheet, i, colour };
      }
      from = [canvas, 0, 0];
    }
    p.globalAlpha = alpha;
    p.imageSmoothingQuality = "high";
    const [ax, ay] = RIDER.anchor;
    p.drawImage(...from, tile, tile, x - ax * size, y - ay * size, size, size);
  }

  #cyclist(p) {
    if (!this.#ready()) return;
    const u = this.#unit;
    const night = this.#shown === "night";
    const moving = this.#mode !== "off";
    const going = moving && this.#at < this.#now;
    const place = this.#point(this.#at);
    const size = RIDER.tile * this.#w;
    const heading = ROAD.heading[Math.round(this.#at * (ROAD.heading.length - 1))];
    const again = moving && this.#mode === "live" && this.#model.riding;
    const alpha = Math.min(
      moving ? clamp(this.#born / 0.6, this.#ridden && !again ? 1 : 0, 1) : 1,
      again && !going ? clamp(1 - (this.#waited - REST) / 0.5, 0, 1) : 1,
    );
    const glow = (x, y, radius, inner, outer, strength, flat = 1) => {
      const g = p.createRadialGradient(0, 0, 0, 0, 0, radius);
      g.addColorStop(0, inner);
      g.addColorStop(1, outer);
      p.save();
      p.globalAlpha = strength * alpha;
      p.fillStyle = g;
      p.translate(x, y);
      p.scale(1, flat);
      p.fillRect(-radius, -radius, 2 * radius, 2 * radius);
      p.restore();
    };
    if (night && going) {
      const [x, y] = this.#point(Math.min(1, this.#at + 0.05));
      glow(x, y, u * 1.3, "#fff2d0", "#fff2d000", 0.42, 0.5);
    }
    // From the last turn of the pedals to a foot on the ground.
    const down = going ? 0 : moving ? clamp(this.#waited / 0.35, 0, 1) : 1;
    const frame = this.#frame(this.#at);
    if (down < 1) {
      const sheet = this.#sheet(Math.floor(frame / RIDER.sheet));
      this.#tile(p, sheet, frame % RIDER.sheet, RIDER.columns, alpha * (1 - down ** 3), place, size);
    }
    const stand = clamp(Math.round(heading / RIDER.rest), 0, RIDER.rests - 1);
    this.#tile(p, this.#picture("rider-rest.webp"), stand, RIDER.restColumns, alpha * down, place, size);
    if (night) {
      const back = Math.cos((heading * Math.PI) / 180) * u * 0.42;
      const on = Math.sin(this.#time * 9) > 0 || !moving;
      glow(place[0] - back, place[1] - u * 0.76, u * 0.15, "#ff4a4a", "#ff2a2a00", on ? 0.95 : 0.3);
    }
    p.globalAlpha = 1;
  }

  /** The best fitness, on the clock of the finish. */
  #clock(p) {
    const { best, isNewBest, fitness } = this.#model;
    const number = isNewBest ? fitness : best;
    if (number === null) return;
    const [a, b, , d] = ROAD.clock.map(([x, y]) => [x * this.#w, y * this.#h]);
    p.save();
    // Drawn on a board of 100 by 64, which leans as the arch does.
    p.transform((b[0] - a[0]) / 100, (b[1] - a[1]) / 100, (d[0] - a[0]) / 64, (d[1] - a[1]) / 64, a[0], a[1]);
    p.globalAlpha = 1;
    p.fillStyle = isNewBest ? "#ffd257" : "#ffb02e";
    p.font = `700 ${`${number}`.length > 2 ? 42 : 56}px Roboto, "Helvetica Neue", Arial, sans-serif`;
    p.textAlign = "center";
    p.textBaseline = "middle";
    p.fillText(`${number}`, 50, 35);
    p.restore();
  }

  /** Tall feather flags beside the finish. */
  #flags(p, wind) {
    const u = this.#unit;
    const t = this.#time * 4.4 * wind;
    const shade = SHADE[this.#shown] ?? 1;
    const rows = 26;
    const tall = u * 1.32;
    ROAD.feathers.forEach(([fx, fy], i) => {
      const [x, y] = [fx * this.#w, fy * this.#h];
      const bend = (k) => k ** 3 * u * 0.13 * (1 + 0.12 * Math.sin(t * 0.4 + i));
      const at = (k) => [x + bend(k), y - k * tall];
      p.globalAlpha = 1;
      p.beginPath();
      for (let k = 0; k <= 12; k++) p[k ? "lineTo" : "moveTo"](...at(k / 12));
      p.strokeStyle = `rgb(${[62, 68, 74].map((v) => v * shade).join()})`;
      p.lineWidth = Math.max(1, u * 0.028);
      p.stroke();
      const wide = (k) => u * 0.31 * Math.min(1, ((1 - k) * 5) ** 0.6) * clamp(0.62 + (k - 0.2) * 2.4, 0, 1);
      const wave = (k) => Math.sin(k * 7 - t + i * 1.7) * u * 0.022;
      const colour = this.#model.isNewBest ? GOLD : i % 2 ? WHITE : RED;
      const other = this.#model.isNewBest || i % 2 ? RED : WHITE;
      for (let r = 0; r < rows; r++) {
        const [k, n] = [0.2 + (0.8 * r) / rows, 0.2 + (0.8 * (r + 1.25)) / rows];
        const top = Math.min(1, n);
        const [x0, y0] = at(k);
        const [x1, y1] = at(top);
        const lit = shade * (0.9 + 0.14 * Math.cos(k * 7 - t + i * 1.7));
        const band = k > 0.36 && k < 0.44;
        p.beginPath();
        p.moveTo(x0, y0);
        p.lineTo(x0 + wide(k) + wave(k), y0 + u * 0.03);
        p.lineTo(x1 + wide(top) + wave(top), y1 + u * 0.03);
        p.lineTo(x1, y1);
        p.closePath();
        p.fillStyle = `rgb(${(band ? other : colour).map((v) => Math.min(255, Math.round(v * lit))).join()})`;
        p.fill();
      }
    });
  }

  #smoke(p) {
    const u = this.#unit;
    for (let i = 0; i < 7; i++) {
      const age = part(this.#time * 0.16 + i / 7);
      const x = HOUSE[0] * this.#w + age * u * 0.9 + Math.sin(age * 6 + i) * u * 0.08;
      const y = HOUSE[1] * this.#h - age * u * 1.35;
      const r = u * (0.05 + age * 0.2);
      const g = p.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, this.#shown === "night" ? "#8995a6" : "#ffffff");
      g.addColorStop(1, "#ffffff00");
      p.globalAlpha = 0.34 * (1 - age) * Math.min(1, age * 8);
      p.fillStyle = g;
      p.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }

  #birds(p) {
    const [u, t] = [this.#unit, this.#time];
    p.strokeStyle = "#2c3a44";
    p.lineWidth = Math.max(1, u * 0.028);
    p.globalAlpha = 0.7;
    for (let i = 0; i < 4; i++) {
      const a = t * 0.16 + i * 0.42 + 1;
      const x = this.#w * (0.24 + Math.cos(a) * (0.1 + i * 0.02));
      const y = this.#h * (0.3 + Math.sin(a) * 0.05 + i * 0.012);
      const flap = Math.sin(t * 7 + i * 2) * 0.5 * (Math.sin(t * 0.8 + i) > -0.2 ? 1 : 0.1);
      const w = u * 0.14;
      p.beginPath();
      p.moveTo(x - w, y - w * flap);
      p.quadraticCurveTo(x - w * 0.4, y - w * 0.35, x, y);
      p.quadraticCurveTo(x + w * 0.4, y - w * 0.35, x + w, y - w * flap);
      p.stroke();
    }
  }

  /** Where stars are: those the mountain hides are left out, once for each size. */
  #openSky() {
    const mountain = this.#picture("mountain-night.webp");
    if (!mountain) return [];
    if (this.#starry?.width === this.#width) return this.#starry.stars;
    const [W, H] = [160, Math.round(160 * RATIO)];
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    pen.drawImage(mountain, 0, 0, W, H);
    const { data } = pen.getImageData(0, 0, W, H);
    const hidden = (x, y) => {
      const [i, j] = [((x - this.#x) / this.#w) * W, ((y - this.#y) / this.#h) * H].map(Math.floor);
      return i >= 0 && j >= 0 && i < W && j < H && data[(j * W + i) * 4 + 3] > 20;
    };
    const stars = [];
    for (let i = 0; i < 110; i++) {
      const x = noise(i, 12.9) * this.#width;
      const y = noise(i, 78.2) ** 1.4 * this.#height * 0.62;
      if (!hidden(x, y)) stars.push([x, y, i]);
    }
    this.#starry = { width: this.#width, stars };
    return stars;
  }

  #stars(p) {
    p.fillStyle = "#fff";
    for (const [x, y, i] of this.#openSky()) {
      const twinkle = 0.65 + 0.35 * Math.sin(this.#time * (0.6 + noise(i, 5.1) * 1.6) + i);
      p.globalAlpha = (0.25 + 0.5 * noise(i, 3.3)) * twinkle;
      p.beginPath();
      p.arc(x, y, 0.5 + noise(i, 9.7) * 0.8, 0, 7);
      p.fill();
    }
  }

  #fall(p, kind) {
    const snow = kind === "snow";
    const [W, H] = [this.#width, this.#height];
    p.strokeStyle = p.fillStyle = "#f2f6f8";
    p.lineWidth = 1;
    for (const near of [0, 1]) {
      p.globalAlpha = (near ? 0.5 : 0.26) * (snow ? 1.6 : 1);
      p.beginPath();
      for (let i = near; i < 130; i += 2) {
        const size = 0.6 + noise(i, 37.7) * 0.7;
        const fallen = noise(i, 78.2) + this.#time * size * (snow ? 0.16 : 1.7);
        const x = part(noise(i, 12.9) + Math.floor(fallen) * 0.37) * W;
        const y = part(fallen) * H * 1.1 - H * 0.04;
        if (snow) {
          const drift = Math.sin(this.#time * 0.9 + i) * 8;
          p.moveTo(x + drift + size * 1.7, y);
          p.arc(x + drift, y, size * 1.7, 0, 7);
        } else {
          p.moveTo(x, y);
          p.lineTo(x - H * 0.0056 * size, y + H * 0.035 * size);
        }
      }
      p[snow ? "fill" : "stroke"]();
    }
  }

  /** Confetti from the finish, once, for a new best. */
  #burst() {
    const u = this.#unit;
    const [x, y] = [ROAD.clock[0][0] * this.#w, ROAD.clock[0][1] * this.#h];
    this.#sparks = Array.from({ length: 70 }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const speed = u * (2 + Math.random() * 3.4);
      return {
        x,
        y,
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        life: 1.6 + Math.random(),
        colour: ["#ffc02e", "#ffffff", "#d3202c", "#2fd9c4"][i % 4],
        turn: Math.random() * 6,
      };
    });
  }

  #confetti(p, seconds) {
    if (!this.#sparks.length) return;
    const u = this.#unit;
    this.#sparks = this.#sparks.filter((spark) => (spark.life -= seconds) > 0);
    for (const spark of this.#sparks) {
      spark.dx *= 1 - seconds * 0.9;
      spark.dy = (spark.dy + u * 4.4 * seconds) * (1 - seconds * 0.9);
      spark.x += spark.dx * seconds;
      spark.y += spark.dy * seconds;
      p.save();
      p.translate(spark.x, spark.y);
      p.rotate(spark.turn + spark.life * 5);
      p.globalAlpha = Math.min(1, spark.life * 1.5);
      p.fillStyle = spark.colour;
      p.fillRect(-u * 0.05, -u * 0.025, u * 0.1, u * 0.05 * (1 + Math.sin(spark.life * 14)));
      p.restore();
    }
  }
}
