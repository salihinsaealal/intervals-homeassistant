import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  ZONES,
  bandOf,
  cadence,
  climb,
  clock,
  currentDay,
  dayWord,
  distance,
  duration,
  esc,
  heightOf,
  hidden,
  motion,
  rangeOf,
  slice,
  staleText,
  status,
  timeZone,
  weight,
} from "../../custom_components/intervals_training/frontend/intervals-core.js";

const KM = { length: "km", mass: "kg" };
const MI = { length: "mi", mass: "lb" };

// Invented numbers, shaped like payload.py's reply.
const payload = (changes = {}) => ({
  today: "2026-12-25",
  updated: "2026-12-25T06:00:00+00:00",
  stale: false,
  fitness: {
    ctl: 50.6,
    atl: 62.4,
    form: -12,
    zone: "optimal",
    best_before: 61.8,
    six_weeks_ago: 44.1,
  },
  history: [["2026-12-25", 50.6, 62.4]],
  race: { name: "Race", date: "2027-01-03", days: 9 },
  last: null,
  ...changes,
});

const withFitness = (fitness) =>
  payload({ fitness: { ...payload().fitness, ...fitness } });

const noBadText = (text) => assert.doesNotMatch(text, /null|NaN|undefined/);

describe("esc", () => {
  test("leaves no raw markup characters", () => {
    const out = esc('<img onerror=x>&"');
    assert.equal(out, "&lt;img onerror=x&gt;&amp;&quot;");
    assert.doesNotMatch(out.replace(/&(amp|lt|gt|quot|#39);/g, ""), /[<>&"]/);
  });

  test("is safe in a single-quoted attribute", () => {
    assert.equal(esc("it's"), "it&#39;s");
  });

  test("takes numbers, and nothing as an empty string", () => {
    assert.equal(esc(0), "0");
    assert.equal(esc(null), "");
    assert.equal(esc(undefined), "");
    assert.equal(esc(NaN), "");
  });
});

describe("ZONES", () => {
  test("names every zone the integration sends, tired to fresh", () => {
    assert.deepEqual(
      ZONES.map((zone) => [zone.key, zone.name, zone.colour, zone.meaning]),
      [
        ["high_risk", "High risk", "var(--peak, #e0455a)", "Very tired. Take it easy for a few days."],
        ["optimal", "Optimal", "var(--ahead, #22a99a)", "Training hard enough to get fitter."],
        ["grey", "Grey zone", "var(--ink2, #a3a8b0)", "Holding steady, neither tired nor fresh."],
        ["fresh", "Fresh", "var(--low, #3f86f0)", "Rested and ready for a hard effort or race."],
        ["transition", "Transition", "var(--high, #c48a12)", "Very rested. Fitness will start to drop."],
      ],
    );
  });
});

describe("heightOf", () => {
  test("runs from 40% of the best to the best", () => {
    assert.equal(heightOf(62, 62), 1);
    assert.equal(heightOf(24.8, 62), 0);
    assert.equal(heightOf(10, 62), 0);
    assert.equal(heightOf(43.4, 62), 0.5);
    assert.equal(heightOf(80, 62), 1);
  });

  test("is the summit when there is no best yet", () => {
    assert.equal(heightOf(5, null), 1);
    assert.equal(heightOf(0, 0), 1);
  });

  test("is null without fitness", () => {
    assert.equal(heightOf(null, 62), null);
  });
});

describe("cadence", () => {
  test("goes from 30 when tired to 90 when fresh", () => {
    assert.equal(cadence(-40), 30);
    assert.equal(cadence(35), 90);
    assert.equal(cadence(-2.5), 60);
  });

  test("is clamped, and null without form", () => {
    assert.equal(cadence(-100), 30);
    assert.equal(cadence(100), 90);
    assert.equal(cadence(null), null);
  });
});

describe("climb", () => {
  test("places the rider and the marker under the year's best", () => {
    const scene = climb(payload());
    assert.equal(scene.at, heightOf(50.6, 61.8));
    assert.equal(scene.marker, heightOf(44.1, 61.8));
    assert.equal(scene.best, 62);
    assert.equal(scene.isNewBest, false);
    assert.equal(scene.change, 7);
    assert.equal(scene.zone, ZONES[1]);
    assert.equal(scene.rain, 0);
    assert.equal(scene.raceText, "Race in 9 days");
  });

  test("says how fitness moved in 6 weeks", () => {
    const line = (ctl, six) => climb(withFitness({ ctl, six_weeks_ago: six })).line;
    assert.equal(line(51, 44), "Fitness 51, 7 higher than 6 weeks ago");
    assert.equal(line(44, 51), "Fitness 44, 7 lower than 6 weeks ago");
    assert.equal(line(51, 51), "Fitness 51, same as 6 weeks ago");
  });

  test("takes the difference between the rounded numbers", () => {
    const scene = climb(withFitness({ ctl: 50.6, six_weeks_ago: 44.4 }));
    assert.equal(scene.change, 7);
    assert.equal(scene.line, "Fitness 51, 7 higher than 6 weeks ago");
    assert.equal(
      climb(withFitness({ ctl: 50.4, six_weeks_ago: 49.6 })).line,
      "Fitness 50, same as 6 weeks ago",
    );
  });

  test("has no marker before there are 6 weeks of data", () => {
    const scene = climb(withFitness({ ctl: 51, six_weeks_ago: null }));
    assert.equal(scene.line, "Fitness 51");
    assert.equal(scene.marker, null);
    assert.equal(scene.change, null);
  });

  test("calls a new best only against an earlier one, on rounded numbers", () => {
    const isNewBest = (ctl, best) =>
      climb(withFitness({ ctl, best_before: best })).isNewBest;
    assert.equal(isNewBest(61.6, 62.4), true);
    assert.equal(isNewBest(63, 61.8), true);
    assert.equal(isNewBest(61.4, 61.8), false);
    assert.equal(isNewBest(61.4, null), false);
  });

  test("measures a new best against today, so the marker is not too high", () => {
    const scene = climb(withFitness({ ctl: 70, best_before: 60, six_weeks_ago: 55 }));
    assert.equal(scene.at, 1);
    assert.equal(scene.marker, heightOf(55, 70));
    assert.ok(Math.abs(scene.marker - 0.64) < 0.01);
    assert.equal(scene.best, 60);
    assert.equal(scene.isNewBest, true);
  });

  test("has no new best in the first 6 weeks, when every day is one", () => {
    const scene = climb(withFitness({ ctl: 9, best_before: 7, six_weeks_ago: null }));
    assert.equal(scene.at, 1);
    assert.equal(scene.isNewBest, false);
    assert.equal(scene.best, null); // "Best 7" beside fitness 9 would be wrong
    assert.equal(climb(withFitness({ ctl: 6, best_before: 7, six_weeks_ago: null })).best, 7);
  });

  test("still places the rider when form, zone and race are unknown", () => {
    const fitness = { ...payload().fitness, atl: null, form: null, zone: null };
    const scene = climb(payload({ fitness, race: null }));
    assert.equal(scene.at, heightOf(50.6, 61.8));
    assert.equal(scene.zone, null);
    assert.equal(scene.rain, 0);
    assert.equal(scene.raceText, "");
    assert.equal(scene.line, "Fitness 51, 7 higher than 6 weeks ago");
  });

  test("puts a first day at the summit with no best to show", () => {
    const scene = climb(withFitness({ best_before: null }));
    assert.equal(scene.at, 1);
    assert.equal(scene.best, null);
  });

  test("never calls a fitness of 0 a new best", () => {
    for (const ctl of [0, 0.4]) {
      const scene = climb(withFitness({ ctl, best_before: 0, six_weeks_ago: 0 }));
      assert.equal(scene.isNewBest, false);
      assert.equal(scene.line, "Fitness 0, same as 6 weeks ago");
    }
  });

  test("counts down to a race within 14 days", () => {
    const text = (days) => climb(payload({ race: { days } })).raceText;
    assert.equal(text(0), "Race today");
    assert.equal(text(1), "Race in 1 day");
    assert.equal(text(9), "Race in 9 days");
    assert.equal(text(14), "Race in 14 days");
    assert.equal(text(15), "");
    assert.equal(text(-1), "");
    assert.equal(text(null), "");
    assert.equal(climb(payload({ race: null })).raceText, "");
  });

  test("rains only below -30, harder the deeper it goes", () => {
    const rain = (form) => climb(withFitness({ form })).rain;
    assert.equal(rain(35), 0);
    assert.equal(rain(-30), 0);
    assert.ok(rain(-31) > 0);
    assert.ok(rain(-40) > rain(-31));
    assert.equal(rain(null), 0);
  });

  test("is still, with no number, without a fitness value", () => {
    const scene = climb(
      withFitness({ ctl: null, atl: null, form: null, zone: null }),
    );
    assert.deepEqual(scene, {
      at: null,
      marker: null,
      best: null,
      isNewBest: false,
      change: null,
      zone: null,
      rain: 0,
      raceText: "Race in 9 days",
      line: "No fitness value yet",
    });
  });

  test("copes with no payload or no fitness", () => {
    for (const empty of [null, {}, payload({ fitness: null, race: null })]) {
      const scene = climb(empty);
      assert.equal(scene.at, null);
      assert.equal(scene.line, "No fitness value yet");
      assert.equal(scene.raceText, "");
    }
  });
});

describe("bandOf", () => {
  const inside = (at) => assert.ok(at >= 0 && at <= 100, `${at}`);

  test("shows the usual range in the middle of the track", () => {
    assert.deepEqual(bandOf({ value: 25000, low: 23000, high: 27000 }), {
      low: 30,
      high: 70,
      at: 50,
    });
  });

  test("keeps the dot on the track", () => {
    assert.equal(bandOf({ value: 1e9, low: 40, high: 50 }).at, 100);
    assert.equal(bandOf({ value: -1e9, low: 40, high: 50 }).at, 0);
  });

  test("copes with a range of one value", () => {
    assert.deepEqual(bandOf({ value: 70, low: 70, high: 70 }), {
      low: 50,
      high: 50,
      at: 50,
    });
    inside(bandOf({ value: 75, low: 70, high: 70 }).at);
    inside(bandOf({ value: 1, low: 0, high: 0 }).at);
  });

  test("is null without a range or a value", () => {
    assert.equal(bandOf({ value: 48, low: null, high: null }), null);
    assert.equal(bandOf({ value: 48 }), null);
    assert.equal(bandOf({ value: null, low: 40, high: 50 }), null);
    assert.equal(bandOf(null), null);
  });
});

describe("slice", () => {
  const history = [
    ["2026-12-22", 1, 1],
    ["2026-12-23", 2, 2],
    ["2026-12-24", 3, 3],
    ["2026-12-25", 4, 4],
    ["2026-12-26", 5, 5],
    ["2026-12-27", 6, 6],
  ];
  const dates = (rows) => rows.map((row) => row[0].slice(8));

  test("splits at today, and the planned line starts there", () => {
    const { past, planned } = slice(history, "2026-12-25", 2);
    assert.deepEqual(dates(past), ["23", "24", "25"]);
    assert.deepEqual(dates(planned), ["25", "26", "27"]);
  });

  test("plans nothing when there is no later day", () => {
    assert.deepEqual(slice(history.slice(0, 4), "2026-12-25", 90).planned, []);
  });

  test("joins from the last day when today is missing", () => {
    const gap = history.filter((row) => row[0] !== "2026-12-25");
    assert.deepEqual(dates(slice(gap, "2026-12-25", 90).planned), ["24", "26", "27"]);
  });

  test("counts calendar days across a clock change", () => {
    const rows = [["2026-03-07", 1, 1], ["2026-03-08", 2, 2], ["2026-03-09", 3, 3]];
    assert.equal(slice(rows, "2026-03-09", 1).past.length, 2);
  });

  test("is empty without history or today", () => {
    const empty = { past: [], planned: [] };
    assert.deepEqual(slice(null, "2026-12-25", 42), empty);
    assert.deepEqual(slice(history, null, 42), empty);
  });
});

describe("amounts", () => {
  test("duration", () => {
    assert.equal(duration(3960), "1 h 6 min");
    assert.equal(duration(2700), "45 min");
    assert.equal(duration(25920), "7 h 12 min");
    assert.equal(duration(3600), "1 h");
    assert.equal(duration(3599), "1 h");
    assert.equal(duration(0), "0 min");
  });

  test("distance follows Home Assistant's units", () => {
    assert.equal(distance(46200, KM), "46.2 km");
    assert.equal(distance(46200, MI), "28.7 mi");
    assert.equal(distance(800, KM), "800 m");
    assert.equal(distance(800, MI), "0.5 mi");
    assert.equal(distance(999.7, KM), "1.0 km");
    assert.equal(distance(46200, null), "46.2 km");
  });

  test("weight follows Home Assistant's units", () => {
    assert.equal(weight(70.6, KM), "70.6 kg");
    assert.equal(weight(70.6, MI), "155.6 lb");
    assert.equal(weight(70.6, null), "70.6 kg");
  });

  test("nothing is an empty string", () => {
    for (const value of [null, undefined, NaN]) {
      assert.equal(duration(value), "");
      assert.equal(distance(value, KM), "");
      assert.equal(weight(value, MI), "");
    }
  });
});

describe("clock", () => {
  // Home Assistant's hass.locale.
  const locale = (language, time_format = "language") => ({ language, time_format });
  const GB = locale("en-GB");

  test("shows a time without an offset as written", () => {
    for (const tz of ["Asia/Kuala_Lumpur", "America/Los_Angeles", null]) {
      assert.equal(clock("2026-12-25T07:05:00", GB, tz), "07:05");
    }
    // A wall-clock time that a zone's daylight saving would skip.
    assert.equal(clock("2026-03-08T02:30:00", GB, "America/Los_Angeles"), "02:30");
  });

  test("shows a time with an offset in the given zone", () => {
    const iso = "2026-12-25T06:05:12.123456+00:00";
    assert.equal(clock(iso, GB, "Asia/Kuala_Lumpur"), "14:05");
    assert.equal(clock(iso, GB, "America/Los_Angeles"), "22:05");
    assert.equal(clock("2026-12-25T06:05:00Z", GB, "UTC"), "06:05");
  });

  test("follows the language, or the 12 or 24 hours the user chose", () => {
    const at = (time, ...args) => clock(`2026-12-25T${time}:00`, locale(...args), null);
    assert.equal(at("14:05", "en-US"), "2:05 pm");
    assert.equal(at("14:05", "en-US", "24"), "14:05");
    assert.equal(at("00:05", "en-US", "24"), "00:05");
    assert.equal(at("14:05", "en-GB", "12"), "2:05 pm");
    assert.equal(at("00:05", "en-GB", "12"), "12:05 am");
    assert.equal(at("12:00", "en-GB", "12"), "12:00 pm");
  });

  test("is in English whatever the language, like all card text", () => {
    const at = (...args) => clock("2026-12-25T14:05:00", locale(...args), null);
    for (const language of ["ms", "ar-EG", "ko", "fi"]) {
      assert.equal(at(language, "12"), "2:05 pm");
      assert.equal(at(language, "24"), "14:05");
    }
  });

  test("follows the browser for the system format", () => {
    const browser = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions();
    const other = browser.hour12 ? "en-GB" : "en-US";
    const text = clock("2026-12-25T14:05:00", locale(other, "system"), null);
    assert.equal(/^14/.test(text), !browser.hour12);
  });

  test("is empty without a time", () => {
    for (const iso of [null, "", "soon", "2026-12-25"]) {
      assert.equal(clock(iso, GB, "UTC"), "");
    }
    noBadText(clock("2026-12-25T07:05:00", null, null));
    assert.notEqual(clock("2026-12-25T07:05:00", null, null), "");
  });
});

describe("timeZone", () => {
  test("is the server's only when the user chose it", () => {
    const hass = (time_zone) => ({ locale: { time_zone }, config: { time_zone: "Asia/Tokyo" } });
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.equal(timeZone(hass("server")), "Asia/Tokyo");
    assert.equal(timeZone(hass("local")), browser);
    assert.equal(timeZone({}), browser);
  });
});

describe("currentDay", () => {
  const KL = "Asia/Kuala_Lumpur";
  const day = (changes, now, stale = true) =>
    currentDay(payload({ time_zone: KL, ...changes }), "UTC", Date.parse(now), stale);

  test("is the payload's day until the athlete's midnight", () => {
    // updated at 14:00 in Kuala Lumpur
    assert.equal(day({}, "2026-12-25T15:59:00Z"), "2026-12-25");
    assert.equal(day({}, "2026-12-25T16:01:00Z"), null);
    assert.equal(day({}, "2026-12-27T06:00:00Z"), null);
    assert.equal(day({}, "2026-12-25T16:01:00Z", false), null); // before the next update
  });

  test("follows the athlete, wherever Home Assistant is", () => {
    const west = {
      time_zone: "America/Los_Angeles",
      today: "2026-12-24",
      updated: "2026-12-25T06:00:00+00:00", // 22:00 on the 24th there
    };
    assert.equal(day(west, "2026-12-25T07:59:00Z"), "2026-12-24");
    assert.equal(day(west, "2026-12-25T08:01:00Z"), null);
  });

  test("uses Home Assistant's zone when the browser does not know the athlete's", () => {
    for (const time_zone of ["Nowhere/New", null, undefined]) {
      assert.equal(day({ time_zone }, "2026-12-25T23:59:00Z"), "2026-12-25");
      assert.equal(day({ time_zone }, "2026-12-26T00:01:00Z"), null);
    }
  });

  test("is unknown for old data fetched the day before, or at no known time", () => {
    const before = { updated: "2026-12-24T14:00:00+00:00" };
    assert.equal(day(before, "2026-12-25T06:00:00Z"), null);
    assert.equal(day(before, "2026-12-25T06:00:00Z", false), "2026-12-25");
    assert.equal(day({ updated: null }, "2026-12-25T06:00:00Z"), null);
    assert.equal(currentDay(null, KL, 0, false), null);
    assert.equal(currentDay({}, KL, 0, false), null);
  });
});

describe("staleText", () => {
  const locale = { language: "en-GB", time_format: "language" };
  const text = (updated, now, tz = "Asia/Kuala_Lumpur") =>
    staleText({ updated }, locale, tz, Date.parse(now));
  const updated = "2026-12-25T06:05:00+00:00";

  test("gives the time of today's data", () => {
    assert.equal(
      text(updated, "2026-12-25T09:00:00Z"),
      "Can't reach Intervals.icu, showing data from 14:05",
    );
  });

  test("gives the day too when the data is older, so it can't pass for today's", () => {
    assert.equal(
      text(updated, "2026-12-25T17:00:00Z"), // past midnight in Kuala Lumpur
      "Can't reach Intervals.icu, showing data from yesterday, 14:05",
    );
    assert.equal(
      text(updated, "2026-12-28T09:00:00Z"),
      "Can't reach Intervals.icu, showing data from Fri 25 Dec, 14:05",
    );
  });

  test("makes no time up", () => {
    assert.equal(text(null, "2026-12-25T09:00:00Z"), "Can't reach Intervals.icu, showing older data");
  });
});

describe("dayWord", () => {
  test("names the days around today", () => {
    assert.equal(dayWord("2026-12-25", "2026-12-25"), "Today");
    assert.equal(dayWord("2026-12-24", "2026-12-25"), "Yesterday");
    assert.equal(dayWord("2026-12-26", "2026-12-25"), "Tomorrow");
    assert.equal(dayWord("2027-01-01", "2026-12-31"), "Tomorrow");
    assert.equal(dayWord("2026-03-08", "2026-03-09"), "Yesterday");
  });

  test("gives other days their weekday and date", () => {
    assert.equal(dayWord("2026-12-27", "2026-12-25"), "Sun 27 Dec");
    assert.equal(dayWord("2027-01-03", "2026-12-25"), "Sun 3 Jan");
  });

  test("reads the date of a start time", () => {
    assert.equal(dayWord("2026-12-25T23:59:00", "2026-12-25"), "Today");
  });

  test("is empty without a date", () => {
    assert.equal(dayWord(null, "2026-12-25"), "");
    assert.equal(dayWord("soon", "2026-12-25"), "");
    assert.equal(dayWord("2026-12-27", null), "Sun 27 Dec");
  });
});

describe("status", () => {
  const now = Date.parse("2026-12-25T06:10:00Z");
  const empty = payload({
    fitness: { ctl: null, atl: null, form: null, zone: null },
    history: [],
    last: null,
  });

  test("is loading with no payload yet", () => {
    assert.equal(status(null, true, now), "loading");
    assert.equal(status(undefined, false, now), "loading");
  });

  test("is empty with no fitness, history or activity", () => {
    assert.equal(status(empty, true, now), "empty");
    assert.equal(status({}, true, now), "empty");
  });

  test("is ok with any one of them", () => {
    assert.equal(status(payload(), true, now), "ok"); // a new account
    assert.equal(status({ ...empty, last: { newer_hidden: true } }, true, now), "ok");
    assert.equal(status({ ...empty, history: [["2026-12-25", 1, 1]] }, true, now), "ok");
    assert.equal(status({ ...empty, fitness: { ctl: 1 } }, true, now), "ok");
    assert.equal(status({ ...empty, night: [{ key: "sleep", value: 25920 }] }, true, now), "ok");
    assert.equal(status({ ...empty, night: [] }, true, now), "empty");
  });

  test("is stale when told, cut off, or 45 minutes old", () => {
    assert.equal(status(payload({ stale: true }), true, now), "stale");
    assert.equal(status(payload(), false, now), "stale");
    const at = (minutes) => Date.parse(payload().updated) + minutes * 60000;
    assert.equal(status(payload(), true, at(45)), "ok");
    assert.equal(status(payload(), true, at(46)), "stale");
    assert.equal(status(payload({ updated: null }), true, at(999)), "ok");
  });

  test("uses the time now by default", () => {
    assert.equal(status(payload({ updated: new Date().toISOString() }), true), "ok");
    assert.equal(status(payload({ updated: "2000-01-01T00:00:00+00:00" }), true), "stale");
  });
});

describe("motion", () => {
  test("is live unless the card says otherwise", () => {
    for (const config of [null, undefined, {}, { motion: "fast" }, { motion: "live" }]) {
      assert.equal(motion(config, false), "live");
    }
    assert.equal(motion({ motion: "opening" }, false), "opening");
    assert.equal(motion({ motion: "off" }, false), "off");
  });

  test("is off for people who ask for less motion", () => {
    assert.equal(motion({}, true), "off");
    assert.equal(motion({ motion: "opening" }, true), "off");
  });
});

describe("card options", () => {
  test("hide takes a list, or one key", () => {
    assert.deepEqual(hidden({ hide: ["a", "b"] }), ["a", "b"]);
    assert.deepEqual(hidden({ hide: "a" }), ["a"]);
    for (const config of [null, {}, { hide: null }]) assert.deepEqual(hidden(config), []);
  });

  test("range is one that is offered, or 90 days", () => {
    assert.equal(rangeOf({ range: 42 }), 42);
    assert.equal(rangeOf({ range: "365" }), 365);
    for (const range of [undefined, null, 7, "year"]) assert.equal(rangeOf({ range }), 90);
  });
});
