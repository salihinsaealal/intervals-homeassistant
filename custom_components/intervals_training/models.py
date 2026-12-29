"""Pure calculations on Intervals.icu data.

Nothing here reads the clock or imports Home Assistant: "today" is passed in.
API values may be missing or null.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from statistics import fmean, pstdev

Days = dict[date, dict]  # wellness rows by date

NORMAL_DAYS = 30
NORMAL_MIN_VALUES = 10
LATEST_MAX_AGE = 7
BEST_DAYS = 365
# Event categories.
WORKOUTS = {"WORKOUT"}
RACES = {"RACE_A", "RACE_B", "RACE_C"}


def form(ctl: float | None, atl: float | None) -> int | None:
    """Fitness minus fatigue, rounded after subtracting."""
    if ctl is None or atl is None:
        return None
    return round(ctl - atl)


def form_zone(value: int | None) -> str | None:
    """Name the zone a form value falls in."""
    if value is None:
        return None
    if value < -30:
        return "high_risk"
    if value < -10:
        return "optimal"
    if value <= 5:
        return "grey"
    if value <= 20:
        return "fresh"
    return "transition"


def _previous(days: Days, field: str, today: date, count: int) -> list[float]:
    """Values of `field` in the `count` days before today."""
    rows = (days.get(today - timedelta(days=back)) for back in range(1, count + 1))
    return [row[field] for row in rows if row and row.get(field) is not None]


def normal_range(days: Days, field: str, today: date) -> tuple[float, float] | None:
    """Mean plus or minus one standard deviation of the previous 30 days."""
    values = _previous(days, field, today, NORMAL_DAYS)
    if len(values) < NORMAL_MIN_VALUES:
        return None
    mean, spread = fmean(values), pstdev(values)
    return mean - spread, mean + spread


def latest(days: Days, field: str, today: date) -> tuple[float, date] | None:
    """The newest value from today or the last 7 days, with its date."""
    for back in range(LATEST_MAX_AGE + 1):
        day = today - timedelta(days=back)
        value = days.get(day, {}).get(field)
        if value is not None:
            return value, day
    return None


def best_before(days: Days, today: date) -> float | None:
    """Highest fitness in the 365 days before today."""
    return max(_previous(days, "ctl", today, BEST_DAYS), default=None)


def is_stub(activity: dict) -> bool:
    """Whether the source does not allow this activity to be shared."""
    return not activity.get("type")


def last_activity(activities: list[dict]) -> tuple[dict | None, bool]:
    """The newest activity that can be shared, and whether a newer stub exists."""
    newer_stub = False
    for activity in sorted(
        activities, key=lambda a: a["start_date_local"], reverse=True
    ):
        if not is_stub(activity):
            return activity, newer_stub
        newer_stub = True
    return None, newer_stub


def day_of(item: dict) -> date:
    """The athlete's local date of an activity or event."""
    return date.fromisoformat(item["start_date_local"][:10])


@dataclass
class Week:
    """Done and planned training from Monday to Sunday."""

    start: date
    done: list[float]
    planned: list[float] | None
    load_done: float
    load_planned: float | None
    seconds: int | None
    count: int | None
    distance: float | None
    hidden: bool  # some activities can't be shared, so totals are unknown


def week(activities: list[dict], events: list[dict], days: Days, today: date) -> Week:
    """Sum up the week that contains `today`."""
    start = today - timedelta(days=today.weekday())
    dates = [start + timedelta(days=i) for i in range(7)]

    done = [0] * 7
    shared = []
    stub_days = set()
    for activity in activities:
        day = day_of(activity)
        if day not in dates:
            continue
        if is_stub(activity):
            stub_days.add(day)
        else:
            shared.append(activity)
            done[dates.index(day)] += activity.get("icu_training_load") or 0
    for day in stub_days:
        # The day's wellness load includes the activities we cannot see.
        load = days.get(day, {}).get("ctlLoad")
        if load is not None:
            done[dates.index(day)] = load

    planned = [0] * 7
    has_plan = False
    targets = []
    for event in events:
        day = day_of(event)
        if day not in dates:
            continue
        category = event.get("category") or ""
        if category == "WORKOUT" or category.startswith("RACE_"):
            has_plan = True
            planned[dates.index(day)] += event.get("icu_training_load") or 0
        elif category == "TARGET" and event.get("load_target") is not None:
            targets.append(event["load_target"])

    if has_plan:
        load_planned = sum(planned)
    else:
        planned = None
        load_planned = sum(targets) if targets else None

    hidden = bool(stub_days)

    def total(field: str) -> float | None:
        return None if hidden else sum(a.get(field) or 0 for a in shared)

    return Week(
        start=start,
        done=done,
        planned=planned,
        load_done=sum(done),
        load_planned=load_planned,
        seconds=total("moving_time"),
        count=None if hidden else len(shared),
        distance=total("distance"),
        hidden=hidden,
    )


def next_event(events: list[dict], now: datetime, categories: set[str]) -> dict | None:
    """The first event of these categories from today on.

    Planned events usually start at midnight, so all of today's still count.
    """
    upcoming = (
        event
        for event in events
        if event.get("category") in categories and day_of(event) >= now.date()
    )
    return min(upcoming, key=lambda e: e["start_date_local"], default=None)


def next_workout(
    events: list[dict], activities: list[dict], now: datetime
) -> dict | None:
    """The first planned workout from today on that is not done yet.

    It is done once Intervals.icu has paired an activity with it.
    """
    done = {activity.get("paired_event_id") for activity in activities} - {None}
    to_do = [event for event in events if event.get("id") not in done]
    return next_event(to_do, now, WORKOUTS)


def _step_percent(step: dict) -> float | None:
    """A step's target as a percentage, or None if it cannot be read."""
    target = step.get("power") or step.get("hr") or step.get("pace")
    if not target or not str(target.get("units") or "").startswith("%"):
        return None
    if target.get("value") is not None:
        return target["value"]
    low, high = target.get("start"), target.get("end")
    if low is None or high is None:
        return None
    return (low + high) / 2


def _flatten(steps: list[dict]) -> list[tuple[int, float]] | None:
    flat = []
    for step in steps:
        if step.get("steps"):
            inner = _flatten(step["steps"])
            if inner is None:
                return None
            flat += inner * (step.get("reps") or 1)
            continue
        duration, percent = step.get("duration"), _step_percent(step)
        if not duration or percent is None:
            return None
        flat.append((duration, percent))
    return flat


def workout_steps(doc: dict | None) -> list[tuple[int, float]] | None:
    """A workout as (seconds, percent) steps with repeats written out.

    None if any step cannot be read, so that no wrong shape is drawn.
    """
    return _flatten((doc or {}).get("steps") or []) or None


def zone_seconds(activity: dict) -> list[int] | None:
    """Seconds in each zone from Z1 up: by power, else by heart rate."""
    power = sorted(
        (int(zone["id"][1:]), zone.get("secs") or 0)
        for zone in activity.get("icu_zone_times") or []
        if zone["id"].startswith("Z")  # "SS" (sweet spot) overlaps the others
    )
    for seconds in (
        [secs for _, secs in power],
        [secs or 0 for secs in activity.get("icu_hr_zone_times") or []],
    ):
        if any(seconds):
            return seconds
    return None


def eftp(days: Days, today: date) -> dict[str, float]:
    """The newest eFTP up to today for each sport type."""
    found: dict[str, float] = {}
    for day in sorted((d for d in days if d <= today), reverse=True):
        for sport in days[day].get("sportInfo") or []:
            if sport.get("eftp") is not None:
                found.setdefault(sport["type"], sport["eftp"])
    return found
