// Intervals.icu dashboard cards. Served and loaded by the integration: plain
// modules, no build step, no libraries.

// The integration puts a hash of these files in their folder's address, so after
// an upgrade a browser cannot pair one with an old copy of another.
import { CHARTS_CSS } from "./intervals-charts.js";
import { CLIMB_CSS, climbAfter, climbBody, climbWatches } from "./intervals-climb.js";
import * as core from "./intervals-core.js";
import { join } from "./intervals-feed.js";
import * as parts from "./intervals-sections.js";

const { esc } = core;

const TEXT = {
  loading: "Loading…",
  late: "Can't reach Intervals.icu yet. Trying again.",
  missing: "Add Intervals.icu in Settings, Devices & services",
  empty: "No training data yet",
};
const FAILED = `<div class="small">Couldn't show this part</div>`;

const CSS_TEXT = `
  :host { display: block; }
  ha-card {
    --card: var(--card-background-color, #1c1c1c);
    --ink: var(--primary-text-color, #e8eaed);
    --ink2: var(--secondary-text-color, #a3a8b0);
    --line: var(--divider-color, #33363b);
    --low: #3f86f0; --high: #c48a12; --peak: #e0455a; --ahead: #22a99a;
    --sun: #f0b63a; --cloud: #7d8794; --track: #2d3035;
    --z1: #1f4f96; --z2: #2d69c4; --z3: #3f86f0; --z4: #7fb0f6; --z5: #c3dafb;
    /* The fatigue line: --high, but at least 3:1 on the card. */
    --fatigue: var(--high);
    /* Zone names as text: at least 4.5:1 on the card. The others already are. */
    --name-high_risk: #e95468;
    overflow: hidden; color: var(--ink); line-height: 1.45;
    font-variant-numeric: tabular-nums;
  }
  ha-card.light {
    --card: var(--card-background-color, #fff);
    --ink: var(--primary-text-color, #1b1e23);
    --ink2: var(--secondary-text-color, #5b626c);
    --line: var(--divider-color, #dcdfe4);
    --low: #2a78d6; --high: #eda100; --peak: #e34948; --ahead: #0f8578;
    --sun: #f2b01e; --cloud: #8f9aa8; --track: #e7e9ed;
    --z1: #b6d5f8; --z2: #84b9f3; --z3: #4a94ea; --z4: #2370cd; --z5: #0f4a96;
    --fatigue: #c78700;
    --name-high_risk: #cf3535; --name-fresh: #2570c9; --name-transition: #966600;
  }
  .title { padding: 16px 16px 0; font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .notice { padding: 12px 16px 0; font-size: 13px; }
  .title:empty, .notice:empty { display: none; }
  .section { padding: 16px; }
  .section + .section { border-top: 1px solid var(--line); }
  .title:not(:empty) ~ .body > .section:first-child { padding-top: 10px; }
  .body > .section.climb { padding: 0; }
  .climb > .small { padding: 16px; } /* only when it failed */
  h3 { margin: 0 0 10px; font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
  .note { padding: 16px; font-size: 14px; color: var(--ink2); }
  ${CHARTS_CSS}
  ${parts.SECTIONS_CSS}
  ${CLIMB_CSS}
`;

// ---------- the base card ----------

/**
 * A card for one athlete. Subclasses only give a `spec`:
 *   size      height in rows of 50 px, for masonry dashboards
 *   sections  what it shows, from top to bottom
 *   moves, range, show, sky: the options its editor offers
 * A section is
 *   key       its name in `hide`, and the class of its root element
 *   title     its heading, "" for none; `oldTitle` is used instead once the
 *             data is not from today. A card of one section has it on top,
 *             where the config's title replaces it
 *   body      (payload, ctx) -> HTML, everything from outside through esc()
 *   after     (root, payload, ctx), optional: runs after every update, on the
 *             section's root, whose HTML is only replaced when it changes
 *   watches   (config, states) -> the entities it follows, optional: the card
 *             draws again when one of them changes
 * ctx is { hass, config, motion, today, notice, tz, hide, keep }: `today` is null
 * once the data is from another day, `notice` is "" while it is current. What
 * `after` puts in `keep` stays until the section or its data goes, or the section
 * fails, then has its destroy() called.
 */
export class IntervalsCard extends HTMLElement {
  static spec;

  static getConfigElement() {
    const editor = document.createElement("intervals-card-editor");
    editor.spec = this.spec;
    return editor;
  }

  static getStubConfig() {
    return {};
  }

  #config = null;
  #hass = null;
  #feed = null;
  #leave = null;
  #sections = []; // those on the page: { section, root, keep, html }
  #elements = {};
  #calm = matchMedia("(prefers-reduced-motion: reduce)");

  constructor() {
    super();
    const style = document.createElement("style");
    style.textContent = CSS_TEXT;
    const card = document.createElement("ha-card");
    this.#elements = { card };
    for (const name of ["title", "notice", "body"]) {
      this.#elements[name] = document.createElement("div");
      this.#elements[name].className = name;
      card.append(this.#elements[name]);
    }
    this.attachShadow({ mode: "open" }).append(style, card);
  }

  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    const moved = config.athlete !== this.#config?.athlete;
    this.#config = config;
    if (moved) this.#stop();
    this.#start();
    this.#paint();
  }

  // Set on every state change in Home Assistant, so most calls must cost nothing.
  set hass(hass) {
    const old = this.#hass;
    this.#hass = hass;
    if (old?.connection !== hass.connection) this.#stop();
    this.#start();
    const changed =
      !old ||
      old.connected !== hass.connected ||
      old.themes?.darkMode !== hass.themes?.darkMode ||
      old.locale !== hass.locale ||
      old.config !== hass.config ||
      this.#watched(hass).some((id) => old.states?.[id] !== hass.states?.[id]);
    if (changed) this.#paint();
  }

  get hass() {
    return this.#hass;
  }

  #watched(hass) {
    const { sections } = this.constructor.spec;
    return sections.flatMap(({ watches }) => watches?.(this.#config, hass.states) ?? []);
  }

  getCardSize() {
    return this.constructor.spec.size;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 9, rows: "auto" };
  }

  connectedCallback() {
    this.#calm.addEventListener("change", this.#paint);
    document.addEventListener("visibilitychange", this.#paint);
    this.#start();
    this.#paint();
  }

  disconnectedCallback() {
    this.#calm.removeEventListener("change", this.#paint);
    document.removeEventListener("visibilitychange", this.#paint);
    this.#stop();
    this.#clear();
  }

  #start() {
    if (this.#leave || !this.isConnected || !this.#hass?.connection || !this.#config) return;
    this.#leave = join(this.#hass.connection, this.#config.athlete, (feed) => {
      this.#feed = feed;
      this.#paint();
    });
  }

  #stop() {
    this.#leave?.();
    this.#leave = null;
    this.#feed = null;
  }

  /** Empties the card, and ends whatever `after` left running. */
  #clear() {
    for (const laid of this.#sections) this.#end(laid);
    this.#sections = [];
    this.#elements.body.replaceChildren();
  }

  #end(laid) {
    for (const kept of Object.values(laid.keep)) kept.destroy?.();
    laid.keep = {};
  }

  #say(text) {
    this.#clear();
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = text;
    this.#elements.body.append(note);
  }

  /** Gives each of these sections a root of its own, kept while they stay. */
  #lay(sections) {
    const same =
      sections.length === this.#sections.length &&
      sections.every((section, i) => section === this.#sections[i].section);
    if (same) return;
    this.#clear();
    this.#sections = sections.map((section) => {
      const root = document.createElement("div");
      root.className = `section ${section.key}`;
      return { section, root, keep: {}, html: null };
    });
    this.#elements.body.append(...this.#sections.map(({ root }) => root));
  }

  #state(now) {
    if (!this.#feed) return "loading";
    if (this.#feed.missing) return "missing";
    const state = core.status(this.#feed.payload, this.#hass.connected !== false, now);
    return state === "loading" && this.#feed.late ? "late" : state;
  }

  #paint = () => {
    if (!this.isConnected || !this.#hass || !this.#config) return;
    const now = Date.now();
    const { sections } = this.constructor.spec;
    const { card, title, notice } = this.#elements;
    const hass = this.#hass;
    const config = this.#config;
    const tz = core.timeZone(hass);
    const state = this.#state(now);
    const payload = this.#feed?.payload;
    const stale = state === "stale";
    const today = core.currentDay(payload, hass.config?.time_zone ?? tz, now, stale);
    const old = stale ? core.staleText(payload, hass.locale, tz, now) : "";
    const heading = (section) => (payload && !today && section.oldTitle) || section.title || "";
    const single = sections.length === 1;

    card.classList.toggle("light", hass.themes?.darkMode === false);
    title.textContent = config.title || (single ? heading(sections[0]) : "");
    notice.textContent = old;
    if (TEXT[state]) {
      this.#say(TEXT[state]);
      return;
    }

    const hide = core.hidden(config);
    // A single section has parts of its own to hide, and does that itself.
    const shown = single ? sections : sections.filter(({ key }) => !hide.includes(key));
    if (!shown.length) {
      this.#say(core.ALL_HIDDEN);
      return;
    }
    this.#lay(shown);
    for (const laid of this.#sections) {
      const { section, root } = laid;
      const ctx = {
        hass,
        config,
        // Old data must not look alive.
        motion: stale ? "off" : core.motion(config, this.#calm.matches),
        today,
        notice: old,
        tz,
        hide: single ? hide : [],
        keep: laid.keep,
      };
      const name = single ? "" : heading(section);
      const top = name ? `<h3>${esc(name)}</h3>` : "";
      const write = (html) => {
        if (html !== laid.html) root.innerHTML = html;
        laid.html = html;
      };
      // One section that fails must not take the others with it.
      try {
        write(top + section.body(payload, ctx));
        section.after?.(root, payload, ctx);
      } catch (error) {
        console.error(`Intervals.icu card, ${section.key}:`, error);
        this.#end(laid);
        write(top + FAILED);
      }
    }
  };
}

// ---------- the editor ----------

const LABELS = {
  athlete: "Athlete",
  title: "Title",
  show: "Show",
  range: "Range at first",
  motion: "Motion",
  weather: "Weather in the scene",
  weather_entity: "Weather entity",
};
const MOTIONS = [
  { value: "live", label: "Live" },
  { value: "opening", label: "Opening only" },
  { value: "off", label: "Off" },
];

const WEATHERS = [
  { value: "form", label: "Your form" },
  { value: "real", label: "Real weather" },
];

const RANGE_OPTIONS = core.RANGES.map(([days, label]) => ({ value: `${days}`, label }));
const select = (options, more) => ({ select: { mode: "dropdown", options, ...more } });

/** Home Assistant loads its form with its first own editor, so ask for one. */
async function loadForm() {
  if (customElements.get("ha-form")) return;
  const helpers = await window.loadCardHelpers?.();
  const card = await helpers?.createCardElement({ type: "entities", entities: [] });
  await card?.constructor.getConfigElement?.();
}

/** Edits any of the cards; `spec` says which options the card has. */
export class IntervalsCardEditor extends HTMLElement {
  spec = {};
  #config = null;
  #hass = null;
  #athletes = null;
  #form = null;
  #built = null; // the config the form shows, as text

  setConfig(config) {
    this.#config = config;
    if (JSON.stringify(config) !== this.#built) this.#build();
  }

  // Set on every state change in Home Assistant: building the form each time
  // would disturb someone typing in it.
  set hass(hass) {
    this.#hass = hass;
    if (this.#form) this.#form.hass = hass;
    if (this.#athletes) return;
    this.#athletes = [];
    this.#build();
    this.#findAthletes();
  }

  async #findAthletes() {
    try {
      this.#athletes = await this.#hass.callWS({ type: "intervals_training/athletes" });
      this.#build();
    } catch {
      // The integration is not set up: there is no athlete to choose.
    }
  }

  #build() {
    if (!this.#hass || !this.#config) return;
    if (!this.#form) {
      loadForm().catch(() => {});
      this.#form = document.createElement("ha-form");
      this.#form.hass = this.#hass;
      this.#form.computeLabel = ({ name }) => LABELS[name];
      this.#form.computeHelper = ({ name }) =>
        ({
          athlete: "Leave empty for the first athlete",
          weather_entity: "Leave empty for the first one",
        })[name];
      this.#form.addEventListener("value-changed", this.#changed);
      this.append(this.#form);
    }
    const { moves, range, show, sky } = this.spec;
    const real = this.#config.weather === "real";
    const athletes = this.#athletes;
    const chosen = this.#config.athlete;
    // One athlete is no choice, unless the card still asks for another.
    const choose =
      athletes.length > 1 || (chosen && athletes.some(({ entry_id: id }) => id !== chosen));
    const names = athletes.map(({ entry_id: value, name: label }) => ({ value, label }));
    const parts = show?.map(([value, label]) => ({ value, label }));
    this.#form.schema = [
      ...(choose ? [{ name: "athlete", selector: select(names) }] : []),
      { name: "title", selector: { text: {} } },
      ...(show ? [{ name: "show", selector: select(parts, { mode: "list", multiple: true }) }] : []),
      ...(range ? [{ name: "range", selector: select(RANGE_OPTIONS) }] : []),
      ...(moves ? [{ name: "motion", selector: select(MOTIONS) }] : []),
      ...(sky ? [{ name: "weather", selector: select(WEATHERS) }] : []),
      ...(sky && real
        ? [{ name: "weather_entity", selector: { entity: { filter: { domain: "weather" } } } }]
        : []),
    ];
    const { hide: _, ...data } = this.#config;
    const hide = core.hidden(this.#config);
    if (show) data.show = show.map(([key]) => key).filter((key) => !hide.includes(key));
    if (range) data.range = `${core.rangeOf(this.#config)}`;
    if (moves) data.motion = core.motion(this.#config, false);
    if (sky) data.weather = real ? "real" : "form";
    this.#form.data = data;
    this.#built = JSON.stringify(this.#config);
  }

  #changed = (event) => {
    event.stopPropagation();
    // The card stores what it hides, so that a part added later is shown.
    const { show, ...value } = event.detail.value;
    const config = { ...this.#config, ...value };
    if (this.spec.show) {
      config.hide = this.spec.show.map(([key]) => key).filter((key) => !show?.includes(key));
      if (!config.hide.length) delete config.hide;
    }
    if (this.spec.range) {
      config.range = Number(config.range);
      if (config.range === core.RANGE) delete config.range;
    }
    if (config.motion === "live") delete config.motion;
    if (config.weather === "form") {
      delete config.weather;
      delete config.weather_entity;
    }
    for (const key of ["athlete", "title", "motion", "weather_entity"]) {
      if (!config[key]) delete config[key];
    }
    this.#config = config;
    this.#build();
    this.dispatchEvent(
      new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }),
    );
  };
}

// ---------- registration ----------

const CLIMB = {
  key: "climb",
  body: (payload, ctx) => climbBody(payload, ctx),
  after: climbAfter,
  watches: climbWatches,
};
// On a card of its own it has the numbers under it, as no other part shows them.
const CLIMB_ALONE = { ...CLIMB, body: (payload, ctx) => climbBody(payload, ctx, true) };
const { NIGHT, NUMBERS, TRENDS, WEEK, WORKOUT, LAST } = parts;

const CARDS = [
  {
    type: "intervals-card",
    name: "Intervals everything",
    description: "All the Intervals.icu cards in one. Switch off the parts you don't want.",
    spec: {
      size: 38,
      moves: true,
      sky: true,
      show: [
        ["climb", "Climb"],
        ["night", "Last night"],
        ["numbers", "Numbers"],
        ["trends", "Trends"],
        ["week", "This week"],
        ["workout", "Next workout"],
        ["last", "Last ride"],
      ],
      sections: [CLIMB, NIGHT, NUMBERS, TRENDS, WEEK, WORKOUT, LAST],
    },
  },
  {
    type: "intervals-climb-card",
    name: "Intervals climb",
    description: "A 3D mountain where your height is your fitness and the finish is your best.",
    spec: { size: 12, moves: true, sky: true, sections: [CLIMB_ALONE] },
  },
  {
    type: "intervals-night-card",
    name: "Intervals last night",
    description: "Sleep, HRV, resting heart rate and weight against your usual range.",
    spec: { size: 4, moves: true, show: parts.NIGHT_PARTS, sections: [NIGHT] },
  },
  {
    type: "intervals-numbers-card",
    name: "Intervals numbers",
    description: "Fitness, fatigue, form and eFTP.",
    spec: { size: 2, sections: [NUMBERS] },
  },
  {
    type: "intervals-trends-card",
    name: "Intervals trends",
    description: "Graphs of fitness, fatigue and form, with planned training dashed.",
    spec: { size: 11, range: true, sections: [TRENDS] },
  },
  {
    type: "intervals-week-card",
    name: "Intervals this week",
    description: "Load done against load planned for each day.",
    spec: { size: 5, sections: [WEEK] },
  },
  {
    type: "intervals-workout-card",
    name: "Intervals next workout",
    description: "Your next planned workout and its shape.",
    spec: { size: 3, sections: [WORKOUT] },
  },
  {
    type: "intervals-last-card",
    name: "Intervals last ride",
    description: "Your latest activity of any sport, with its time in zones.",
    spec: { size: 4, sections: [LAST] },
  },
];

// Loading a second copy, after an upgrade without a reload, must not throw.
const define = (tag, element) => {
  if (!customElements.get(tag)) customElements.define(tag, element);
};

define("intervals-card-editor", IntervalsCardEditor);
window.customCards ??= [];
for (const { type, name, description, spec } of CARDS) {
  define(
    type,
    class extends IntervalsCard {
      static spec = spec;
    },
  );
  if (!window.customCards.some((card) => card.type === type)) {
    window.customCards.push({ type, name, description, preview: true });
  }
}
