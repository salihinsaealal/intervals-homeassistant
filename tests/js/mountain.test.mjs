import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { FakeElement, install } from "./dom.mjs";

install();
const { Mountain, VIEW_HTML } = await import(
  "../../custom_components/intervals_training/frontend/intervals-mountain.js"
);
const { RIDER, ROAD } = await import(
  "../../custom_components/intervals_training/frontend/intervals-road.js"
);
const { sceneModel } = await import(
  "../../custom_components/intervals_training/frontend/intervals-scene.js"
);

// Invented numbers, shaped like payload.py's reply.
const model = (fitness = {}, trained_today = true) =>
  sceneModel({
    trained_today,
    fitness: { ctl: 51, form: -12, zone: "optimal", best_before: 62, six_weeks_ago: 44, ...fitness },
  });
const SKY = { light: "day", cloud: 0.25, falls: "" };
const EMPTY = model({ ctl: null, form: null, zone: null, best_before: null, six_weeks_ago: null }, false);
const NAMES = ["requestAnimationFrame", "cancelAnimationFrame", "IntersectionObserver", "ResizeObserver", "Image"];

describe("Mountain", () => {
  let before, frames, now, seen, observing, asked, broken, refuses, view, bad, made, drawn;

  /** Notes what is drawn, and every number that is not one. */
  const pen = () =>
    new Proxy(
      {},
      {
        get: (kept, name) =>
          kept[name] ??
          ((...values) => {
            if (values.some((v) => typeof v === "number" && !Number.isFinite(v))) bad.push(name);
            if (name === "drawImage") drawn.push(values);
            if (name === "getImageData") return { data: new Uint8Array(160 * 160 * 4) };
            return { addColorStop() {} };
          }),
        set: (kept, name, value) => {
          if (typeof value === "number" && !Number.isFinite(value)) bad.push(name);
          kept[name] = value;
          return true;
        },
      },
    );

  beforeEach(() => {
    before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    frames = new Map();
    now = 1000;
    [asked, broken, bad, made, drawn] = [[], new Set(), [], [], []];
    observing = 0;
    refuses = false;
    let ids = 0;
    globalThis.requestAnimationFrame = (callback) => (frames.set(++ids, callback), ids);
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        seen = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {
        observing += 1;
      }
      disconnect() {
        observing -= 1;
      }
    };
    globalThis.ResizeObserver = class extends globalThis.IntersectionObserver {
      constructor() {
        super(() => {});
      }
    };
    globalThis.Image = class {
      width = 224 * 8;
      set src(url) {
        this.url = url;
        this.name = url.split("/").at(-1).split("?")[0];
        asked.push(this.name);
      }
      get src() {
        return this.url;
      }
      get complete() {
        return true;
      }
      get naturalWidth() {
        return broken.has(this.name) ? 0 : 1000;
      }
      decode() {
        if (refuses) return Promise.reject(new Error("refused"));
        return broken.has(this.name) ? Promise.reject(new Error("gone")) : Promise.resolve();
      }
    };
    FakeElement.prototype.getContext = pen;
    document.hidden = false;
    view = new FakeElement();
    view.clientWidth = 860;
    view.innerHTML = VIEW_HTML;
  });

  afterEach(() => {
    for (const mountain of made) mountain.destroy();
    delete FakeElement.prototype.getContext;
    NAMES.forEach((name, i) => {
      if (before[i]) Object.defineProperty(globalThis, name, before[i]);
      else delete globalThis[name];
    });
  });

  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };
  /** Runs `seconds` of frames at 60 a second; returns how many ran. */
  const run = async (seconds) => {
    let count = 0;
    for (const end = now + seconds * 1000; now < end; now += 1000 / 60) {
      const due = [...frames.values()];
      frames.clear();
      count += due.length;
      due.forEach((callback) => callback(now));
      if (count % 30 === 1) await settle();
    }
    return count;
  };
  const show = async (mode, data = model(), sky = SKY, visible = true) => {
    const mountain = new Mountain(view);
    made.push(mountain);
    mountain.setMotion(mode);
    mountain.setSky(sky);
    mountain.update(data);
    if (visible) seen(true);
    await settle();
    return mountain;
  };
  const place = (data) => data.at * ROAD.end;
  const tag = (key) => view.querySelector(`.${key}`);

  test("rides up to today, and never past it", async () => {
    const data = model();
    const mountain = await show("live", data);
    let last = mountain.at;
    assert.ok(last < place(data) - 0.25);
    for (let i = 0; i < 14; i++) {
      await run(1);
      assert.ok(mountain.at >= last && mountain.at <= place(data));
      last = mountain.at;
    }
    assert.equal(last, place(data));
  });

  test("rides again after a while on a day with training, and rests on another", async () => {
    const riding = await show("live");
    await run(14);
    await run(6);
    assert.ok(riding.at < place(model()));
    const resting = await show("live", model({}, false));
    await run(26);
    assert.equal(resting.at, place(model()));
  });

  test("rides once for the opening, then asks for no more frames", async () => {
    const mountain = await show("opening");
    await run(16);
    assert.equal(mountain.at, place(model()));
    assert.equal(await run(1), 0);
    mountain.update(model({ ctl: 52 }));
    assert.equal(mountain.at, place(model({ ctl: 52 }))); // no second ride
    assert.equal(await run(1), 0);
  });

  test("is one still picture when off", async () => {
    const mountain = await show("off");
    assert.equal(mountain.at, place(model()));
    assert.equal(await run(1), 0);
    assert.ok(drawn.length > 0);
  });

  test("stops off screen, in a hidden tab and once destroyed", async () => {
    const mountain = await show("live", model(), SKY, false);
    assert.equal(await run(1), 0);
    seen(true);
    assert.ok((await run(1)) > 50);
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(await run(1), 0);
    document.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.ok((await run(1)) > 50);
    mountain.destroy();
    assert.equal(frames.size, 0);
    assert.equal(observing, 0);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(frames.size, 0);
  });

  test("asks only for the light it shows and the ride ahead", async () => {
    await show("live");
    await run(2);
    assert.deepEqual(asked.filter((name) => name.startsWith("mountain")), ["mountain-day.webp"]);
    assert.ok(!asked.some((name) => name.includes("tired")));
    assert.equal(new Set(asked).size, asked.length); // none twice
    assert.ok(asked.length < 12);
  });

  test("shows a tired rider only for a low form", async () => {
    await show("live", model({ form: -28 }));
    await run(1);
    assert.ok(asked.some((name) => name.startsWith("rider-tired")));
    assert.ok(!asked.some((name) => name.startsWith("rider-fresh")));
  });

  test("keeps the old light until the new picture is there", async () => {
    const mountain = await show("live");
    assert.ok(view.classList.contains("day"));
    mountain.setSky({ ...SKY, light: "night" });
    assert.ok(view.classList.contains("day"));
    await settle();
    assert.ok(view.classList.contains("night") && view.classList.contains("white"));
    assert.ok(!view.classList.contains("day"));
  });

  test("goes on without a picture that fails, and asks again later", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    broken.add("rider-rest.webp");
    const mountain = await show("live");
    await run(3);
    const count = () => asked.filter((name) => name === "rider-rest.webp").length;
    assert.equal(count(), 1);
    assert.ok(tag("best").textContent.includes("62"));
    broken.clear();
    t.mock.timers.tick(1000);
    await run(12);
    assert.equal(count(), 2);
    assert.equal(mountain.at, place(model()));
  });

  test("shows the sky alone while the mountain fails, and all of it once it is there", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    broken.add("mountain-dusk.webp");
    const white = [];
    const mountain = new Mountain(view, (on) => white.push(on));
    made.push(mountain);
    mountain.setMotion("live");
    mountain.setSky({ ...SKY, light: "dusk" });
    mountain.update(model());
    seen(true);
    await settle();
    await run(2);
    // The words are readable on this sky, and nothing hangs in the air.
    assert.ok(view.classList.contains("dusk") && view.classList.contains("bare"));
    assert.equal(white.at(-1), true);
    assert.equal(drawn.length, 0);
    const count = () => asked.filter((name) => name === "mountain-dusk.webp").length;
    // 1, 2, 4 seconds and so on, and once a minute in the end.
    for (const [seconds, times] of [[1, 2], [2, 3], [4, 4], [8, 5], [16, 6], [32, 7], [60, 8], [60, 9]]) {
      t.mock.timers.tick(seconds * 1000 - 1);
      await settle();
      assert.equal(count(), times - 1);
      t.mock.timers.tick(1);
      await settle();
      assert.equal(count(), times);
    }
    broken.clear();
    t.mock.timers.tick(60_000);
    await settle();
    assert.ok(!view.classList.contains("bare"));
    assert.match(view.querySelector(".box").querySelector(".dusk").src, /mountain-dusk\.webp\?again=\d+$/);
    await run(12);
    assert.ok(drawn.length > 0);
    assert.equal(mountain.at, place(model())); // it waited, so the ride is seen
  });

  test("keeps the old light, and its words, while the next one fails", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const mountain = await show("live");
    broken.add("mountain-night.webp");
    mountain.setSky({ ...SKY, light: "night" });
    await settle();
    assert.ok(view.classList.contains("day") && !view.classList.contains("white"));
    broken.clear();
    t.mock.timers.tick(1000);
    await settle();
    assert.ok(view.classList.contains("night") && view.classList.contains("white"));
  });

  test("draws a picture that has loaded, even if the browser won't unpack it early", async () => {
    refuses = true;
    const mountain = await show("live");
    await run(12);
    assert.ok(!view.classList.contains("bare"));
    assert.equal(mountain.at, place(model()));
  });

  test("asks for nothing more once it is destroyed", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    broken.add("mountain-day.webp");
    const mountain = await show("live");
    const before = asked.length;
    mountain.destroy();
    t.mock.timers.tick(600_000);
    await settle();
    assert.equal(asked.length, before);
  });

  test("names the places, without an old one or a best that is not known", async () => {
    const names = () => ["now", "was", "best"].filter((key) => !tag(key).hidden).map((key) => tag(key).textContent);
    await show("off");
    assert.deepEqual(names(), ["51Fitness today", "446 weeks ago", "62Best"]);
    await show("off", model({ ctl: 63, best_before: 60 }));
    assert.deepEqual(names(), ["446 weeks ago", "63New best"]);
    await show("off", model({ six_weeks_ago: null, best_before: null }));
    assert.deepEqual(names(), ["51Fitness today"]);
    await show("off", EMPTY);
    assert.deepEqual(names(), []);
  });

  test("draws no bad number, for any data, light, weather and size", async () => {
    const all = [model(), EMPTY, model({ form: null, zone: null }), model({ ctl: 0, best_before: 0, six_weeks_ago: 0 }), model({ ctl: 70, best_before: 60 }), model({ ctl: 20, six_weeks_ago: 60 })];
    for (const width of [300, 860, 1600]) {
      view.clientWidth = width;
      for (const [i, data] of all.entries()) {
        const light = ["day", "dusk", "night", "grey"][i % 4];
        const mountain = await show("live", data, { light, cloud: 1 - i / 6, falls: ["", "rain", "snow"][i % 3] });
        await run(1.5);
        mountain.destroy();
        assert.doesNotMatch(tag("now").textContent + view.querySelector(".leads").innerHTML, /NaN|null|undefined/);
      }
    }
    assert.deepEqual(bad, []);
  });

  test("waits for its size, as when it is not on the page yet", async () => {
    view.clientWidth = 0;
    await show("live");
    await run(1);
    assert.equal(drawn.length, 0);
  });
});

test("the road and the rider's pictures fit each other", () => {
  assert.equal(ROAD.road.length, ROAD.heading.length);
  assert.equal(ROAD.clock.length, 4);
  assert.ok(ROAD.end > 0.8 && ROAD.end <= 1);
  assert.ok(RIDER.use.every((n) => Number.isInteger(n) && n >= 0));
  // Up all the way: a place further on is never lower in the picture by much.
  assert.ok(ROAD.road.at(-1)[1] < ROAD.road[0][1] - 0.4);
});
