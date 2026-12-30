import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";

import { install, mount, unmount } from "./dom.mjs";

install();
const { IntervalsCard, IntervalsCardEditor } = await import(
  "../../custom_components/intervals_training/frontend/intervals-cards.js"
);

const NOW = "2026-12-25T06:10:00Z";

// Invented numbers, shaped like payload.py's reply.
const payload = (changes = {}) => ({
  entry_id: "a",
  today: "2026-12-25",
  updated: "2026-12-25T06:00:00+00:00",
  stale: false,
  fitness: { ctl: 50.6, atl: 62.4, form: -12, zone: "optimal" },
  history: [],
  last: null,
  ...changes,
});

class Connection extends EventTarget {
  sends = new Map();
  answer = () => {};
  async subscribeMessage(send, { entry_id: athlete = "" }) {
    await this.answer();
    this.sends.set(athlete, send);
    return async () => this.sends.delete(athlete);
  }
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

let connection;
const hass = (changes = {}) => ({
  connection,
  connected: true,
  themes: { darkMode: true },
  locale: { language: "en-GB", time_format: "language", time_zone: "server" },
  config: { time_zone: "UTC", unit_system: { length: "km", mass: "kg" } },
  ...changes,
});

/** A section that shows one value of the payload and notes what it is told. */
function part(key, value = (data) => data[key], extra = {}) {
  const seen = { updates: 0, destroyed: 0 };
  return {
    key,
    seen,
    body: (data, ctx) => {
      seen.ctx = ctx;
      return `<p>${value(data)}</p>`;
    },
    after: (root, _data, { keep }) => {
      seen.updates += 1;
      seen.root = root;
      keep.thing ??= { destroy: () => (seen.destroyed += 1) };
    },
    ...extra,
  };
}

function make(sections, config = {}, changes = {}) {
  const Card = class extends IntervalsCard {
    static spec = { size: 3, sections };
  };
  const card = new Card();
  card.setConfig(config);
  card.hass = hass(changes);
  return mount(card);
}
const get = (card, name) => card.shadowRoot.querySelector(`.${name}`);
const send = (data, athlete = "") => connection.sends.get(athlete)(data);

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.parse(NOW) });
  connection = new Connection();
});

describe("IntervalsCard", () => {
  test("says why there is nothing to show", async () => {
    const card = make([part("name")]);
    assert.equal(get(card, "body").textContent, "Loading…");
    await settle();
    mock.timers.tick(20_000);
    assert.equal(get(card, "body").textContent, "Can't reach Intervals.icu yet. Trying again.");
    send(payload({ fitness: null }));
    assert.equal(get(card, "body").textContent, "No training data yet");

    connection = new Connection();
    connection.answer = () => Promise.reject({ code: "not_found" });
    const none = make([part("name")]);
    await settle();
    assert.equal(get(none, "body").textContent, "Add Intervals.icu in Settings, Devices & services");
  });

  test("shows the data, and a notice once it is old", async () => {
    const name = part("name");
    const card = make([name]);
    await settle();
    send(payload({ name: "Sam" }));
    assert.equal(get(card, "body").textContent, "Sam");
    assert.equal(get(card, "notice").textContent, "");
    assert.equal(name.seen.ctx.motion, "live");
    assert.equal(name.seen.ctx.today, "2026-12-25");

    mock.timers.tick(40 * 60_000);
    assert.equal(
      get(card, "notice").textContent,
      "Can't reach Intervals.icu, showing data from 06:00",
    );
    assert.equal(name.seen.ctx.notice, get(card, "notice").textContent);
    assert.equal(name.seen.ctx.motion, "off");
    assert.equal(name.seen.ctx.today, "2026-12-25");

    mock.timers.tick(18 * 3600_000);
    assert.equal(name.seen.ctx.today, null);
  });

  test("replaces only the section that changed", async () => {
    const [one, two] = [part("one"), part("two")];
    const card = make([one, two]);
    await settle();
    send(payload({ one: 1, two: 1 }));
    const roots = [one.seen.root, two.seen.root];
    assert.deepEqual(roots.map((root) => root.className), ["section one", "section two"]);
    let written = 0;
    for (const root of roots) {
      const { set, get: read } = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(root),
        "innerHTML",
      );
      Object.defineProperty(root, "innerHTML", {
        get: read,
        set(html) {
          written += 1;
          set.call(this, html);
        },
      });
    }
    send(payload({ one: 1, two: 2 }));
    assert.equal(written, 1);
    assert.equal(get(card, "body").textContent, "12");
    assert.deepEqual([one.seen.root, two.seen.root], roots);
    assert.deepEqual([one.seen.updates, two.seen.updates], [2, 2]);
    assert.deepEqual([one.seen.destroyed, two.seen.destroyed], [0, 0]);
  });

  test("a section that fails says so, and the others still draw", async (t) => {
    const { mock: log } = t.mock.method(console, "error", () => {});
    const broken = part("two", (data) => {
      if (data.two === "bad") throw new Error("body");
      return data.two;
    }, { title: "Two" });
    const { after } = broken;
    broken.after = (root, data, ctx) => {
      after(root, data, ctx);
      if (data.two === "late") throw new Error("after");
    };
    const three = part("three");
    const card = make([part("one"), broken, three]);
    await settle();
    const read = (two, n) => {
      send(payload({ one: n, two, three: n }));
      return get(card, "body").textContent;
    };
    assert.equal(read("bad", 1), "1TwoCouldn't show this part1");
    assert.equal(log.callCount(), 1);
    assert.equal(log.calls[0].arguments.at(-1).message, "body");
    assert.equal(read("fine", 2), "2Twofine2");
    assert.equal(read("late", 3), "3TwoCouldn't show this part3");
    assert.equal(log.callCount(), 2);
    assert.equal(broken.seen.destroyed, 1); // nothing of it is left running
    assert.equal(read("fine", 4), "4Twofine4");
    assert.equal(three.seen.destroyed, 0);
    assert.equal(log.callCount(), 2);
  });

  test("judges today where the athlete is, not where Home Assistant is", async () => {
    const name = part("name");
    make([name]); // Home Assistant is in UTC, and it is 06:10 there
    await settle();
    const today = (time_zone, date) => {
      send(payload({ time_zone, today: date, updated: new Date().toISOString() }));
      return name.seen.ctx.today;
    };
    assert.equal(today("Pacific/Kiritimati", "2026-12-25"), "2026-12-25"); // 20:10
    mock.timers.tick(5 * 3600_000); // 01:10 on the 26th there
    assert.equal(today("Pacific/Kiritimati", "2026-12-25"), null);
    assert.equal(today("Pacific/Kiritimati", "2026-12-26"), "2026-12-26");
  });

  test("breaks long words in titles rather than running out of the card", () => {
    const css = make([part("one")]).shadowRoot.children[0].textContent;
    for (const rule of ["\\.title", "h3"]) {
      assert.match(css, new RegExp(`\n  ${rule} \\{[^}]*overflow-wrap: anywhere`));
    }
  });

  test("puts the generic heading or the card's title on top, as text", async () => {
    const titled = part("one", undefined, { title: "Last <night>" });
    const card = make([titled]);
    await settle();
    send(payload({ one: 1 }));
    assert.equal(get(card, "title").textContent, "Last <night>");
    card.setConfig({ title: '<img src=x onerror="bad()"> & co' });
    assert.equal(get(card, "title").textContent, '<img src=x onerror="bad()"> & co');
    assert.doesNotMatch(get(card, "title").innerHTML, /</);

    const both = make([titled, part("two")], { title: "Mine" });
    send(payload({ one: 1, two: 2 }));
    assert.equal(get(both, "title").textContent, "Mine");
    assert.equal(get(both, "body").innerHTML, "<h3>Last &lt;night&gt;</h3><p>1</p><p>2</p>");
  });

  test("leaves hidden sections out, and says so when all are", async () => {
    const parts = [part("one"), part("two")];
    const card = make(parts, { hide: ["two", "unknown"] });
    await settle();
    send(payload({ one: 1, two: 2 }));
    assert.equal(get(card, "body").textContent, "1");
    card.setConfig({ hide: ["one", "two"] });
    assert.equal(get(card, "body").textContent, "Everything on this card is switched off.");
    assert.equal(parts[0].seen.destroyed, 1);
    card.setConfig({ hide: null });
    assert.equal(get(card, "body").textContent, "12");
  });

  test("follows another athlete, dropping what it kept for the first", async () => {
    const name = part("name");
    const card = make([name], { athlete: "a" });
    await settle();
    send(payload({ name: "Sam" }), "a");
    card.setConfig({ athlete: "b" });
    assert.equal(get(card, "body").textContent, "Loading…");
    assert.equal(name.seen.destroyed, 1);
    await settle();
    send(payload({ name: "Alex" }), "b");
    assert.equal(get(card, "body").textContent, "Alex");
    send(payload({ name: "Sam again" }), "a");
    assert.equal(get(card, "body").textContent, "Alex");
    mock.timers.tick(6_000);
    await settle();
    assert.deepEqual([...connection.sends.keys()], ["b"]);
  });

  test("leaves nothing behind when it is removed", async () => {
    const name = part("name");
    const card = make([name]);
    await settle();
    send(payload());
    unmount(card);
    assert.equal(name.seen.destroyed, 1);
    const { updates } = name.seen;
    document.dispatchEvent(new Event("visibilitychange"));
    mock.timers.tick(120_000);
    await settle();
    assert.equal(name.seen.updates, updates);
    assert.equal(connection.sends.size, 0);
  });

  test("does nothing for a change in Home Assistant that is not its own", async () => {
    const name = part("name");
    const card = make([name]);
    await settle();
    send(payload());
    const { updates } = name.seen;
    card.hass = { ...card.hass, states: {} };
    assert.equal(name.seen.updates, updates);
    card.hass = { ...card.hass, connected: false };
    assert.equal(name.seen.updates, updates + 1);
  });
});

test("a card draws again when an entity it follows changes, and only then", async () => {
  const name = part("name", undefined, { watches: ({ entity }) => [entity] });
  const card = make([name], { entity: "weather.home" }, { states: { "weather.home": { state: "sunny" } } });
  await settle();
  send(payload());
  const { updates } = name.seen;
  card.hass = { ...card.hass, states: { ...card.hass.states, "light.a": {} } };
  assert.equal(name.seen.updates, updates);
  card.hass = { ...card.hass, states: { "weather.home": { state: "rainy" } } };
  assert.equal(name.seen.updates, updates + 1);
  assert.equal(name.seen.ctx.hass.states["weather.home"].state, "rainy");
});

describe("IntervalsCardEditor", () => {
  const SAM = { entry_id: "a", name: "Sam" };
  const ALEX = { entry_id: "b", name: "Alex" };
  const SHOW = [
    ["sleep", "Sleep"],
    ["hrv", "HRV"],
  ];

  async function edit(config, { athletes = [SAM], spec = {} } = {}) {
    const editor = new IntervalsCardEditor();
    editor.spec = spec;
    const saved = [];
    editor.addEventListener("config-changed", (event) => saved.push(event.detail.config));
    editor.setConfig(config);
    editor.hass = { callWS: async () => athletes };
    await settle();
    const [form] = editor.children;
    const change = (value) =>
      form.dispatchEvent(
        new CustomEvent("value-changed", { detail: { value: { ...form.data, ...value } } }),
      );
    return { editor, form, change, saved, names: () => form.schema.map(({ name }) => name) };
  }

  test("offers athletes only when there is a choice", async () => {
    assert.deepEqual((await edit({})).names(), ["title"]);
    assert.deepEqual((await edit({}, { athletes: [SAM, ALEX] })).names(), ["athlete", "title"]);
    assert.deepEqual((await edit({ athlete: "gone" })).names(), ["athlete", "title"]);
  });

  test("offers only the options the card has", async () => {
    const all = await edit({}, { spec: { moves: true, range: true, show: SHOW } });
    assert.deepEqual(all.names(), ["title", "show", "range", "motion"]);
    assert.deepEqual(all.form.data, { show: ["sleep", "hrv"], range: "90", motion: "live" });
  });

  test("keeps keys it does not know, and leaves defaults out", async () => {
    const { change, saved } = await edit(
      { type: "custom:x", grid_options: { rows: 4 }, title: "Old", motion: "off" },
      { spec: { moves: true, range: true, show: SHOW } },
    );
    change({ title: "", motion: "live" });
    assert.deepEqual(saved, [{ type: "custom:x", grid_options: { rows: 4 } }]);
  });

  test("stores what is hidden, though it asks what to show", async () => {
    const { form, change, saved } = await edit({ hide: ["hrv", "old"] }, { spec: { show: SHOW } });
    assert.deepEqual(form.data.show, ["sleep"]);
    change({ show: ["hrv"] });
    assert.deepEqual(saved.at(-1), { hide: ["sleep"] });
    assert.deepEqual(form.data.show, ["hrv"]);
    change({ show: ["hrv", "sleep"] });
    assert.deepEqual(saved.at(-1), {});
  });

  test("stores the range as a number, and nothing for the usual one", async () => {
    const { form, change, saved } = await edit({ range: 365 }, { spec: { range: true } });
    assert.equal(form.data.range, "365");
    change({ range: "42" });
    assert.deepEqual(saved.at(-1), { range: 42 });
    change({ range: "90" });
    assert.deepEqual(saved.at(-1), {});
  });

  test("asks for a weather entity only when the real weather is shown", async () => {
    const { form, change, saved, names } = await edit({}, { spec: { sky: true } });
    assert.deepEqual(names(), ["title", "weather"]);
    assert.equal(form.data.weather, "form");
    change({ weather: "real" });
    assert.deepEqual(saved.at(-1), { weather: "real" });
    assert.deepEqual(names(), ["title", "weather", "weather_entity"]);
    change({ weather_entity: "weather.home" });
    assert.deepEqual(saved.at(-1), { weather: "real", weather_entity: "weather.home" });
    change({ weather: "form" });
    assert.deepEqual(saved.at(-1), {});
  });

  test("builds the form again only for a new config or new athletes", async () => {
    const { editor, form, change, saved } = await edit({ title: "A" });
    const { schema, data } = form;
    const later = { callWS: async () => [], states: {} };
    editor.hass = later;
    editor.setConfig({ title: "A" });
    assert.equal(form.schema, schema);
    assert.equal(form.data, data);
    assert.equal(form.hass, later);

    change({ title: "B" });
    assert.equal(form.data.title, "B"); // the next change starts from this one
    const mine = form.data;
    editor.setConfig(saved.at(-1)); // Home Assistant hands it back
    assert.equal(form.data, mine);
    editor.setConfig({ title: "C" });
    assert.equal(form.data.title, "C");
  });

  test("works while the integration is not set up", async () => {
    const editor = new IntervalsCardEditor();
    editor.setConfig({});
    editor.hass = { callWS: () => Promise.reject({ code: "unknown_command" }) };
    await settle();
    assert.deepEqual(editor.children[0].schema.map(({ name }) => name), ["title"]);
  });
});

describe("the cards", () => {
  const TYPES = [
    "intervals-card",
    "intervals-climb-card",
    "intervals-night-card",
    "intervals-numbers-card",
    "intervals-trends-card",
    "intervals-week-card",
    "intervals-workout-card",
    "intervals-last-card",
  ];

  test("are all found by searching Intervals", () => {
    assert.deepEqual(window.customCards.map(({ type }) => type), TYPES);
    for (const { type, name, description, preview } of window.customCards) {
      assert.match(name, /^Intervals /);
      assert.ok(description && preview && customElements.get(type));
    }
  });

  test("give their editor the options they have", () => {
    const names = (type) => {
      const { spec } = customElements.get(type).getConfigElement();
      return ["show", "range", "moves", "sky"].filter((name) => spec[name]);
    };
    assert.deepEqual(TYPES.map(names), [
      ["show", "moves", "sky"],
      ["moves", "sky"],
      ["show", "moves"],
      [],
      ["range"],
      [],
      [],
      [],
    ]);
    const { show, sections } = customElements.get("intervals-card").spec;
    assert.deepEqual(show.map(([key]) => key), sections.map(({ key }) => key));
  });

  test("show last night's values without any training data", async () => {
    const wellness = {
      today: "2026-12-25",
      updated: NOW,
      fitness: { ctl: null, atl: null, form: null },
      history: [],
      night: [{ key: "sleep", value: 25920, date: "2026-12-25", low: null, high: null }],
      week: null,
      next_workout: null,
      last: null,
    };
    for (const [type, config] of [
      ["intervals-night-card", {}],
      ["intervals-card", { hide: ["climb"] }],
    ]) {
      const card = document.createElement(type);
      card.setConfig(config);
      card.hass = hass();
      mount(card);
      await settle();
      send(wellness);
      const text = get(card, "body").textContent;
      assert.match(text, /Sleep7 h 12 min/, type);
      assert.doesNotMatch(text, /No training data yet/, type);
      unmount(card);
    }
  });

  test("show what they can of a payload with nothing in it", async () => {
    const empty = {
      today: "2026-12-25",
      updated: NOW,
      fitness: { ctl: null },
      history: [["2026-12-25", 5, null]],
      night: [],
      race: null,
      eftp: null,
      week: null,
      next_workout: null,
      last: null,
    };
    const card = document.createElement("intervals-card");
    card.setConfig({ hide: ["climb"] }); // this needs a real page
    card.hass = hass();
    mount(card);
    await settle();
    send(empty);
    const text = get(card, "body").textContent;
    assert.equal(
      text,
      "Last night, against your normalNo sleep or recovery values in the last 7 days" +
        "No numbers yet" +
        "6 weeks90 days1 yearFitness and fatigueForm" +
        "This week, done against planned (load)No training this week yet" +
        "Next workoutNothing planned" +
        "No activities in the last 4 weeks",
    );
    assert.equal(connection.sends.size, 1);
  });
});
