import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import {
  Scene,
  climbBody,
  sceneModel,
  sceneSvg,
  words,
} from "../../custom_components/intervals_training/frontend/intervals-climb.js";

// Invented numbers, shaped like payload.py's reply.
const payload = (fitness = {}, changes = {}) => ({
  today: "2026-12-25",
  fitness: {
    ctl: 50.6,
    atl: 62.4,
    form: -12,
    zone: "optimal",
    best_before: 61.8,
    six_weeks_ago: 44.1,
    ...fitness,
  },
  trained_today: true,
  race: { name: "Race", date: "2027-01-03", days: 9 },
  ...changes,
});

const NEW_ACCOUNT = payload({ ctl: 6.2, form: -4, zone: "grey", best_before: 5.1, six_weeks_ago: null });
const NEW_BEST = payload({ ctl: 70, best_before: 60, six_weeks_ago: 55 });
const FALLEN = payload({ ctl: 44, six_weeks_ago: 51 });
const ALL_NULL = payload(
  { ctl: null, atl: null, form: null, zone: null, best_before: null, six_weeks_ago: null },
  { race: null, trained_today: false },
);
const NO_FORM = payload({ atl: null, form: null, zone: null });

const FRAME = { wheel: 0.6, drift: 0, progress: 1 };
const draw = (data, frame = {}) => sceneSvg(sceneModel(data), { ...FRAME, ...frame });
const has = (svg, name) => svg.includes(`class="${name}"`);
const riderX = (svg) => Number(/class="rider" transform="translate\(([\d.]+)/.exec(svg)[1]);
const markerX = (svg) => Number(/class="marker" cx="([\d.]+)"/.exec(svg)[1]);

describe("sceneSvg", () => {
  test("draws every payload without a bad number", () => {
    for (const data of [payload(), NEW_ACCOUNT, NEW_BEST, FALLEN, ALL_NULL, NO_FORM, {}, null]) {
      for (const progress of [0, 0.5, 1]) {
        const svg = draw(data, { progress, wheel: 7, drift: 500 });
        assert.doesNotMatch(svg, /NaN|undefined|null|Infinity/);
      }
    }
  });

  test("shows where fitness was 6 weeks ago, if known", () => {
    assert.ok(has(draw(payload()), "marker"));
    assert.ok(has(draw(payload()), "stretch"));
    const fresh = draw(NEW_ACCOUNT);
    assert.ok(has(fresh, "rider"));
    assert.ok(!has(fresh, "marker"));
    assert.ok(!has(fresh, "stretch"));
  });

  test("moves the rider from the marker to today", () => {
    for (const data of [payload(), FALLEN]) {
      const [start, middle, end] = [0, 0.5, 1].map((progress) => riderX(draw(data, { progress })));
      assert.equal(start, markerX(draw(data)));
      assert.equal(Math.sign(middle - start), Math.sign(end - start));
      assert.equal(Math.sign(end - middle), Math.sign(end - start));
    }
    assert.ok(riderX(draw(payload())) > markerX(draw(payload())));
    assert.ok(riderX(draw(FALLEN)) < markerX(draw(FALLEN)));
  });

  test("dashes the stretch only when fitness fell", () => {
    assert.match(draw(FALLEN), /stroke-dasharray/);
    assert.doesNotMatch(draw(payload()), /stroke-dasharray/);
    assert.doesNotMatch(draw(payload({ six_weeks_ago: 50.6 })), /stroke-dasharray/);
  });

  test("names the summit", () => {
    assert.match(draw(NEW_BEST), />New best</);
    assert.match(draw(payload()), />Best 62</);
    for (const data of [payload(), NEW_ACCOUNT, FALLEN, ALL_NULL]) {
      assert.doesNotMatch(draw(data), /New best/);
    }
    assert.doesNotMatch(draw(ALL_NULL), /Best/);
  });

  test("rains only in High risk", () => {
    assert.ok(has(draw(payload({ form: -36, zone: "high_risk" })), "rain"));
    assert.ok(!has(draw(payload({ form: -30, zone: "optimal" })), "rain"));
    assert.ok(!has(draw(ALL_NULL), "rain"));
  });

  test("puts a foot down when there was no training today", () => {
    const rest = payload({}, { trained_today: false });
    assert.match(draw(rest), /-9,-0\.5"/);
    assert.doesNotMatch(draw(payload()), /-9,-0\.5"/);
  });

  test("shows no sun, clouds or rider for numbers that are missing", () => {
    const noForm = draw(NO_FORM);
    assert.ok(has(noForm, "rider"));
    assert.ok(!has(noForm, "sun") && !has(noForm, "cloud"));
    assert.ok(!has(draw(ALL_NULL), "rider"));
    assert.match(draw(ALL_NULL), /No fitness value yet/);
  });

  test("uses its own gradient id", () => {
    const svg = sceneSvg({ ...sceneModel(payload()), id: "x7" }, FRAME);
    assert.match(svg, /id="x7"/);
    assert.match(svg, /url\(#x7\)/);
  });
});

describe("words", () => {
  test("name the zone and what it means", () => {
    assert.deepEqual(words(payload()), {
      name: "Optimal",
      say: "Training hard enough to get fitter.",
      race: "Race in 9 days",
      label:
        "Optimal. Training hard enough to get fitter. Fitness 51, 7 higher than 6 weeks ago. Best 62. Race in 9 days.",
    });
  });

  test("say when it is a day without training", () => {
    assert.equal(
      words(payload({}, { trained_today: false })).say,
      "Rest day. Training hard enough to get fitter.",
    );
  });

  test("say when today's workout is still to be done", () => {
    const waiting = (date, trained_today = false) =>
      words(payload({}, { trained_today, next_workout: { date } }));
    const today = waiting("2026-12-25");
    assert.equal(today.say, "Workout planned today. Training hard enough to get fitter.");
    assert.match(today.label, /^Optimal\. Workout planned today\. Training/);
    assert.match(waiting("2026-12-26").say, /^Rest day\. /);
    assert.match(waiting(null).say, /^Rest day\. /);
    assert.match(waiting("2026-12-25", true).say, /^Training/); // a second one, later
  });

  test("say what is missing, and nothing of today without any number", () => {
    const { name, say, label } = words(ALL_NULL);
    assert.equal(name, "No form value yet");
    assert.equal(say, "");
    assert.equal(label, "No form value yet. No fitness value yet.");
    assert.equal(words({ ...ALL_NULL, next_workout: { date: "2026-12-25" } }).say, "");
    assert.equal(words({ ...NO_FORM, trained_today: false }).say, "Rest day.");
  });

  test("say nothing of today once the data is from another day", () => {
    const old = { today: null };
    const race = { race: { name: "Race", days: 0 } };
    for (const data of [
      payload({}, { trained_today: false, ...race }),
      payload({}, { trained_today: false, next_workout: { date: "2026-12-25" } }),
    ]) {
      const { say, race: soon, label } = words(data, old);
      assert.equal(say, "Training hard enough to get fitter.");
      assert.equal(soon, "");
      assert.doesNotMatch(label, /today|Rest day|Race/);
    }
    assert.doesNotMatch(climbBody(payload({}, race), old), /Race/);
  });

  test("start the label with the notice when the data is old", () => {
    const notice = "Can't reach Intervals.icu, showing data from 14:05";
    const { label } = words(payload(), { today: "2026-12-25", notice });
    assert.match(label, /^Can't reach Intervals\.icu, showing data from 14:05\. Optimal\. /);
  });

  test("put the summit in the label only when it has a number", () => {
    assert.match(words(NEW_BEST).label, /New best\./);
    assert.doesNotMatch(words(NEW_ACCOUNT).label, /best/i);
  });
});

test("climbBody describes the scene for screen readers", () => {
  const html = climbBody(payload());
  assert.match(html, /role="img" aria-label="Optimal\. Training/);
  assert.match(html, />Optimal</);
  assert.match(html, />Race in 9 days</);
  assert.doesNotMatch(climbBody(ALL_NULL), /class="race"/);
});

describe("Scene", () => {
  const NAMES = ["requestAnimationFrame", "cancelAnimationFrame", "IntersectionObserver", "document"];
  let before, frames, now, observer, page, svg, drawn;

  beforeEach(() => {
    before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    frames = new Map();
    now = 1000;
    drawn = [];
    let ids = 0;
    page = Object.assign(new EventTarget(), { hidden: false });
    globalThis.document = page;
    globalThis.requestAnimationFrame = (callback) => (frames.set(++ids, callback), ids);
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        observer = { on: true, see: (isIntersecting) => callback([{ isIntersecting }]) };
      }
      observe() {}
      disconnect() {
        observer.on = false;
      }
    };
    svg = {
      set innerHTML(html) {
        drawn.push(html);
      },
    };
  });

  afterEach(() => {
    NAMES.forEach((name, i) => {
      if (before[i]) Object.defineProperty(globalThis, name, before[i]);
      else delete globalThis[name];
    });
  });

  /** Runs `seconds` of frames at 60 a second; returns how many were drawn. */
  const run = (seconds) => {
    let count = 0;
    for (const end = now + seconds * 1000; now < end; now += 1000 / 60) {
      const due = [...frames.values()];
      frames.clear();
      count += due.length;
      due.forEach((callback) => callback(now));
    }
    return count;
  };
  const scene = (mode, data = payload(), seen = true) => {
    const made = new Scene(svg);
    made.setMotion(mode);
    made.update(sceneModel(data));
    if (seen) observer.see(true);
    return made;
  };
  const last = () => drawn.at(-1);
  const REST_FRESH = payload({ form: 30, zone: "transition" }, { trained_today: false });

  test("rides from the marker to today in 1.5 seconds", () => {
    scene("live");
    assert.equal(riderX(last()), markerX(last()));
    run(1.4);
    assert.ok(riderX(last()) < riderX(draw(payload())));
    run(0.2);
    assert.equal(riderX(last()), riderX(draw(payload())));
  });

  test("keeps going when live, one frame at a time", () => {
    scene("live");
    run(2);
    assert.ok(run(1) >= 59);
    assert.ok(frames.size === 1);
  });

  test("stops after the opening", () => {
    scene("opening");
    assert.ok(run(1.6) > 60);
    assert.equal(run(1), 0);
    assert.equal(frames.size, 0);
  });

  test("draws one still picture of today when off", () => {
    scene("off");
    assert.equal(run(1), 0);
    assert.equal(riderX(last()), riderX(draw(payload())));
  });

  test("asks for no frames when nothing would move", () => {
    scene("live", REST_FRESH); // no pedalling and a clear sky
    run(2);
    assert.equal(run(1), 0);
    scene("live", ALL_NULL);
    assert.equal(run(1), 0);
  });

  test("stops off screen and in a hidden tab, and picks up where it was", () => {
    scene("live", payload(), false);
    assert.equal(run(1), 0);
    observer.see(true);
    assert.ok(run(0.5) > 0);
    const at = riderX(last());

    observer.see(false);
    assert.equal(run(60), 0);
    observer.see(true);
    run(0.02);
    assert.ok(riderX(last()) - at < 5);

    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(run(1), 0);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    assert.ok(run(1) > 0);
  });

  test("follows a change of motion or data while running", () => {
    const made = scene("live");
    run(0.5);
    made.setMotion("off");
    assert.equal(run(1), 0);
    assert.equal(riderX(last()), riderX(draw(payload())));
    made.setMotion("live");
    made.update(sceneModel(FALLEN));
    run(0.1);
    assert.equal(riderX(last()), riderX(draw(FALLEN))); // no second opening
  });

  test("leaves nothing running once destroyed", () => {
    const made = scene("live");
    run(0.5);
    made.destroy();
    assert.equal(frames.size, 0);
    assert.equal(observer.on, false);
    observer.see(true);
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(frames.size, 0);
  });
});
