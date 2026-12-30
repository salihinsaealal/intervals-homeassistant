import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  freshness,
  lightOf,
  sceneModel,
  skyOf,
  watched,
  weatherEntity,
} from "../../custom_components/intervals_training/frontend/intervals-scene.js";

const sun = (elevation, state = elevation > 0 ? "above_horizon" : "below_horizon") => ({
  state,
  attributes: { elevation },
});

test("sceneModel copes with a payload that has nothing", () => {
  for (const data of [null, undefined, {}, { fitness: { ctl: null, form: null } }]) {
    const { at, marker, fitness, form, riding, zone } = sceneModel(data);
    assert.deepEqual([at, marker, fitness, form, riding, zone], [null, null, null, null, false, null]);
  }
});

test("freshness goes from 0 to 1, and is between them when unknown", () => {
  assert.deepEqual([-90, -40, 35, 80].map(freshness), [0, 0, 1, 1]);
  assert.equal(freshness(null), 0.5);
});

describe("lightOf", () => {
  test("follows the height of the sun", () => {
    assert.deepEqual([40, 5.1, 4, 0, -6].map((height) => lightOf(sun(height))), ["day", "day", "dusk", "dusk", "dusk"]);
    assert.equal(lightOf(sun(-30)), "night");
  });

  test("needs only the state when the height is missing", () => {
    assert.equal(lightOf({ state: "above_horizon" }), "day");
    assert.equal(lightOf({ state: "below_horizon", attributes: {} }), "night");
  });

  test("is day without a sun", () => {
    for (const none of [undefined, null, { state: "unavailable" }, { state: "unknown" }]) {
      assert.equal(lightOf(none), "day");
    }
  });
});

describe("skyOf", () => {
  const day = { "sun.sun": sun(40) };
  const real = (state, more) => skyOf({ form: -35 }, { weather: "real" }, { ...day, "weather.home": { state }, ...more });

  test("shows the form unless asked for the weather", () => {
    assert.deepEqual(skyOf({ form: -35 }, {}, day), { light: "grey", cloud: 1, falls: "rain" });
    assert.deepEqual(skyOf({ form: -30 }, {}, day), { light: "day", cloud: 0.55, falls: "" });
    assert.deepEqual(skyOf({ form: 10 }, null, undefined), { light: "day", cloud: 0.25, falls: "" });
    assert.equal(skyOf({ form: null }, {}, day).falls, "");
  });

  test("shows the real weather when asked, whatever the form", () => {
    assert.deepEqual(real("sunny"), { light: "day", cloud: 0.1, falls: "" });
    assert.deepEqual(real("pouring"), { light: "grey", cloud: 1, falls: "rain" });
    assert.deepEqual(real("snowy"), { light: "grey", cloud: 1, falls: "snow" });
    assert.equal(real("partlycloudy").cloud, 0.5);
  });

  test("keeps the night dark in bad weather", () => {
    assert.deepEqual(real("rainy", { "sun.sun": sun(-30) }), { light: "night", cloud: 1, falls: "rain" });
  });

  test("is clear when the weather is not known", () => {
    for (const state of ["unavailable", "unknown", "exceptional", "constructor"]) {
      assert.deepEqual(real(state), { light: "day", cloud: 0.1, falls: "" }, state);
    }
    assert.equal(skyOf({ form: -35 }, { weather: "real", weather_entity: "weather.gone" }, day).cloud, 0.1);
    assert.equal(skyOf({ form: -35 }, { weather: "real" }, day).falls, "");
  });
});

describe("the entities it follows", () => {
  const states = { "light.a": {}, "weather.one": {}, "weather.two": {} };

  test("are the sun, and the weather only when it is shown", () => {
    assert.deepEqual(watched({}, states), ["sun.sun"]);
    assert.deepEqual(watched({ weather: "real" }, states), ["sun.sun", "weather.one"]);
    assert.deepEqual(watched({ weather: "real" }, undefined), ["sun.sun"]);
  });

  test("are the chosen weather, or the first", () => {
    assert.equal(weatherEntity({ weather: "real", weather_entity: "weather.two" }, states), "weather.two");
    assert.equal(weatherEntity({ weather_entity: "weather.two" }, states), null);
    assert.equal(weatherEntity(null, states), null);
  });
});
