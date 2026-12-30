// The Climb: where fitness stands on the mountain, in words, numbers and a picture.

import { signed } from "./intervals-charts.js";
import { ZONES, climb, esc } from "./intervals-core.js";
import { MOUNTAIN_CSS, Mountain, VIEW_HTML } from "./intervals-mountain.js";
import { sceneModel, skyOf, watched } from "./intervals-scene.js";
import { NUMBERS } from "./intervals-sections.js";

// The form bar, from tired to fresh: where each zone starts and ends.
const BAR = [-50, 30];
const LIMITS = {
  high_risk: [-50, -30],
  optimal: [-30, -10],
  grey: [-10, 5],
  fresh: [5, 20],
  transition: [20, 30],
};

// In whole numbers, as the card shows the form.
const RANGES = {
  high_risk: "below −30",
  optimal: "−30 to −11",
  grey: "−10 to +5",
  fresh: "+6 to +20",
  transition: "above +20",
};

const summitText = ({ best, isNewBest }) =>
  isNewBest ? "New best" : best === null ? "" : `Best ${best}`;

/** Why the rider has stopped; nothing for a card that has no numbers at all. */
function stopped(payload, { at, form, riding }, today) {
  if (!today || riding || (at === null && form === null)) return "";
  return payload.next_workout?.date === today ? "Workout planned today." : "Rest day.";
}

/**
 * The card's words, and one label that says all the scene shows. `today` is null
 * once the data is from another day, `notice` says how old it is.
 */
export function words(payload, { today = payload?.today, notice } = {}) {
  const model = sceneModel(payload);
  const race = today ? model.raceText : "";
  const name = model.zone?.name ?? "No form value yet";
  const say = [stopped(payload, model, today), model.zone?.meaning].filter(Boolean).join(" ");
  const parts = [notice, name, say, model.line, summitText(model), race];
  const label = parts
    .filter(Boolean)
    .map((part) => (part.endsWith(".") ? part : `${part}.`))
    .join(" ");
  return { name, say, race, label };
}

/** The form on a bar of its zones; nothing without a form value. */
export function formBar(payload) {
  const { form, zone } = sceneModel(payload);
  if (form === null || !zone) return "";
  const parts = ZONES.map(({ key, colour }) => {
    const [from, to] = LIMITS[key];
    return `<i class="${key === zone.key ? "on" : ""}" style="flex:${to - from};background:${colour}"></i>`;
  }).join("");
  const at = Math.min(99, Math.max(1, ((form - BAR[0]) / (BAR[1] - BAR[0])) * 100));
  return (
    `<div class="formbar" aria-hidden="true">${parts}<u style="left:${at.toFixed(1)}%"></u></div>` +
    `<div class="formrow"><b>Form ${signed(form)}</b><span>${esc(zone.name)}: ${RANGES[zone.key]}</span></div>`
  );
}

export const CLIMB_CSS = `
  .climb { overflow: hidden; }
  .climb .stage { position: relative; }
  .climb .scene { overflow: hidden; }
  .climb .words { position: absolute; z-index: 1; left: 18px; top: 14px; max-width: min(46%, 330px); pointer-events: none; color: #1a1e21; transition: color .6s; }
  .climb.white .words { color: #fff; }
  .climb .zone { font-size: 26px; font-weight: 700; line-height: 1.15; }
  .climb .say { margin-top: 3px; font-size: 14px; }
  .climb .race { position: absolute; z-index: 1; right: 14px; top: 14px; display: flex; align-items: center; gap: 7px; padding: 8px 12px 8px 10px; border-radius: 99px; background: #15191d; color: #fff; font-size: 13px; font-weight: 700; line-height: 1; white-space: nowrap; }
  .climb.white .race { box-shadow: 0 0 0 1px #ffffff47; }
  .climb .race::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: var(--zc, #e6edf2); }
  .climb .under { padding: 16px 18px 18px; }
  .climb .under:empty { display: none; }
  .climb .figures + .formbar { margin-top: 16px; }
  .climb .formbar { position: relative; display: flex; gap: 2px; height: 8px; margin: 5px 0 12px; }
  .climb .formbar i { opacity: .36; }
  .climb .formbar i.on { opacity: 1; }
  .climb .formbar i:first-child { border-radius: 4px 0 0 4px; }
  .climb .formbar i:nth-child(5) { border-radius: 0 4px 4px 0; }
  .climb .formbar u { position: absolute; top: -5px; width: 4px; height: 18px; margin-left: -2px; border-radius: 2px; background: var(--ink); box-shadow: 0 0 0 2px var(--card); }
  .climb .formrow { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 14px; }
  .climb .formrow span { color: var(--ink2); }
  .climb.old .stage { opacity: .7; }
  ${MOUNTAIN_CSS}
`;

/** `numbers` also gives the figures under the mountain, for the card on its own. */
export function climbBody(payload, ctx, numbers = false) {
  const { name, say, race, label } = words(payload, ctx);
  const under = (numbers ? NUMBERS.body(payload, ctx) : "") + formBar(payload);
  return (
    `<div class="stage"><div class="words"><div class="zone">${esc(name)}</div><div class="say">${esc(say)}</div></div>` +
    (race ? `<div class="race">${esc(race)}</div>` : "") +
    `<div class="scene" role="img" aria-label="${esc(label)}"></div></div>` +
    `<div class="under">${under}</div>`
  );
}

/** Puts the mountain in the body. `root` outlives the body's HTML, and so does it. */
export function climbAfter(root, payload, { hass, config, keep, motion, notice }) {
  if (!keep.climb) {
    const view = document.createElement("div");
    view.className = "view";
    view.innerHTML = VIEW_HTML;
    // The words are white with the light that shows, not with one still to come.
    const mountain = new Mountain(view, (white) => root.classList.toggle("white", white));
    keep.climb = { view, mountain, destroy: () => mountain.destroy() };
  }
  const { view, mountain } = keep.climb;
  const place = root.querySelector(".scene");
  if (view.parentNode !== place) place.append(view);

  const model = sceneModel(payload);
  const sky = skyOf(model, config, hass?.states);
  root.classList.toggle("old", Boolean(notice));
  root.style.setProperty("--zc", climb(payload).zone?.colour ?? "#e6edf2");
  mountain.setMotion(motion);
  mountain.setSky(sky);
  mountain.update(model);
}

export const climbWatches = watched;
