import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { slice } from "../../custom_components/intervals_training/frontend/intervals-core.js";
import { FakeElement, install } from "./dom.mjs";
import {
  TRENDS_HTML,
  Trends,
  WeekGraph,
  shapeSvg,
  trendPoints,
  trendSvg,
  weekSvg,
  zonesHtml,
} from "../../custom_components/intervals_training/frontend/intervals-charts.js";

const TODAY = "2026-12-25"; // a Friday
const BAD = /NaN|undefined|null|Infinity/;
const day = (away) =>
  new Date(Date.parse(TODAY) + away * 86400000).toISOString().slice(0, 10);
const rows = (from, to, row = (i) => [50 + i / 10, 60 + (i % 7)]) =>
  Array.from({ length: to - from + 1 }, (_, i) => [day(from + i), ...row(from + i)]);
const cut = (history, days = 90) => slice(history, TODAY, days);

const label = (svg) => /^<svg [^>]*role="img" aria-label="([^"]*)"/.exec(svg)?.[1];
const count = (text, part) => text.split(part).length - 1;

/** The points of the solid or the dashed line of one series. */
function line(svg, name, planned) {
  const path = [...svg.matchAll(/<path class="([^"]+)" d="([^"]*)"/g)].find(
    ([, cls]) => cls === (planned ? `${name} planned` : name),
  );
  return path ? [...path[2].matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((p) => [+p[1], +p[2]]) : [];
}

describe("trendSvg", () => {
  const FULL = cut(rows(-365, 14));

  test("draws any history without a bad number", () => {
    const inputs = {
      full: FULL,
      "one day": cut(rows(0, 0)),
      "three days": cut(rows(-2, 0)),
      "only planned": { past: [], planned: rows(1, 5) },
      "no fatigue": cut(rows(-20, 5, () => [50, null])),
      "gaps in fatigue": cut(rows(-20, 5, (i) => [50, i % 3 ? 60 : null])),
      flat: cut(rows(-20, 0, () => [0, 0])),
      extreme: cut(rows(-20, 0, (i) => [i % 2 ? 300 : 0, i % 2 ? 0 : 400])),
    };
    for (const [name, input] of Object.entries(inputs)) {
      for (const kind of ["fitness", "form"]) {
        for (const width of [240, 298, 468]) {
          const svg = trendSvg(input, kind, width, TODAY);
          assert.doesNotMatch(svg, BAD, `${name}, ${kind}`);
        }
      }
    }
  });

  test("is empty without history, or without any form", () => {
    const none = { past: [], planned: [] };
    assert.equal(trendSvg(none, "fitness", 300, TODAY), "");
    assert.equal(trendSvg(none, "form", 300, TODAY), "");
    assert.equal(trendSvg(cut(rows(-20, 0, () => [50, null])), "form", 300, TODAY), "");
  });

  test("dashes the planned part only, and joins it to today", () => {
    const svg = trendSvg(FULL, "fitness", 300, TODAY);
    assert.match(svg, /<path class="ctl planned"[^>]*stroke-dasharray/);
    assert.doesNotMatch(/<path class="ctl"[^>]*>/.exec(svg)[0], /dasharray/);
    assert.deepEqual(line(svg, "ctl", true)[0], line(svg, "ctl").at(-1));
    assert.equal(line(svg, "atl", true).length, 15);

    const past = trendSvg(cut(rows(-90, 0)), "fitness", 300, TODAY);
    assert.doesNotMatch(past, /planned/i);
  });

  test("keeps every point inside the picture, higher values higher", () => {
    for (const kind of ["fitness", "form"]) {
      const svg = trendSvg(FULL, kind, 300, TODAY);
      const [, height] = /viewBox="0 0 300 (\d+)"/.exec(svg);
      for (const name of kind === "form" ? ["form"] : ["ctl", "atl"]) {
        const points = [...line(svg, name), ...line(svg, name, true)];
        assert.ok(points.length > 90);
        for (const [x, y] of points) {
          assert.ok(x >= 0 && x <= 300 && y >= 0 && y <= +height, `${x} ${y}`);
        }
      }
    }
    const ctl = line(trendSvg(FULL, "fitness", 300, TODAY), "ctl");
    assert.ok(ctl[0][1] > ctl.at(-1)[1]);
  });

  test("places days by date, so a gap in the history stays a gap", () => {
    const history = [[day(-10), 50, 60], [day(-9), 50, 60], [day(0), 50, 60]];
    const [a, b, c] = line(trendSvg(cut(history), "fitness", 300, TODAY), "ctl").map(([x]) => x);
    assert.ok(Math.abs((c - a) / (b - a) - 10) < 0.2);
  });

  test("breaks the line where a value is missing", () => {
    const history = rows(-4, 0, (i) => [50, i === -2 ? null : 60]);
    const svg = trendSvg(cut(history), "fitness", 300, TODAY);
    assert.equal(count(/class="atl" d="([^"]*)"/.exec(svg)[1], "M"), 2);
    assert.equal(count(/class="ctl" d="([^"]*)"/.exec(svg)[1], "M"), 1);
  });

  test("marks the four zone limits for form, on a graph of its own", () => {
    const svg = trendSvg(FULL, "form", 300, TODAY);
    for (const limit of ["−30", "−10", "+5", "+20"]) assert.ok(svg.includes(`>${limit}</text>`));
    assert.equal(count(svg, "<rect"), 5);
    assert.doesNotMatch(svg, /class="(ctl|atl)/);
    assert.doesNotMatch(trendSvg(FULL, "fitness", 300, TODAY), /class="form/);
  });

  test("describes itself with real numbers", () => {
    const history = [[day(-90), 40.4, 42], [day(-30), 55, 80], [day(0), 50.6, 62.4], [day(7), 53, 58]];
    assert.equal(
      label(trendSvg(cut(history), "fitness", 300, TODAY)),
      "Fitness and fatigue. Sat 26 Sep: fitness 40, fatigue 42. Today: fitness 51, fatigue 62. " +
        "Fri 1 Jan, planned: fitness 53, fatigue 58.",
    );
    assert.equal(
      label(trendSvg(cut(history), "form", 300, TODAY)),
      "Form. Sat 26 Sep: form −2, grey zone. Today: form −12, optimal. " +
        "Fri 1 Jan, planned: form −5, grey zone. Lowest −25, highest −2.",
    );
  });

  test("names the zone of the rounded form, as the integration does", () => {
    const zone = (form) => /form [^,]*, ([^.]*)\./.exec(
      label(trendSvg(cut(rows(0, 0, () => [100, 100 - form])), "form", 300, TODAY)),
    )[1];
    const edges = [[-31, "high risk"], [-30.4, "optimal"], [-10.6, "optimal"], [-10, "grey zone"],
      [5.4, "grey zone"], [6, "fresh"], [20.4, "fresh"], [21, "transition"]];
    for (const [form, name] of edges) assert.equal(zone(form), name, `${form}`);
  });

  test("says today only while it is", () => {
    assert.match(trendSvg(FULL, "form", 300, TODAY), />Today</);
    assert.match(trendSvg(FULL, "form", 300, TODAY), />90 days ago</);
    const old = trendSvg(FULL, "form", 300, null);
    assert.doesNotMatch(old, /today|days ago/i);
    assert.match(old, />Fri 25 Dec</);
  });
});

test("trendPoints gives each day once, with what it shows", () => {
  const points = trendPoints(cut(rows(-3, 2, () => [50.6, 62.4])), 300);
  assert.deepEqual(points.map(({ date }) => date), [-3, -2, -1, 0, 1, 2].map(day));
  assert.deepEqual(points.map(({ planned }) => planned), [false, false, false, false, true, true]);
  assert.deepEqual([points[0].ctl, points[0].atl], [50.6, 62.4]);
  assert.ok(Math.abs(points[0].form + 11.8) < 1e-9); // as it is, for a smooth line
  assert.ok(points.every(({ x }, i) => i === 0 || x > points[i - 1].x));
});

describe("weekSvg", () => {
  const WEEK = {
    start: "2026-12-21",
    done: [0, 85, 62, 95, 88, 0, 0],
    planned: [0, 80, 70, 95, 90, 78, 110],
    load_done: 330,
    load_planned: 523,
    hidden: false,
  };
  const heights = (svg, name) =>
    [...svg.matchAll(new RegExp(`<rect class="${name}"[^>]* height="([\\d.]+)"`, "g"))].map((m) => +m[1]);

  test("draws a bar for what was planned and one for what was done", () => {
    const svg = weekSvg(WEEK, TODAY);
    assert.doesNotMatch(svg, BAD);
    assert.equal(heights(svg, "plan").length, 6);
    assert.equal(heights(svg, "done").length, 4);
    assert.match(svg, />Rest</);
    assert.match(svg, />110</);
    assert.match(svg, /font-weight="700"[^>]*>Fri</);
    assert.equal(count(svg, 'font-weight="700"'), 1);
  });

  test("draws no planned bars without a plan, and calls no future day a rest day", () => {
    const svg = weekSvg({ ...WEEK, planned: null, load_planned: null }, TODAY);
    assert.equal(heights(svg, "plan").length, 0);
    assert.equal(count(svg, ">Rest<"), 1); // Monday
    assert.doesNotMatch(label(svg), /planned/);
  });

  test("never calls a day a rest day when activities are hidden", () => {
    const svg = weekSvg({ ...WEEK, hidden: true }, TODAY);
    assert.doesNotMatch(svg, /Rest|rest/);
  });

  test("fits any load in the picture", () => {
    for (const top of [1, 110, 900]) {
      const svg = weekSvg({ ...WEEK, done: [top, 0, 0, 0, 0, 0, 0] }, TODAY);
      for (const height of [...heights(svg, "done"), ...heights(svg, "plan")]) {
        assert.ok(height > 0 && height <= 125, `${height}`);
      }
    }
  });

  test("copes with an empty week and with none", () => {
    const empty = { ...WEEK, done: Array(7).fill(0), planned: null, load_done: 0, load_planned: null };
    assert.doesNotMatch(weekSvg(empty, TODAY), BAD);
    assert.doesNotMatch(weekSvg(empty, null), BAD);
    assert.equal(weekSvg(null, TODAY), "");
  });

  test("describes each day", () => {
    assert.equal(
      label(weekSvg(WEEK, TODAY)),
      "Load for each day. Mon: rest. Tue: 85 done, 80 planned. Wed: 62 done, 70 planned. " +
        "Thu: 95 done, 95 planned. Fri: 88 done, 90 planned. Sat: 78 planned. Sun: 110 planned.",
    );
  });

  test("marks no day as today once the data is old", () => {
    assert.doesNotMatch(weekSvg(WEEK, null), /font-weight="700"/);
  });

  test("says in its description that activities are hidden", () => {
    const note = "Some activities this week can't be shared.";
    const said = (week) => label(weekSvg(week, TODAY)).replace(/&#39;/g, "'");
    assert.ok(said({ ...WEEK, hidden: true }).endsWith(`Sun: 110 planned. ${note}`));
    const none = { ...WEEK, hidden: true, done: Array(7).fill(0), planned: null };
    assert.equal(said(none), `No load to show this week, 0 in all. ${note}`);
    assert.doesNotMatch(said(WEEK), /shared/);
  });

  test("fills any width, with text of one size", () => {
    for (const width of [240, 296, 466, 900]) {
      const svg = weekSvg(WEEK, TODAY, width);
      assert.doesNotMatch(svg, BAD);
      assert.match(svg, new RegExp(`viewBox="0 26 ${width} 144"`));
      const days = [...svg.matchAll(/ x="([\d.]+)" y="164" font-size="12"/g)].map((m) => +m[1]);
      assert.equal(days.length, 7);
      assert.ok(Math.abs(days[0] + days[6] - width) < 0.2, "as much room left as right");
      assert.ok(days[6] - days[0] > width * 0.8);
      const bars = [...svg.matchAll(/<rect class="\w+" x="([\d.]+)"[^>]* width="([\d.]+)"/g)];
      for (const [, x, wide] of bars) assert.ok(+x >= 0 && +x + +wide <= width);
    }
  });
});

describe("shapeSvg", () => {
  const bars = (svg) =>
    [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) =>
      m.slice(1).map(Number),
    );

  test("is empty without steps", () => {
    for (const steps of [null, undefined, [], [[0, 50]]]) assert.equal(shapeSvg(steps), "");
  });

  test("makes each step as wide as it is long and as high as it is hard", () => {
    const svg = shapeSvg([[720, 50], [480, 100], [720, 50]]);
    const [warm, hard, cool] = bars(svg);
    assert.doesNotMatch(svg, BAD);
    assert.ok(Math.abs(hard[3] / warm[3] - 2) < 0.01);
    assert.ok(warm[2] > hard[2]);
    assert.ok(cool[0] + cool[2] <= 320);
    assert.equal(
      label(svg),
      "3 steps, 32 min in all, from 50% to 100%. 8 min above 80%.",
    );
  });

  test("gives hard steps the colour that shows on a light card too", () => {
    const svg = shapeSvg([[600, 80], [600, 81]]);
    assert.deepEqual([...svg.matchAll(/fill="([^"]+)"/g)].map((m) => m[1]), ["var(--low)", "var(--fatigue)"]);
  });

  test("does not let one sprint flatten the rest", () => {
    const [easy, sprint] = bars(shapeSvg([[1200, 60], [10, 400]]));
    assert.ok(easy[3] >= 25);
    assert.ok(sprint[3] <= 70);
  });

  test("still shows steps that are very short or very easy", () => {
    const steps = Array.from({ length: 120 }, (_, i) => [i % 2 ? 15 : 45, i % 2 ? 0 : 120]);
    for (const [x, y, width, height] of bars(shapeSvg(steps))) {
      assert.ok(width > 0 && height > 0 && y >= 0 && x + width <= 320.01);
    }
  });
});

describe("zonesHtml", () => {
  test("names every zone with its time, however many there are", () => {
    for (const length of [1, 3, 5, 7, 10]) {
      const html = zonesHtml(Array.from({ length }, (_, i) => (i + 1) * 60));
      assert.doesNotMatch(html, BAD);
      for (let i = 1; i <= length; i += 1) assert.ok(html.includes(`Z${i} ${i} min`));
    }
  });

  test("leaves out zones without time, keeping the others' numbers", () => {
    const html = zonesHtml([840, 0, 20]);
    assert.match(html, /Z1 14 min/);
    assert.doesNotMatch(html, /Z2/);
    assert.match(html, /Z3 under 1 min/);
  });

  test("uses the mockup's five shades for five zones", () => {
    const html = zonesHtml([60, 60, 60, 60, 60]);
    for (let i = 1; i <= 5; i += 1) assert.ok(html.includes(`background:var(--z${i})`));
  });

  test("is empty without zones", () => {
    for (const zones of [null, undefined, [], [0, 0]]) assert.equal(zonesHtml(zones), "");
  });
});

/** Stands in for ResizeObserver: `resize()` tells everyone still watching. */
function watchSizes() {
  const watching = new Set();
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    observe() {
      watching.add(this);
    }
    disconnect() {
      watching.delete(this);
    }
  };
  return { watching, resize: () => watching.forEach(({ callback }) => callback()) };
}

describe("Trends", () => {
  const HISTORY = rows(-365, 14);
  const NOW = "Today: fitness 50, fatigue 60";

  function open(config = {}) {
    install();
    const sizes = watchSizes();
    const root = new FakeElement();
    root.innerHTML = TRENDS_HTML;
    const [fitness, form] = ["fitness", "form"].map((kind) => {
      const area = root.querySelector(`.${kind} .plot`);
      area.clientWidth = 300;
      const send = (type, more) => {
        const event = Object.assign(new Event(type, { cancelable: true }), more);
        area.dispatchEvent(event);
        return event;
      };
      return {
        area,
        send,
        key: (key) => send("keydown", { key }),
        tip: () => root.querySelector(`.${kind} .tip`).textContent,
        cursor: root.querySelector(`.${kind} .cursor`),
        svg: () => root.querySelector(`.${kind} .drawing`).innerHTML,
      };
    });
    const trends = new Trends(root);
    const update = (history = HISTORY, more = config) =>
      trends.update({ history, today: TODAY }, { config: more, today: TODAY });
    update();
    const chips = root.querySelectorAll(".chips button");
    const on = () =>
      chips.filter((c) => c.attributes["aria-pressed"] === "true").map((c) => c.dataset.days);
    return { trends, update, fitness, form, chips, on, sizes };
  }

  test("reads the day nearest the pointer", () => {
    const { fitness, form } = open();
    fitness.send("pointermove", { clientX: 0 });
    assert.match(fitness.tip(), /^Sat 26 Sep: fitness 41, fatigue /);
    assert.equal(fitness.cursor.hidden, false);
    assert.equal(fitness.cursor.style.left, "36px");
    fitness.send("pointerdown", { clientX: 300 });
    assert.match(fitness.tip(), /^Fri 8 Jan, planned: fitness 51, /);
    assert.equal(form.tip(), "");
    assert.equal(form.cursor.hidden, true);
  });

  test("a mouse leaving or the page scrolling ends the reading, a lifted finger does not", () => {
    const { fitness } = open();
    fitness.send("pointerdown", { clientX: 100 });
    fitness.send("pointerleave", { pointerType: "touch" });
    assert.notEqual(fitness.tip(), "");
    fitness.send("pointercancel");
    assert.equal(fitness.tip(), "");
    fitness.send("pointermove", { clientX: 100 });
    fitness.send("pointerleave", { pointerType: "mouse" });
    assert.equal(fitness.tip(), "");
    assert.equal(fitness.cursor.hidden, true);
  });

  test("reads day by day with the keys, from today and within the graph", () => {
    const { fitness } = open();
    const press = (key) => {
      assert.equal(fitness.key(key).defaultPrevented, true, key);
      return fitness.tip();
    };
    assert.equal(press("ArrowLeft"), NOW);
    assert.match(press("ArrowLeft"), /^Yesterday: /);
    assert.equal(press("ArrowRight"), NOW);
    assert.match(press("ArrowRight"), /^Tomorrow, planned: /);
    assert.match(press("End"), /^Fri 8 Jan, planned: /);
    assert.match(press("ArrowRight"), /^Fri 8 Jan/);
    assert.match(press("Home"), /^Sat 26 Sep: /);
    assert.match(press("ArrowLeft"), /^Sat 26 Sep: /);
    assert.equal(fitness.key("Tab").defaultPrevented, false);
    assert.match(fitness.tip(), /^Sat 26 Sep: /);
    fitness.key("Escape");
    assert.equal(fitness.tip(), "");
  });

  test("losing focus ends its own reading", () => {
    const { fitness } = open();
    fitness.key("ArrowLeft");
    fitness.send("blur");
    assert.equal(fitness.tip(), "");
    assert.equal(fitness.cursor.hidden, true);
  });

  test("tapping the other graph moves the reading there, and it stays", () => {
    const { fitness, form } = open();
    for (const [from, to] of [[fitness, form], [form, fitness]]) {
      from.send("pointerdown", { clientX: 100 });
      // A browser moves the focus after the pointer is down.
      to.send("pointerdown", { clientX: 200 });
      from.send("blur");
      assert.equal(from.tip(), "");
      assert.notEqual(to.tip(), "");
      assert.equal(to.cursor.hidden, false);
    }
  });

  test("tabbing away from a graph leaves the other's reading alone", () => {
    const { fitness, form } = open();
    fitness.key("ArrowLeft");
    form.send("pointermove", { clientX: 200 }); // the mouse is over the other
    const read = form.tip();
    assert.notEqual(read, "");
    fitness.send("blur");
    assert.equal(form.tip(), read);
    form.key("ArrowLeft");
    assert.notEqual(form.tip(), "");
    assert.equal(fitness.tip(), "");
  });

  test("the buttons change the range, and end the reading", () => {
    const { fitness, chips, on } = open();
    assert.deepEqual(on(), ["90"]);
    fitness.key("ArrowLeft");
    for (const [chip, first] of [[chips[0], "Fri 13 Nov"], [chips[2], "Thu 25 Dec"]]) {
      chip.dispatchEvent(new Event("click"));
      assert.deepEqual(on(), [chip.dataset.days]);
      assert.equal(fitness.tip(), "");
      assert.ok(label(fitness.svg()).includes(`fatigue. ${first}: `), label(fitness.svg()));
    }
  });

  test("a chosen range stays until the card's option changes", () => {
    const { chips, on, update } = open({ range: 42 });
    assert.deepEqual(on(), ["42"]);
    chips[2].dispatchEvent(new Event("click"));
    update(HISTORY, { range: 42, title: "T" });
    assert.deepEqual(on(), ["365"]);
    update(HISTORY, { range: 90 });
    assert.deepEqual(on(), ["90"]);
  });

  test("new data and a new size keep the day being read", () => {
    const { fitness, update, sizes } = open();
    fitness.key("ArrowLeft");
    fitness.key("ArrowLeft");
    assert.equal(fitness.tip(), "Yesterday: fitness 50, fatigue 59");
    const before = fitness.svg();
    update(rows(-365, 14, () => [70, 80]));
    assert.notEqual(fitness.svg(), before);
    assert.equal(fitness.tip(), "Yesterday: fitness 70, fatigue 80");

    const { left } = fitness.cursor.style;
    fitness.area.clientWidth = 460;
    sizes.resize();
    assert.match(fitness.svg(), /viewBox="0 0 460 200"/);
    assert.equal(fitness.tip(), "Yesterday: fitness 70, fatigue 80");
    assert.notEqual(fitness.cursor.style.left, left);
  });

  test("stops watching its size once it is gone", () => {
    const { trends, sizes } = open();
    assert.equal(sizes.watching.size, 1);
    trends.destroy();
    assert.equal(sizes.watching.size, 0);
  });
});

test("WeekGraph draws at the width it has, and again when that changes", () => {
  install();
  const sizes = watchSizes();
  const root = new FakeElement();
  root.innerHTML = `<div class="days"></div>`;
  const place = root.querySelector(".days");
  const week = { start: "2026-12-21", done: [0, 85, 0, 0, 0, 0, 0], planned: null, hidden: false };
  const graph = new WeekGraph(root);
  graph.update({ week }, { today: TODAY });
  assert.match(place.innerHTML, /viewBox="0 26 300 144"/); // no width yet
  for (const width of [296, 900]) {
    place.clientWidth = width;
    sizes.resize();
    assert.match(place.innerHTML, new RegExp(`viewBox="0 26 ${width} 144"`));
  }
  graph.update({ week: { ...week, done: [0, 99, 0, 0, 0, 0, 0] } }, { today: TODAY });
  assert.match(place.innerHTML, />99</);
  graph.destroy();
  assert.equal(sizes.watching.size, 0);
});
