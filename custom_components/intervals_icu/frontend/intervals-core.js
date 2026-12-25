// Card maths and words: the payload in, numbers, text and states out. No DOM.

// Form zones, tired to fresh. The integration picks the zone; cards only name it.
// A card may set the colour variables; the fallbacks are the dark theme's.
export const ZONES = [
  { key: "high_risk", name: "High risk", colour: "var(--peak, #e0455a)", meaning: "Very tired. Take it easy for a few days." },
  { key: "optimal", name: "Optimal", colour: "var(--ahead, #22a99a)", meaning: "Training hard enough to get fitter." },
  { key: "grey", name: "Grey zone", colour: "var(--ink2, #a3a8b0)", meaning: "Holding steady, neither tired nor fresh." },
  { key: "fresh", name: "Fresh", colour: "var(--low, #3f86f0)", meaning: "Rested and ready for a hard effort or race." },
  { key: "transition", name: "Transition", colour: "var(--high, #c48a12)", meaning: "Very rested. Fitness will start to drop." },
];

const DAY = 86400000;
const STALE_AFTER = 45 * 60000;
const RACE_WINDOW = 14; // days
const METRES_PER_MILE = 1609.344;
const POUNDS_PER_KG = 2.2046226218;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

const known = Number.isFinite;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function esc(s) {
  if (s == null || Number.isNaN(s)) return "";
  return String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/** Height on the road: 0 at 40% of the best fitness or below, 1 at the best. */
export function heightOf(ctl, best) {
  if (!known(ctl)) return null;
  if (!(best > 0)) return 1;
  const height = clamp((ctl / best - 0.4) / 0.6, 0, 1);
  return Math.round(height * 1e9) / 1e9; // no 0.4999999999999999
}

/** Pedal turns a minute: 30 at form -40 or below, 90 at 35 or above. */
export function cadence(form) {
  return known(form) ? 30 + ((clamp(form, -40, 35) + 40) / 75) * 60 : null;
}

function raceText(days) {
  if (!known(days) || days < 0 || days > RACE_WINDOW) return "";
  if (days === 0) return "Race today";
  return `Race in ${days} ${days === 1 ? "day" : "days"}`;
}

function fitnessLine(fit, change) {
  if (fit === null) return "No fitness value yet";
  if (change === null) return `Fitness ${fit}`;
  const moved =
    change === 0 ? "same as" : `${Math.abs(change)} ${change > 0 ? "higher" : "lower"} than`;
  return `Fitness ${fit}, ${moved} 6 weeks ago`;
}

/**
 * The Climb scene. `at` and `marker` are heights from 0 to 1, `best` the summit's
 * number; all are null without a fitness value, which leaves the rider out.
 */
export function climb(payload) {
  const { ctl, form, zone, best_before: before, six_weeks_ago: sixAgo } = payload?.fitness ?? {};
  const fit = known(ctl) ? Math.round(ctl) : null;
  const change = fit !== null && known(sixAgo) ? fit - Math.round(sixAgo) : null;
  const best = fit !== null && known(before) ? Math.round(before) : null;
  const reached = best !== null && fit >= best;
  // In the first 6 weeks fitness rises almost daily, so a "best" means nothing.
  const isNewBest = reached && change !== null && fit > 0;
  const summit = known(before) ? Math.max(before, ctl) : null;
  return {
    at: heightOf(ctl, summit),
    marker: change === null ? null : heightOf(sixAgo, summit),
    best: reached && !isNewBest ? null : best,
    isNewBest,
    change,
    zone: ZONES.find((z) => z.key === zone) ?? null,
    rain: form < -30 ? Math.round((-30 - form) * 2 + 6) : 0, // drops to draw
    raceText: raceText(payload?.race?.days),
    line: fitnessLine(fit, change),
  };
}

/**
 * A night value against its usual range, in percent along a track. The range
 * sits from 30 to 70, leaving room either side for unusual values.
 */
export function bandOf(item) {
  const { value, low, high } = item ?? {};
  if (![value, low, high].every(known)) return null;
  const middle = (low + high) / 2;
  // A range of one value still needs a scale: a tenth of it, or 1.
  const span = high - low || Math.abs(middle) / 10 || 1;
  const percent = (v) => clamp(50 + ((v - middle) / span) * 40, 0, 100);
  return { low: percent(low), high: percent(high), at: percent(value) };
}

/** A calendar date as UTC midnight, so no time zone can move it. */
function dateOf(text) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(text ?? "");
  return parts ? Date.UTC(parts[1], parts[2] - 1, parts[3]) : null;
}

/** History rows for a graph of the last `days` days, and the planned ones. */
export function slice(history, today, days) {
  const now = dateOf(today);
  if (!history || now === null) return { past: [], planned: [] };
  const from = now - days * DAY;
  const past = history.filter(([date]) => dateOf(date) >= from && dateOf(date) <= now);
  const later = history.filter(([date]) => dateOf(date) > now);
  // The dashed line starts where the solid one ends, so the two join.
  return { past, planned: later.length ? [...past.slice(-1), ...later] : [] };
}

export function duration(seconds) {
  if (!known(seconds)) return "";
  const total = Math.round(seconds / 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} min`;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

// `units` is Home Assistant's hass.config.unit_system.
export function distance(metres, units) {
  if (!known(metres)) return "";
  if (units?.length === "mi") return `${(metres / METRES_PER_MILE).toFixed(1)} mi`;
  if (Math.round(metres) < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}

export function weight(kg, units) {
  if (!known(kg)) return "";
  return units?.mass === "lb" ? `${(kg * POUNDS_PER_KG).toFixed(1)} lb` : `${kg.toFixed(1)} kg`;
}

/** Whether Home Assistant's locale asks for a 12-hour clock. */
function uses12Hours({ language, time_format: format }) {
  if (format === "12" || format === "24") return format === "12";
  // "system" is the browser's own format, "language" that of the chosen language.
  const from = format === "system" ? undefined : language;
  return new Intl.DateTimeFormat(from, { hour: "numeric" }).resolvedOptions().hour12;
}

/**
 * The time of day, with the 12 or 24 hours `locale` (Home Assistant's
 * hass.locale) asks for, in English like all card text. A time with an offset is
 * shown in `tz`. One without is the wall clock where the activity happened, and
 * is shown as written.
 */
export function clock(iso, locale, tz) {
  const parts = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(.*)$/.exec(iso ?? "");
  if (!parts) return "";
  const [, year, month, day, hour, minute, rest] = parts;
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(rest);
  const time = zoned ? new Date(iso) : new Date(Date.UTC(year, month - 1, day, hour, minute));
  const text = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: zoned ? (tz ?? undefined) : "UTC",
  }).format(time); // 14:05
  if (!uses12Hours(locale ?? {})) return text;
  const hours = Number(text.slice(0, 2));
  return `${hours % 12 || 12}${text.slice(2)} ${hours < 12 ? "am" : "pm"}`;
}

/** The time zone the user chose to see: the server's, or the browser's. */
export function timeZone(hass) {
  const server = hass?.locale?.time_zone === "server" && hass.config?.time_zone;
  return server || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function dayWord(date, today) {
  const day = dateOf(date);
  if (day === null) return "";
  const now = dateOf(today);
  if (now !== null) {
    const away = (day - now) / DAY;
    if (away === 0) return "Today";
    if (away === -1) return "Yesterday";
    if (away === 1) return "Tomorrow";
  }
  const d = new Date(day);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function status(payload, connected, now = Date.now()) {
  if (!payload) return "loading";
  const { fitness, history, last, night } = payload;
  if (!known(fitness?.ctl) && !history?.length && !last && !night?.length) return "empty";
  const old = now - Date.parse(payload.updated) > STALE_AFTER; // false if never updated
  return payload.stale || !connected || old ? "stale" : "ok";
}

/** The calendar date of a moment in `tz`, as in 2026-12-25. */
const dateIn = (tz, moment) => new Intl.DateTimeFormat("sv-SE", { timeZone: tz }).format(moment);

/**
 * `payload.today` while that is still today for the athlete, else null, so that
 * cards give dates instead of words like "today". Old data must also be from that
 * day: what was not known then is not a rest day. `fallback` is Home Assistant's
 * zone, for a browser that does not know the athlete's.
 */
export function currentDay(payload, fallback, now, stale) {
  const today = payload?.today;
  if (!today) return null;
  let zone = payload.time_zone ?? fallback;
  try {
    dateIn(zone, now);
  } catch {
    zone = fallback;
  }
  const isToday = (moment) => known(moment) && dateIn(zone, moment) === today;
  return isToday(now) && (!stale || isToday(Date.parse(payload.updated))) ? today : null;
}

/** Says how old the data is, with the day once that is not today. */
export function staleText(payload, locale, tz, now = Date.now()) {
  const time = clock(payload?.updated, locale, tz);
  if (!time) return "Can't reach Intervals.icu, showing older data";
  const day = dayWord(dateIn(tz, Date.parse(payload.updated)), dateIn(tz, now));
  const when = { Today: "", Yesterday: "yesterday, " }[day] ?? `${day}, `;
  return `Can't reach Intervals.icu, showing data from ${when}${time}`;
}

export const ALL_HIDDEN = "Everything on this card is switched off.";

/** The keys a card is asked to leave out. */
export const hidden = (config) => [config?.hide ?? []].flat();

// How far back the graphs can go, in days.
export const RANGES = [
  [42, "6 weeks"],
  [90, "90 days"],
  [365, "1 year"],
];
export const RANGE = 90;

export function rangeOf(config) {
  const days = Number(config?.range);
  return RANGES.some(([range]) => range === days) ? days : RANGE;
}

export function motion(config, reduced) {
  if (reduced) return "off";
  return ["opening", "off"].includes(config?.motion) ? config.motion : "live";
}
