import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { FakeElement, install } from "./dom.mjs";
import { climbBody } from "../../custom_components/intervals_training/frontend/intervals-climb.js";
import {
  LAST,
  NIGHT,
  NUMBERS,
  TRENDS,
  WEEK,
  WORKOUT,
} from "../../custom_components/intervals_training/frontend/intervals-sections.js";

const TODAY = "2026-12-25";
const NAME = "<b>x</b> & co";
const HIDDEN = "A newer activity came from a source that can't be shared here.";
const METRIC = { length: "km", mass: "kg" };
const MILES = { length: "mi", mass: "lb" };

const ctx = (changes = {}, units = METRIC) => ({
  hass: { config: { unit_system: units }, locale: { language: "en-GB", time_format: "24" } },
  config: {},
  today: TODAY,
  tz: "UTC",
  notice: "",
  motion: "live",
  hide: [],
  ...changes,
});

/** What someone reads on the card. */
const text = (html) =>
  html
    .replace(/<svg.*?<\/svg>/gs, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const read = (section, payload, more, units) => {
  const html = section.body(payload, ctx(more, units));
  assert.doesNotMatch(html, /NaN|undefined|null/);
  return text(html);
};

describe("Last night", () => {
  const night = [
    { key: "sleep", value: 25920, date: TODAY, low: 23000, high: 28000 },
    { key: "hrv", value: 61.6, date: TODAY, low: 52, high: 70 },
    { key: "resting_hr", value: 48, date: TODAY, low: 45, high: 51 },
    { key: "weight", value: 70.6, date: "2026-12-24", low: 70.1, high: 71.4 },
  ];

  test("shows each value, and the day of one that is not from last night", () => {
    assert.equal(
      read(NIGHT, { night }),
      "Sleep 7 h 12 min HRV 62 ms Resting HR 48 bpm Weight Yesterday 70.6 kg The green band is your usual range.",
    );
    assert.match(read(NIGHT, { night }, {}, MILES), /155\.6 lb/);
  });

  test("gives the usual range in numbers too", () => {
    const html = NIGHT.body({ night }, ctx());
    assert.match(html, /role="img" aria-label="Usual range 6 h 23 min to 7 h 47 min"/);
    assert.match(html, /aria-label="Usual range 45 bpm to 51 bpm"/);
  });

  test("shows a value without a band until there is a usual range", () => {
    const html = NIGHT.body({ night: [{ ...night[1], low: null, high: null }] }, ctx());
    assert.match(text(html), /^HRV 62 ms$/);
    assert.doesNotMatch(html, /class="track"/);
  });

  test("dates every value once the data is from another day", () => {
    const shown = read(NIGHT, { night }, { today: null });
    assert.match(shown, /Sleep Fri 25 Dec 7 h 12 min/);
    assert.match(shown, /Weight Thu 24 Dec/);
  });

  test("leaves out what is hidden, and ignores unknown keys", () => {
    assert.match(read(NIGHT, { night }, { hide: ["sleep", "weight", "x"] }), /^HRV .* Resting HR 48 bpm The/);
    assert.equal(
      read(NIGHT, { night }, { hide: ["sleep", "hrv", "resting_hr", "weight"] }),
      "Everything on this card is switched off.",
    );
  });

  test("says so when there is nothing", () => {
    for (const payload of [{ night: [] }, {}]) {
      assert.equal(read(NIGHT, payload), "No sleep or recovery values in the last 7 days");
    }
    assert.equal(
      read(NIGHT, { night: night.slice(0, 1) }, { hide: ["sleep"] }),
      "No sleep or recovery values in the last 7 days",
    );
  });
});

describe("the resting heart rate's dot", () => {
  const night = [{ key: "resting_hr", value: 48, date: TODAY, low: 45, high: 51 }];

  test("beats at that rate, and only that dot does", () => {
    assert.match(NIGHT.body({ night }, ctx()), /class="heart" style="[^"]*--beat:1\.25s"/);
    const others = [{ key: "hrv", value: 48, date: TODAY, low: 45, high: 51 }];
    assert.doesNotMatch(NIGHT.body({ night: others }, ctx()), /heart|--beat/);
  });

  test("follows the motion option, the screen and the tab", () => {
    install();
    let see;
    let watching = true;
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        see = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {
        watching = false;
      }
    };
    const root = new FakeElement();
    const keep = {};
    const update = (motion) => NIGHT.after(root, {}, { keep, motion });

    update("live");
    assert.equal(root.className, "beats waits"); // not seen yet
    see(true);
    assert.equal(root.className, "beats");
    document.hidden = true;
    update("live"); // the card updates when the tab is hidden or shown
    assert.equal(root.className, "beats waits");
    document.hidden = false;
    update("off");
    assert.equal(root.className, "");

    update("opening");
    assert.equal(root.className, "beats twice");
    root.dispatchEvent(new Event("animationend"));
    update("opening");
    assert.equal(root.className, "twice"); // still, and not started again
    keep.heart.destroy();
    assert.equal(watching, false);
  });
});

describe("Numbers", () => {
  const fitness = { ctl: 50.6, atl: 62.4, form: -12 };

  test("shows the four numbers", () => {
    assert.equal(
      read(NUMBERS, { fitness, eftp: { sport: "Ride", watts: 268.3 } }),
      "51 Fitness 62 Fatigue −12 Form 268 W eFTP",
    );
  });

  test("names the sport of an eFTP that is not for cycling", () => {
    const label = (sport) => read(NUMBERS, { fitness, eftp: { sport, watts: 300 } });
    assert.match(label("Run"), /300 W Running eFTP$/);
    assert.match(label("VirtualRow"), /300 W Virtual row eFTP$/);
  });

  test("leaves out what is missing", () => {
    assert.equal(read(NUMBERS, { fitness, eftp: null }), "51 Fitness 62 Fatigue −12 Form");
    assert.equal(read(NUMBERS, { fitness: { ctl: 6, atl: null, form: null } }), "6 Fitness");
    assert.equal(read(NUMBERS, { fitness: { ctl: null, atl: null, form: null } }), "No numbers yet");
    assert.equal(read(NUMBERS, {}), "No numbers yet");
  });

  test("signs form, but not 0", () => {
    const form = (value) => read(NUMBERS, { fitness: { form: value } });
    assert.equal(form(7), "+7 Form");
    assert.equal(form(0), "0 Form");
  });
});

describe("Trends", () => {
  test("offers the three ranges and says when there is no history", () => {
    assert.match(read(TRENDS, { today: TODAY, history: [[TODAY, 50, 60]] }), /6 weeks 90 days 1 year/);
    assert.equal(read(TRENDS, { today: TODAY, history: [] }), "No fitness history yet");
    assert.equal(read(TRENDS, { today: TODAY }), "No fitness history yet");
  });
});

describe("This week", () => {
  const week = {
    start: "2026-12-21",
    done: [0, 85, 62, 95, 88, 0, 0],
    planned: [0, 80, 70, 95, 90, 78, 110],
    load_done: 330,
    load_planned: 523,
    hidden: false,
  };

  test("sums up the week against its plan or target", () => {
    assert.equal(read(WEEK, { week }), "Done Planned 330 done of 523 planned.");
    assert.equal(
      read(WEEK, { week: { ...week, planned: null, load_planned: 500 } }),
      "Done 330 done, weekly target 500.",
    );
    assert.equal(
      read(WEEK, { week: { ...week, planned: null, load_planned: null } }),
      "Done 330 done. Nothing planned.",
    );
  });

  test("does not present the total as certain when activities are hidden", () => {
    assert.equal(
      read(WEEK, { week: { ...week, hidden: true } }),
      "Done Planned At least 330 done of 523 planned. " +
        "Some activities this week can't be shared, so time and distance are hidden.",
    );
  });

  test("keeps its graph while only the numbers change, and ends it with the week", () => {
    install();
    let watching = 0;
    globalThis.ResizeObserver = class {
      observe() {
        watching += 1;
      }
      disconnect() {
        watching -= 1;
      }
    };
    const root = new FakeElement();
    const keep = {};
    const show = (payload) => {
      const html = WEEK.body(payload, ctx());
      if (html !== root.innerHTML) root.innerHTML = html;
      WEEK.after(root, payload, ctx({ keep }));
      return root.querySelector(".days");
    };
    const place = show({ week });
    assert.match(place.innerHTML, />85</);
    const moved = { ...week, done: [0, 86, 61, 95, 88, 0, 0] }; // the same total
    assert.equal(show({ week: moved }), place);
    assert.match(place.innerHTML, />86</);
    assert.match(show({ week: { ...moved, load_done: 331 } }).innerHTML, />86</);
    assert.equal(watching, 1);
    show({ week: null });
    assert.equal(watching, 0);
  });

  test("says so without a week", () => {
    assert.equal(read(WEEK, { week: null }), "No training this week yet");
  });
});

describe("Next workout", () => {
  const workout = {
    name: "Threshold 4 x 8",
    date: "2026-12-26",
    sport: "Ride",
    seconds: 3960,
    load: 78,
    steps: [[720, 55], [480, 95]],
    text: "- 12m 55%\n- 8m 95%",
  };
  const show = (changes, more) => read(WORKOUT, { next_workout: { ...workout, ...changes } }, more);

  test("gives the day, name, time and load, and the shape", () => {
    assert.equal(show({}), "Tomorrow: Threshold 4 x 8 1 h 6 min, load 78");
    assert.match(WORKOUT.body({ next_workout: workout }, ctx()), /<svg/);
    assert.match(show({}, { today: null }), /^Sat 26 Dec: Threshold/);
  });

  test("shows the text instead when there is no shape, with its lines", () => {
    const payload = { next_workout: { ...workout, steps: null, text: `Run ${NAME}\nEasy` } };
    const html = WORKOUT.body(payload, ctx());
    assert.doesNotMatch(html, /<svg|<b>x/);
    assert.match(html, /Run &lt;b&gt;x&lt;\/b&gt; &amp; co\nEasy/);
  });

  test("leaves out what is missing", () => {
    assert.equal(
      show({ name: null, seconds: null, load: null, steps: null, text: null }),
      "Tomorrow: Workout",
    );
    assert.equal(show({ seconds: null, load: 0 }), "Tomorrow: Threshold 4 x 8 load 0".replace("load", "Load"));
  });

  test("says when nothing is planned", () => {
    assert.equal(read(WORKOUT, { next_workout: null }), "Next workout Nothing planned");
  });
});

describe("Last ride", () => {
  const last = {
    name: "Morning Ride",
    sport: "Ride",
    start: `${TODAY}T07:05:00`,
    metres: 46200,
    seconds: 5640,
    load: 88,
    zones: [840, 2760],
    newer_hidden: false,
  };
  const show = (changes, more, units) => read(LAST, { last: { ...last, ...changes } }, more, units);

  test("is titled by the activity, at the time as written", () => {
    assert.equal(
      show({}, { tz: "Asia/Tokyo" }),
      "Morning Ride Today, 07:05 46.2 km Distance 1 h 34 min Time 88 Load Z1 14 min Z2 46 min",
    );
    assert.match(show({}, {}, MILES), /28\.7 mi Distance/);
    assert.match(show({}, { today: null }), /Fri 25 Dec, 07:05/);
  });

  test("leaves out what an activity does not have", () => {
    assert.equal(
      show({ name: null, sport: "WeightTraining", metres: null, zones: null, load: null }),
      "Weight training Today, 07:05 1 h 34 min Time",
    );
    assert.doesNotMatch(show({ metres: 0 }), /Distance/);
  });

  test("mentions a newer activity that is hidden", () => {
    assert.ok(show({ newer_hidden: true }).endsWith(HIDDEN));
  });

  test("shows that sentence alone when every activity is hidden", () => {
    const none = Object.fromEntries(Object.keys(last).map((key) => [key, null]));
    assert.equal(read(LAST, { last: { ...none, newer_hidden: true } }), HIDDEN);
  });

  test("shows an activity without a start time, without the time", () => {
    assert.equal(
      show({ start: null }),
      "Morning Ride 46.2 km Distance 1 h 34 min Time 88 Load Z1 14 min Z2 46 min",
    );
    assert.match(show({ start: null, newer_hidden: true }), /^Morning Ride .* newer activity/);
    assert.doesNotMatch(LAST.body({ last: { ...last, start: null } }, ctx()), /<div class="small"><\/div>/);
  });

  test("says when there are no activities", () => {
    assert.equal(read(LAST, { last: null }), "No activities in the last 4 weeks");
  });
});

test("markup in names is shown as text on every card", () => {
  const payload = {
    today: TODAY,
    fitness: {},
    race: { name: NAME, days: 3 },
    last: { name: NAME, start: `${TODAY}T07:05:00` },
    next_workout: { name: NAME, date: TODAY, text: NAME },
    eftp: { sport: NAME, watts: 200 },
  };
  for (const section of [LAST, WORKOUT, NUMBERS]) {
    const html = section.body(payload, ctx());
    assert.doesNotMatch(html, /<b>x/i);
    assert.match(html, /&lt;b&gt;x&lt;\/b&gt; &amp; co/i);
  }
  assert.doesNotMatch(climbBody(payload, ctx()), /<b>x/);
});
