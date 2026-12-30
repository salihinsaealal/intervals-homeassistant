import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { climbBody, formBar, words } from "../../custom_components/intervals_training/frontend/intervals-climb.js";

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

test("climbBody gives the numbers only to the card on its own", () => {
  const ctx = { today: "2026-12-25", hide: [] };
  assert.match(climbBody(payload(), ctx, true), /class="figures"/);
  assert.doesNotMatch(climbBody(payload(), ctx), /class="figures"/);
});

describe("formBar", () => {
  const at = (form, zone) => {
    const html = formBar(payload({ form, zone }));
    return { html, left: Number(/<u style="left:([\d.]+)%/.exec(html)[1]) };
  };

  test("marks the form in its own zone", () => {
    const edges = { high_risk: [0, 25], optimal: [25, 50], grey: [50, 68.75], fresh: [68.75, 87.5], transition: [87.5, 100] };
    for (const [form, zone] of [[-35, "high_risk"], [-12, "optimal"], [0, "grey"], [12, "fresh"], [25, "transition"]]) {
      const { html, left } = at(form, zone);
      const [low, high] = edges[zone];
      assert.ok(left > low && left < high, zone);
      assert.equal(html.match(/class="on"/g).length, 1);
    }
  });

  test("stays on the bar for extreme values", () => {
    assert.equal(at(-120, "high_risk").left, 1);
    assert.equal(at(90, "transition").left, 99);
  });

  test("says the value and the zone's range", () => {
    assert.match(at(-12.4, "optimal").html, />Form −12<.*>Optimal: −30 to −11</);
    assert.match(at(-35, "high_risk").html, />High risk: below −30</);
    assert.match(at(25, "transition").html, />Form \+25<.*>Transition: above \+20</);
  });

  test("is left out without a form value", () => {
    assert.equal(formBar(ALL_NULL), "");
    assert.equal(formBar(NO_FORM), "");
    assert.equal(formBar(null), "");
  });
});
