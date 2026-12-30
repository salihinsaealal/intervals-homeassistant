// What the mountain shows: heights on the road, the light and the weather. No DOM.

import { climb } from "./intervals-core.js";

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** 0 at form -40, 1 at 35: how fast the rider goes, and how fresh the day looks. */
export const freshness = (form) => (form === null ? 0.5 : clamp((form + 40) / 75, 0, 1));

/** What the mountain draws: climb()'s values, with the form and today's riding. */
export function sceneModel(payload) {
  const { form, ctl } = payload?.fitness ?? {};
  const model = climb(payload);
  return {
    ...model,
    fitness: Number.isFinite(ctl) ? Math.round(ctl) : null,
    form: Number.isFinite(form) ? form : null,
    riding: payload?.trained_today === true,
  };
}

// ---------- light ----------

const SUN = "sun.sun";

/** "day", "dusk" or "night" by Home Assistant's sun; always day without one. */
export function lightOf(sun) {
  if (!sun || !["above_horizon", "below_horizon"].includes(sun.state)) return "day";
  const height = sun.attributes?.elevation;
  if (!Number.isFinite(height)) return sun.state === "above_horizon" ? "day" : "night";
  return height > 5 ? "day" : height > -7 ? "dusk" : "night";
}

// ---------- weather ----------

// Home Assistant's weather conditions: how much cloud from 0 to 1, and what falls.
const CONDITIONS = {
  "clear-night": [0.1],
  sunny: [0.1],
  windy: [0.3],
  partlycloudy: [0.5],
  "windy-variant": [0.7],
  cloudy: [1],
  fog: [1],
  hail: [1, "snow"],
  lightning: [1],
  "lightning-rainy": [1, "rain"],
  pouring: [1, "rain"],
  rainy: [1, "rain"],
  snowy: [1, "snow"],
  "snowy-rainy": [1, "snow"],
};

/** Whether the config asks for the real weather rather than the form's. */
export const isReal = (config) => config?.weather === "real";

/** The weather entity to follow: the chosen one, or the first there is. */
export function weatherEntity(config, states) {
  if (!isReal(config)) return null;
  if (config.weather_entity) return config.weather_entity;
  return Object.keys(states ?? {}).find((id) => id.startsWith("weather.")) ?? null;
}

/** The entities the mountain depends on, so that the card follows them. */
export const watched = (config, states) =>
  [SUN, weatherEntity(config, states)].filter(Boolean);

/**
 * The sky: `light` names the picture, with "grey" for a dull day, `cloud` goes
 * from 0 to 1 and `falls` is "rain", "snow" or "".
 */
export function skyOf({ form }, config, states) {
  const light = lightOf(states?.[SUN]);
  let cloud = form === null ? 0.25 : form < -30 ? 1 : form < -5 ? 0.55 : 0.25;
  let falls = form !== null && form < -30 ? "rain" : "";
  if (isReal(config)) {
    const condition = states?.[weatherEntity(config, states)]?.state;
    [cloud, falls = ""] = Object.hasOwn(CONDITIONS, condition) ? CONDITIONS[condition] : [0.1];
  }
  return { light: light === "day" && cloud === 1 ? "grey" : light, cloud, falls };
}
