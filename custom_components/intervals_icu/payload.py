"""The data the dashboard cards read: JSON-safe, SI units, None when unknown.

Only the fields named here are copied, so nothing else from the API reaches a
card: no athlete id, comments, injuries or cycle data.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from . import models
from .coordinator import IntervalsCoordinator
from .entity import athlete_name

SIX_WEEKS = timedelta(weeks=6)
# The cards' name for each value of last night, and its wellness field.
NIGHT = (
    ("sleep", "sleepSecs"),
    ("hrv", "hrv"),
    ("resting_hr", "restingHR"),
    ("weight", "weight"),
)


def build_payload(coordinator: IntervalsCoordinator) -> dict[str, Any]:
    """Everything the cards show for one athlete.

    Old values are kept however old they are: `updated` and `stale` let the
    cards say so.
    """
    today = coordinator.today
    updated = coordinator.updated
    return {
        "entry_id": coordinator.config_entry.entry_id,
        "name": athlete_name(coordinator),
        "today": today.isoformat(),
        "time_zone": coordinator.time_zone,
        "updated": updated.isoformat() if updated else None,
        "stale": coordinator.stale,
        "fitness": _fitness(coordinator.days, today),
        "history": [
            [day.isoformat(), row["ctl"], row.get("atl")]
            for day, row in sorted(coordinator.days.items())
            if row.get("ctl") is not None
        ],
        "trained_today": any(
            models.day_of(activity) == today for activity in coordinator.activities
        ),
        "race": _race(coordinator),
        "night": _night(coordinator.days, today),
        "eftp": _eftp(coordinator.days, today),
        "week": _week(coordinator),
        "next_workout": _next_workout(coordinator),
        "last": _last(coordinator.activities),
    }


def _fitness(days: models.Days, today: date) -> dict[str, Any]:
    row = days.get(today, {})
    ctl, atl = row.get("ctl"), row.get("atl")
    form = models.form(ctl, atl)
    return {
        "ctl": ctl,
        "atl": atl,
        "form": form,
        "zone": models.form_zone(form),
        "best_before": models.best_before(days, today),
        "six_weeks_ago": days.get(today - SIX_WEEKS, {}).get("ctl"),
    }


def _race(coordinator: IntervalsCoordinator) -> dict[str, Any] | None:
    race = models.next_event(coordinator.races, coordinator.now, models.RACES)
    if not race:
        return None
    day = models.day_of(race)
    return {
        "name": race.get("name"),
        "date": day.isoformat(),
        "days": (day - coordinator.today).days,
    }


def _night(days: models.Days, today: date) -> list[dict[str, Any]]:
    night = []
    for key, field in NIGHT:
        if not (found := models.latest(days, field, today)):
            continue
        value, day = found
        low, high = models.normal_range(days, field, today) or (None, None)
        night.append(
            {
                "key": key,
                "value": value,
                "date": day.isoformat(),
                "low": low,
                "high": high,
            }
        )
    return night


def _eftp(days: models.Days, today: date) -> dict[str, Any] | None:
    """The eFTP for Ride, else for the first sport that has one."""
    found = models.eftp(days, today)
    if not found:
        return None
    sport = "Ride" if "Ride" in found else next(iter(found))
    return {"sport": sport, "watts": found[sport]}


def _week(coordinator: IntervalsCoordinator) -> dict[str, Any]:
    week = models.week(
        coordinator.activities,
        coordinator.events,
        coordinator.days,
        coordinator.today,
    )
    return {
        "start": week.start.isoformat(),
        "done": week.done,
        "planned": week.planned,
        "load_done": week.load_done,
        "load_planned": week.load_planned,
        "hidden": week.hidden,
    }


def _next_workout(coordinator: IntervalsCoordinator) -> dict[str, Any] | None:
    event = models.next_workout(
        coordinator.events, coordinator.activities, coordinator.now
    )
    if not event:
        return None
    steps = models.workout_steps(event.get("workout_doc"))
    return {
        "name": event.get("name"),
        "date": models.day_of(event).isoformat(),
        "sport": event.get("type"),
        "seconds": event.get("moving_time"),
        "load": event.get("icu_training_load"),
        "steps": [list(step) for step in steps] if steps else None,
        "text": event.get("description"),  # as written: the cards escape it
    }


def _last(activities: list[dict]) -> dict[str, Any] | None:
    """The newest activity that can be shared, or None if there is no activity.

    If none can be shared, every value is None and `newer_hidden` is True, so a
    card can say why. `start` is the activity's local time without an offset:
    cards show it as it is, without converting.
    """
    if not activities:
        return None
    activity, newer_hidden = models.last_activity(activities)
    activity = activity or {}
    return {
        "name": activity.get("name"),
        "sport": activity.get("type"),
        "start": activity.get("start_date_local"),
        "metres": activity.get("distance"),
        "seconds": activity.get("moving_time"),
        "load": activity.get("icu_training_load"),
        "zones": models.zone_seconds(activity),
        "newer_hidden": newer_hidden,
    }
