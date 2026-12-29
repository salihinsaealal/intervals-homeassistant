// What the cards show, apart from the Climb scene and the graphs. Each section is
// a card of its own, and a part of Everything. See IntervalsCard for their shape.

import { TRENDS_HTML, Trends, WeekGraph, shapeSvg, signed, zonesHtml } from "./intervals-charts.js";
import {
  ALL_HIDDEN,
  bandOf,
  clock,
  dayWord,
  distance,
  duration,
  esc,
  weight,
} from "./intervals-core.js";

const known = Number.isFinite;
const small = (text) => `<div class="small">${text}</div>`;
const units = ({ hass }) => hass.config?.unit_system;

const SPORTS = { Ride: "Cycling", Run: "Running", Swim: "Swimming" };

/** A sport as words: "WeightTraining" is "Weight training". */
function sportName(sport) {
  if (!sport) return "";
  const words = sport.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return SPORTS[sport] ?? words[0].toUpperCase() + words.slice(1);
}

/** Big numbers with their names below: [[number, name], ...]. */
const numbers = (list) =>
  `<div class="figures">${list
    .map(([number, name]) => `<div><b>${esc(number)}</b><span>${esc(name)}</span></div>`)
    .join("")}</div>`;

// ---------- Last night ----------

const NIGHT_VALUES = {
  sleep: { name: "Sleep", show: (seconds) => duration(seconds) },
  hrv: { name: "HRV", show: (ms) => `${Math.round(ms)} ms` },
  resting_hr: { name: "Resting HR", show: (bpm) => `${Math.round(bpm)} bpm` },
  weight: { name: "Weight", show: weight },
};
/** What Last night can show: [key, name], for the editor. */
export const NIGHT_PARTS = Object.entries(NIGHT_VALUES).map(([key, { name }]) => [key, name]);

function nightBand(item, show) {
  const band = bandOf(item);
  if (!band) return "<div></div>";
  const beat = item.key === "resting_hr" && item.value > 0;
  return (
    `<div class="track" role="img" aria-label="Usual range ${esc(show(item.low))} to ${esc(show(item.high))}">` +
    `<i style="left:${band.low}%;width:${band.high - band.low}%"></i>` +
    `<u${beat ? ' class="heart"' : ""} style="left:${band.at}%${beat ? `;--beat:${(60 / item.value).toFixed(2)}s` : ""}"></u></div>`
  );
}

function nightBody({ night }, ctx) {
  if (Object.keys(NIGHT_VALUES).every((key) => ctx.hide.includes(key))) return small(ALL_HIDDEN);
  const items = (night ?? []).filter(
    ({ key, value }) => NIGHT_VALUES[key] && known(value) && !ctx.hide.includes(key),
  );
  if (!items.length) return small("No sleep or recovery values in the last 7 days");
  const rows = items.map((item) => {
    const { name, show } = NIGHT_VALUES[item.key];
    const say = (value) => show(value, units(ctx));
    const day = item.date === ctx.today ? "" : `<small>${dayWord(item.date, ctx.today)}</small>`;
    return `<div class="value"><span>${name}${day}</span>${nightBand(item, say)}<b>${esc(say(item.value))}</b></div>`;
  });
  return rows.join("") + (items.some(bandOf) ? small("The green band is your usual range.") : "");
}

/**
 * Lets the resting heart rate's dot beat under the scene's rules: not off screen
 * or in a hidden tab, and for "opening" only twice.
 */
class Heart {
  #root;
  #observer;
  #seen = false;
  #motion = "off";
  #opened = false;

  constructor(root) {
    this.#root = root;
    this.#observer = new IntersectionObserver((entries) => {
      this.#seen = entries.at(-1).isIntersecting;
      this.#set();
    });
    this.#observer.observe(root);
    root.addEventListener("animationend", this.#end);
  }

  /** Also called when the tab is hidden or shown again. */
  update(motion) {
    this.#motion = motion;
    this.#set();
  }

  destroy() {
    this.#observer.disconnect();
    this.#root.removeEventListener("animationend", this.#end);
  }

  #end = () => {
    this.#opened = true;
    this.#set();
  };

  #set() {
    const { classList } = this.#root;
    const opening = this.#motion === "opening";
    classList.toggle("beats", this.#motion === "live" || (opening && !this.#opened));
    classList.toggle("twice", opening);
    classList.toggle("waits", !this.#seen || document.hidden);
  }
}

export const NIGHT = {
  key: "night",
  title: "Last night, against your normal",
  oldTitle: "Latest night, against your normal",
  body: nightBody,
  after(root, _payload, { keep, motion }) {
    keep.heart ??= new Heart(root);
    keep.heart.update(motion);
  },
};

// ---------- Numbers ----------

function numbersBody({ fitness, eftp }) {
  const { ctl, atl, form } = fitness ?? {};
  const sport = eftp?.sport && eftp.sport !== "Ride" ? `${sportName(eftp.sport)} ` : "";
  const list = [
    [ctl, "Fitness", Math.round],
    [atl, "Fatigue", Math.round],
    [form, "Form", signed],
    [eftp?.watts, `${sport}eFTP`, (watts) => `${Math.round(watts)} W`],
  ]
    .filter(([value]) => known(value))
    .map(([value, name, show]) => [show(value), name]);
  return list.length ? numbers(list) : small("No numbers yet");
}

export const NUMBERS = { key: "numbers", body: numbersBody };

// ---------- Trends ----------

/** Shows a section's graph, if its HTML has the place for one, and keeps it. */
function drawGraph(Graph, root, payload, ctx) {
  const { keep } = ctx;
  const place = root.querySelector(Graph.at);
  // The section's HTML, and with it the graph, may have been replaced.
  if (keep.graph && keep.graph.place !== place) {
    keep.graph.destroy();
    delete keep.graph;
  }
  if (!place) return;
  keep.graph ??= new Graph(root);
  keep.graph.update(payload, ctx);
}

export const TRENDS = {
  key: "trends",
  body: ({ history }) => (history?.length ? TRENDS_HTML : small("No fitness history yet")),
  after: (...args) => drawGraph(Trends, ...args),
};

// ---------- This week ----------

function weekBody({ week }) {
  if (!week) return small("No training this week yet");
  const { planned, load_done: done, load_planned: total, hidden } = week;
  const sum = `${hidden ? "At least " : ""}${Math.round(done)} done`;
  const plan = !known(total)
    ? ". Nothing planned."
    : planned
      ? ` of ${Math.round(total)} planned.`
      : `, weekly target ${Math.round(total)}.`;
  return (
    `<div class="days"></div><div class="legend"><span><i style="background:var(--low)"></i>Done</span>` +
    (planned ? `<span><i class="outlined"></i>Planned</span>` : "") +
    `</div>` +
    small(sum + plan) +
    (hidden
      ? small("Some activities this week can't be shared, so time and distance are hidden.")
      : "")
  );
}

export const WEEK = {
  key: "week",
  title: "This week, done against planned (load)",
  oldTitle: "Latest week, done against planned (load)",
  body: weekBody,
  after: (...args) => drawGraph(WeekGraph, ...args),
};

// ---------- Next workout ----------

function workoutBody({ next_workout: workout }, { today }) {
  if (!workout) return `<h3>Next workout</h3>${small("Nothing planned")}`;
  const { name, date, seconds, load, steps, text } = workout;
  const shape = shapeSvg(steps);
  const facts = [seconds > 0 && duration(seconds), known(load) && `load ${Math.round(load)}`]
    .filter(Boolean)
    .join(", ");
  return (
    `<h3>${esc(dayWord(date, today))}: ${esc(name || "Workout")}</h3>${shape}` +
    (facts ? small(facts[0].toUpperCase() + facts.slice(1)) : "") +
    // The athlete's own words, which often repeat the steps: only without a shape.
    (!shape && text
      ? `<div class="words" tabindex="0" role="group" aria-label="Workout text">${esc(text)}</div>`
      : "")
  );
}

export const WORKOUT = { key: "workout", body: workoutBody };

// ---------- Last ride ----------

function lastBody({ last }, ctx) {
  if (!last) return small("No activities in the last 4 weeks");
  const { name, sport, start, metres, seconds, load, zones, newer_hidden: newer } = last;
  const note = newer
    ? small("A newer activity came from a source that can't be shared here.")
    : "";
  // Every activity that can be shared has a sport: there is only a hidden one.
  if (newer && !sport) return note;
  const when = [dayWord(start, ctx.today), clock(start, ctx.hass.locale, ctx.tz)]
    .filter(Boolean)
    .join(", ");
  const list = [
    [metres > 0 && distance(metres, units(ctx)), "Distance"],
    [seconds > 0 && duration(seconds), "Time"],
    [known(load) && `${Math.round(load)}`, "Load"],
  ].filter(([value]) => value);
  return (
    `<h3>${esc(name || sportName(sport) || "Activity")}</h3>` +
    (when ? small(esc(when)) : "") +
    (list.length ? numbers(list) : "") +
    zonesHtml(zones) +
    note
  );
}

export const LAST = { key: "last", body: lastBody };

export const SECTIONS_CSS = `
  .small { font-size: 13px; color: var(--ink2); }
  .figures { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
  .figures b { display: block; font-size: 19px; font-weight: 600; }
  .figures span { font-size: 12px; color: var(--ink2); }

  .value { display: grid; grid-template-columns: 78px 1fr 78px; gap: 12px; align-items: center; padding: 6px 0; font-size: 14px; }
  .value b { text-align: right; white-space: nowrap; }
  .value small { display: block; font-size: 12px; color: var(--ink2); }
  .value ~ .small { margin-top: 6px; }
  .track { position: relative; height: 10px; border-radius: 5px; background: var(--track); }
  .track i { position: absolute; top: 0; bottom: 0; border-radius: 5px; background: var(--ahead); opacity: .45; }
  .track u {
    position: absolute; top: -3px; box-sizing: border-box; width: 16px; height: 16px; margin-left: -8px;
    border: 3px solid var(--card); border-radius: 50%; background: var(--ink);
  }
  .beats .heart { animation: beat var(--beat) ease-in-out infinite; }
  .beats.twice .heart { animation-iteration-count: 2; }
  .waits .heart { animation-play-state: paused; }
  @keyframes beat { 0%, 45%, 100% { transform: none; } 15% { transform: scale(1.3); } }

  .week .small, .workout .small { margin-top: 8px; }
  .legend .outlined { box-sizing: border-box; background: var(--track); border: 1px solid var(--ink2); }
  /* Half a line shows, so that it is clear there is more to scroll to. */
  .words { max-height: 9.4em; margin-top: 8px; overflow-y: auto; font-size: 13px; white-space: pre-line; overflow-wrap: anywhere; }

  .last h3 { margin-bottom: 0; }
  .last .figures { margin-top: 10px; }
  .last .legend + .small, .last .figures + .small { margin-top: 10px; }
`;
