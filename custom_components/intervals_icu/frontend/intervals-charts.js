// The graphs: numbers in, SVG or HTML out, and the part of Trends that answers to
// touch, pointer and keys.

import { RANGES, ZONES, dayWord, duration, esc, rangeOf, slice } from "./intervals-core.js";

const known = Number.isFinite;

/** A number with its sign, using a real minus. */
export function signed(value) {
  const whole = Math.round(value);
  return `${whole > 0 ? "+" : whole < 0 ? "−" : ""}${Math.abs(whole)}`;
}

const picture = (width, height, label, content, top = 0) =>
  `<svg viewBox="0 ${top} ${width} ${height}" role="img" aria-label="${esc(label)}">${content}</svg>`;

/** The width to draw at. Not laid out yet, it has none: a ResizeObserver will tell. */
const widthOf = (element) => element.clientWidth || 300;

// ---------- fitness, fatigue and form over time ----------

const LEFT = 36; // room for the scale
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 22; // room for the days
const HEIGHTS = { fitness: 200, form: 180 };

// Where one form zone ends and the next begins, as in the integration.
const LIMITS = [-30, -10, 5, 20];
function zoneOf(form) {
  const whole = Math.round(form);
  const [risk, grey, fresh, over] = LIMITS;
  return ZONES[whole < risk ? 0 : whole < grey ? 1 : whole <= fresh ? 2 : whole <= over ? 3 : 4];
}

const SERIES = {
  fitness: [
    { key: "ctl", name: "Fitness", colour: "var(--low)" },
    { key: "atl", name: "Fatigue", colour: "var(--fatigue)" },
  ],
  form: [{ key: "form", name: "Form", colour: "var(--ink)" }],
};

/** Every day of a slice once: its values, whether planned, and its x. */
export function trendPoints({ past, planned }, width) {
  const days = [
    ...past.map((row) => [row, false]),
    ...planned.slice(past.length ? 1 : 0).map((row) => [row, true]), // the first joins the two
  ];
  if (!days.length) return [];
  const time = ([[date]]) => Date.parse(date);
  const start = time(days[0]);
  const span = time(days.at(-1)) - start;
  const room = width - LEFT - RIGHT;
  return days.map(([[date, ctl, atl], isPlanned], i) => ({
    date,
    planned: isPlanned,
    ctl,
    atl,
    form: known(ctl) && known(atl) ? ctl - atl : null,
    x: LEFT + (span ? (time(days[i]) - start) / span : 0.5) * room,
  }));
}

/** One day in words, as in "Today: fitness 51, fatigue 62". */
export function sayPoint(point, kind, today) {
  const day = `${dayWord(point.date, today)}${point.planned ? ", planned" : ""}`;
  const values =
    kind === "form"
      ? known(point.form) && [`form ${signed(point.form)}`, zoneOf(point.form).name.toLowerCase()]
      : SERIES.fitness
          .filter(({ key }) => known(point[key]))
          .map(({ key, name }) => `${name.toLowerCase()} ${Math.round(point[key])}`);
  return `${day}: ${values ? values.join(", ") : "no value"}`;
}

function describe(points, kind, today) {
  const past = points.filter((point) => !point.planned);
  const ends = [past[0], past.at(-1), points.at(-1)].filter(Boolean);
  const parts = [
    kind === "form" ? "Form" : "Fitness and fatigue",
    ...new Set(ends.map((point) => sayPoint(point, kind, today))),
  ];
  const forms = past.map(({ form }) => form).filter(known);
  if (kind === "form" && forms.length > 1) {
    parts.push(`Lowest ${signed(Math.min(...forms))}, highest ${signed(Math.max(...forms))}`);
  }
  return `${parts.join(". ")}.`;
}

/** The line through one value, broken where that is missing. */
function linePath(points, key, y) {
  let path = "";
  points.forEach((point, i) => {
    if (!known(point[key])) return;
    const starts = !known(points[i - 1]?.[key]);
    path += `${starts ? "M" : "L"}${point.x.toFixed(1)} ${y(point[key]).toFixed(1)}`;
    if (starts && !known(points[i + 1]?.[key])) path += "h.01"; // alone: a dot
  });
  return path;
}

/** The lowest and highest value a graph has room for, and its marked values. */
function scaleOf(values, kind) {
  let low = Math.min(...values);
  let high = Math.max(...values);
  if (kind === "form") return [Math.min(low - 3, -34), Math.max(high + 3, 24), LIMITS];
  low = Math.max(0, low - 6);
  high += 6;
  const step = [5, 10, 20, 25, 50].find((size) => (high - low) / size <= 5) ?? 100;
  const ticks = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) ticks.push(tick);
  return [low, high, ticks];
}

/** The days under the graph: where it starts, and today. */
function daysBelow(points, now, today, width, height) {
  const text = (x, anchor, words) =>
    `<text class="soft" x="${x.toFixed(1)}" y="${height - 6}" font-size="12" text-anchor="${anchor}">${words}</text>`;
  if (!now) return text(LEFT, "start", dayWord(points[0].date, today));
  const anchor = now.x > width - 40 ? "end" : now.x < LEFT + 30 ? "start" : "middle";
  let days = text(now.x, anchor, dayWord(now.date, today));
  if (now.x - LEFT > 130) {
    const ago = Math.round((Date.parse(today) - Date.parse(points[0].date)) / 86400000);
    days += text(LEFT, "start", today ? `${ago} days ago` : dayWord(points[0].date));
  }
  return days;
}

/**
 * Fitness with fatigue, or form over its zones, for a slice() of the history,
 * `width` pixels wide. "" when there is nothing to draw. `today` is null once
 * the data is from another day, and dates are given instead.
 */
export function trendSvg(rows, kind, width, today) {
  const points = trendPoints(rows, width);
  const series = SERIES[kind];
  const values = points.flatMap((point) => series.map(({ key }) => point[key])).filter(known);
  if (!values.length) return "";
  const height = HEIGHTS[kind];
  const [low, high, ticks] = scaleOf(values, kind);
  const y = (value) =>
    height - BOTTOM - ((value - low) / (high - low)) * (height - BOTTOM - TOP);
  const right = width - RIGHT;
  const past = points.filter((point) => !point.planned);
  const now = past.at(-1);
  const planned = points.slice(Math.max(0, past.length - 1));

  let content = "";
  if (kind === "form") {
    const edges = [low, ...LIMITS, high];
    ZONES.forEach(({ colour }, i) => {
      const top = y(edges[i + 1]);
      content += `<rect x="${LEFT}" y="${top.toFixed(1)}" width="${right - LEFT}" height="${(y(edges[i]) - top).toFixed(1)}" fill="${colour}" opacity=".16"/>`;
    });
  }
  for (const tick of ticks) {
    const at = y(tick).toFixed(1);
    content +=
      `<line x1="${LEFT}" x2="${right}" y1="${at}" y2="${at}" stroke="var(--line)"/>` +
      `<text class="soft" x="${LEFT - 6}" y="${(y(tick) + 4).toFixed(1)}" font-size="12" text-anchor="end">${kind === "form" ? signed(tick) : tick}</text>`;
  }
  if (now) {
    const at = now.x.toFixed(1);
    content += `<line x1="${at}" x2="${at}" y1="6" y2="${height - BOTTOM}" stroke="var(--ink2)" stroke-dasharray="2 3"/>`;
  }
  content += daysBelow(points, now, today, width, height);
  for (const { key, colour } of series) {
    const line = (name, d, more) =>
      d &&
      `<path class="${name}" d="${d}" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${more}/>`;
    content += line(key, linePath(past, key, y), "");
    if (planned.length > 1 || !now) {
      content += line(`${key} planned`, linePath(planned, key, y), ' stroke-dasharray="4 5"');
    }
    if (points.length === 1 && known(now?.[key])) {
      content += `<circle cx="${now.x}" cy="${y(now[key]).toFixed(1)}" r="4" fill="${colour}"/>`;
    }
  }
  return picture(width, height, describe(points, kind, today), content);
}

// ---------- the week ----------

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FLOOR = 146;
const TALLEST = 94;
const WEEK_TOP = 26; // the picture starts here
const WEEK_HEIGHT = 144;
const WIDEST = 48; // of a bar

/** Done (filled) in front of planned (outlined) load for each day, `width` pixels wide. */
export function weekSvg(week, today, width = 320) {
  if (!week) return "";
  const { start, done, planned, hidden } = week;
  const scale = TALLEST / Math.max(50, ...done, ...(planned ?? []));
  const room = width / 7;
  const wide = Math.min(WIDEST, room * 0.66);
  const said = [];
  let content = `<line x1="0" x2="${width}" y1="${FLOOR}" y2="${FLOOR}" stroke="var(--line)"/>`;
  DAYS.forEach((name, i) => {
    const date = new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10);
    const did = Math.round(done[i] ?? 0);
    const plan = Math.round(planned?.[i] ?? 0);
    // A day without load is only a rest day if nothing can be hidden or to come.
    const over = today && date < today;
    const later = today && date > today;
    const rest = !did && !plan && (planned || over) && (!hidden || later);
    const middle = (i + 0.5) * room;
    const bar = (kind, size, load, look) => {
      const height = Math.max(1, load * scale);
      return `<rect class="${kind}" x="${(middle - size / 2).toFixed(1)}" y="${(FLOOR - height).toFixed(1)}" width="${size.toFixed(1)}" height="${height.toFixed(1)}" ${look}/>`;
    };
    if (plan) content += bar("plan", wide, plan, 'rx="4" fill="var(--track)" stroke="var(--ink2)"');
    if (did) content += bar("done", (wide * 2) / 3, did, 'rx="3" fill="var(--low)"');
    const top = FLOOR - 7 - Math.max(did, plan) * scale;
    const text = (look, y, words) =>
      `<text ${look}x="${middle.toFixed(1)}" y="${y}" font-size="12" text-anchor="middle">${words}</text>`;
    content +=
      text("", top.toFixed(1), did || plan || (rest ? "Rest" : "")) +
      text(date === today ? 'font-weight="700" ' : 'class="soft" ', 164, name);
    const loads = [did && `${did} done`, plan && `${plan} planned`].filter(Boolean).join(", ");
    if (loads || rest) said.push(`${name}: ${loads || "rest"}.`);
  });
  let label = said.length ? `Load for each day. ${said.join(" ")}` : "No load yet this week, 0 in all";
  if (hidden) {
    // Then "no load yet" would be more than is known.
    if (!said.length) label = "No load to show this week, 0 in all.";
    label += " Some activities this week can't be shared.";
  }
  return picture(width, WEEK_HEIGHT, label, content, WEEK_TOP);
}

/** Draws the week at the size it has, so that its text is never scaled. */
export class WeekGraph {
  static at = ".days"; // what it draws into
  #sizes;
  #data = null;
  #svg = null;

  constructor(root) {
    this.place = root.querySelector(WeekGraph.at);
    this.#sizes = new ResizeObserver(() => this.#draw());
    this.#sizes.observe(this.place);
  }

  update({ week }, { today }) {
    this.#data = { week, today };
    this.#draw();
  }

  destroy() {
    this.#sizes.disconnect();
  }

  #draw() {
    const { week, today } = this.#data;
    const svg = weekSvg(week, today, widthOf(this.place));
    if (svg !== this.#svg) this.place.innerHTML = this.#svg = svg;
  }
}

// ---------- a workout ----------

const HARD = 80; // percent, from which a step gets the colour of hard work

/**
 * A workout's steps, [seconds, percent] each: as wide as they are long and as
 * high as they are hard. The scale ends between 100% and 150%, so that one
 * sprint does not flatten everything else.
 */
export function shapeSvg(steps) {
  const total = (steps ?? []).reduce((sum, [seconds]) => sum + seconds, 0);
  if (!total) return "";
  const percents = steps.map(([, percent]) => Math.round(percent));
  const [least, most] = [Math.min(...percents), Math.max(...percents)];
  const top = Math.min(150, Math.max(100, most));
  let x = 0;
  const bars = steps.map(([seconds, percent]) => {
    const width = (seconds / total) * 320;
    const gap = Math.min(2, width / 4);
    const height = Math.max(2, (Math.min(percent, top) / top) * 70);
    const bar = `<rect x="${(x + gap / 2).toFixed(2)}" y="${(70 - height).toFixed(2)}" width="${(width - gap).toFixed(2)}" height="${height.toFixed(2)}" rx="${Math.min(3, width / 4).toFixed(2)}" fill="var(${percent > HARD ? "--fatigue" : "--low"})"/>`;
    x += width;
    return bar;
  });
  const hard = steps.reduce((sum, [seconds, percent]) => sum + (percent > HARD ? seconds : 0), 0);
  const range = least === most ? `at ${most}%` : `from ${least}% to ${most}%`;
  const label =
    `${steps.length} ${steps.length === 1 ? "step" : "steps"}, ${time(total)} in all, ${range}.` +
    (hard ? ` ${time(hard)} above ${HARD}%.` : "");
  return picture(320, 70, label, bars.join(""));
}

const time = (seconds) => (seconds < 30 ? "under 1 min" : duration(seconds));

// ---------- time in zones ----------

/** Zone i of `count` on the card's five shades, --z1 to --z5. */
function shade(i, count) {
  const at = count > 1 ? (i / (count - 1)) * 4 : 0;
  const below = Math.floor(at);
  if (at === below) return `var(--z${below + 1})`;
  return `color-mix(in srgb, var(--z${below + 2}) ${Math.round((at - below) * 100)}%, var(--z${below + 1}))`;
}

/** A bar and a legend for the seconds in each zone, from Z1 up. */
export function zonesHtml(zones) {
  const used = (zones ?? [])
    .map((seconds, i) => ({ seconds, name: `Z${i + 1}`, colour: shade(i, zones.length) }))
    .filter(({ seconds }) => seconds > 0);
  if (!used.length) return "";
  const bar = used.map((z) => `<i style="flex:${z.seconds};background:${z.colour}"></i>`);
  const legend = used.map(
    (z) => `<span><i style="background:${z.colour}"></i>${z.name} ${time(z.seconds)}</span>`,
  );
  return (
    `<div class="zones" aria-hidden="true">${bar.join("")}</div>` +
    `<div class="legend">${legend.join("")}</div>`
  );
}

// ---------- Trends on the page ----------

const swatch = (colour, name) => `<span><i style="background:${colour}"></i>${name}</span>`;

const plot = (kind, title) =>
  `<div class="graph ${kind}"><h3>${title}</h3>` +
  `<div class="plot" tabindex="0" role="group" aria-label="${title} graph. Use the left and right arrow keys to read each day.">` +
  `<div class="drawing"></div><div class="cursor" hidden></div><div class="tip" role="status"></div></div>` +
  `<div class="legend"></div></div>`;

/** What Trends draws into. */
export const TRENDS_HTML =
  `<div class="chips" role="group" aria-label="Range">` +
  RANGES.map(([days, name]) => `<button type="button" data-days="${days}">${name}</button>`).join("") +
  `</div>${plot("fitness", "Fitness and fatigue")}${plot("form", "Form")}`;

/** Draws the two graphs at the size they have, and reads out a chosen day. */
export class Trends {
  static at = ".chips"; // what it needs to find
  #graphs;
  #chips;
  #sizes;
  #asked = null; // the range in the card's options
  #days = null; // the range shown
  #data = null;
  #chosen = null; // { graph, date }: the day being read

  constructor(root) {
    this.place = root.querySelector(Trends.at);
    this.#chips = [...root.querySelectorAll(".chips button")];
    this.#graphs = Object.keys(SERIES).map((kind) => {
      const box = root.querySelector(`.${kind}`);
      const [area, drawing, cursor, tip, legend] = [
        "plot",
        "drawing",
        "cursor",
        "tip",
        "legend",
      ].map((name) => box.querySelector(`.${name}`));
      return { kind, box, area, drawing, cursor, tip, legend, points: [], svg: null, names: null };
    });
    this.#sizes = new ResizeObserver(() => this.#draw());
    for (const chip of this.#chips) {
      chip.addEventListener("click", () => {
        this.#days = Number(chip.dataset.days);
        this.#chosen = null;
        this.#draw();
      });
    }
    for (const graph of this.#graphs) {
      const { area } = graph;
      const point = (event) => this.#point(graph, event);
      area.addEventListener("pointerdown", point);
      area.addEventListener("pointermove", point);
      // A finger lifted leaves its day showing; the page scrolling takes it away.
      area.addEventListener("pointerleave", ({ pointerType }) => {
        if (pointerType === "mouse") this.#choose(null);
      });
      area.addEventListener("pointercancel", () => this.#choose(null));
      // By then a tap on the other graph has already chosen a day there.
      area.addEventListener("blur", () => {
        if (this.#chosen?.graph === graph) this.#choose(null);
      });
      area.addEventListener("keydown", (event) => this.#key(graph, event));
      this.#sizes.observe(area);
    }
  }

  update(payload, { config, today }) {
    const asked = rangeOf(config);
    if (asked !== this.#asked) this.#days = this.#asked = asked;
    this.#data = { history: payload.history, day: payload.today, today };
    this.#draw();
  }

  destroy() {
    this.#sizes.disconnect();
  }

  #draw() {
    const { history, day, today } = this.#data;
    const rows = slice(history, day, this.#days);
    for (const chip of this.#chips) {
      chip.setAttribute("aria-pressed", `${Number(chip.dataset.days) === this.#days}`);
    }
    for (const graph of this.#graphs) {
      const { kind, box, area, drawing, legend } = graph;
      const width = widthOf(area);
      const svg = trendSvg(rows, kind, width, today);
      box.hidden = !svg;
      graph.points = trendPoints(rows, width);
      // Unchanged, it stays, so that a day being read is not disturbed.
      if (svg !== graph.svg) drawing.innerHTML = graph.svg = svg;
      const names = legendOf(kind, graph.points);
      if (names !== graph.names) legend.innerHTML = graph.names = names;
    }
    this.#show();
  }

  #point(graph, event) {
    if (!graph.points.length) return;
    const x = event.clientX - graph.area.getBoundingClientRect().left;
    const away = (point) => Math.abs(point.x - x);
    this.#choose(graph, graph.points.reduce((a, b) => (away(b) < away(a) ? b : a)));
  }

  #key(graph, event) {
    const { points } = graph;
    const now = Math.max(0, points.findLastIndex((point) => !point.planned));
    const at = points.findIndex(
      ({ date }) => this.#chosen?.graph === graph && date === this.#chosen.date,
    );
    const next = {
      ArrowLeft: at < 0 ? now : at - 1,
      ArrowRight: at < 0 ? now : at + 1,
      Home: 0,
      End: points.length - 1,
    }[event.key];
    if (event.key === "Escape") this.#choose(null);
    if (next === undefined) return;
    event.preventDefault();
    this.#choose(graph, points[Math.min(points.length - 1, Math.max(0, next))]);
  }

  #choose(graph, point) {
    this.#chosen = graph && point ? { graph, date: point.date } : null;
    this.#show();
  }

  #show() {
    for (const graph of this.#graphs) {
      const { kind, area, cursor, tip, points } = graph;
      const point =
        this.#chosen?.graph === graph
          ? points.find(({ date }) => date === this.#chosen.date)
          : undefined;
      cursor.hidden = !point;
      const words = point ? sayPoint(point, kind, this.#data.today) : "";
      if (tip.textContent !== words) tip.textContent = words;
      if (!point) continue;
      cursor.style.left = `${point.x}px`;
      const room = area.clientWidth - tip.offsetWidth;
      tip.style.left = `${Math.max(0, Math.min(room, point.x - tip.offsetWidth / 2))}px`;
    }
  }
}

/** Names what is drawn, fitness and fatigue with their latest value. */
function legendOf(kind, points) {
  if (kind === "form") return ZONES.map(({ colour, name }) => swatch(colour, name)).join("");
  const now = points.findLast((point) => !point.planned);
  return SERIES.fitness
    .filter(({ key }) => points.some((point) => known(point[key])))
    .map(({ key, name, colour }) =>
      swatch(colour, known(now?.[key]) ? `${name} ${Math.round(now[key])}` : name),
    )
    .join("");
}

export const CHARTS_CSS = `
  svg { display: block; width: 100%; height: auto; }
  svg text { fill: var(--ink); font-family: inherit; }
  svg .soft { fill: var(--ink2); }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 13px; color: var(--ink2); }
  .legend i { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 3px; }
  .zones { display: flex; gap: 2px; height: 14px; margin: 12px 0 2px; }
  .zones i { border-radius: 3px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  .chips button {
    padding: 4px 12px; font: inherit; font-size: 13px; color: var(--ink); cursor: pointer;
    background: none; border: 1px solid var(--line); border-radius: 8px;
  }
  .chips [aria-pressed="true"] { background: var(--track); }
  .chips button:focus-visible, .plot:focus-visible, .words:focus-visible {
    outline: 3px solid var(--low); outline-offset: 2px;
  }
  .graph + .graph { margin-top: 18px; }
  .days { height: ${WEEK_HEIGHT}px; } /* set, as for .plot below */
  .plot { position: relative; height: ${HEIGHTS.fitness}px; outline: none; touch-action: pan-y; }
  .form .plot { height: ${HEIGHTS.form}px; } /* set, so that drawing never resizes it */
  .plot svg { pointer-events: none; }
  .cursor { position: absolute; top: 6px; bottom: ${BOTTOM}px; width: 1px; background: var(--ink); opacity: .4; pointer-events: none; }
  .tip {
    position: absolute; top: -8px; padding: 6px 10px; border-radius: 6px; font-size: 12px;
    white-space: nowrap; color: var(--card); background: var(--ink); pointer-events: none;
  }
  .tip:empty { visibility: hidden; }
  [hidden] { display: none; }
`;
