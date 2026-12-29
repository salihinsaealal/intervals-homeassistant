#!/usr/bin/env python3
"""Check how Intervals.icu shapes your data, for building the Home Assistant integration.

Run it yourself:  python3 scripts/check_account.py

It asks for your API key (Intervals.icu, Settings, Developer settings) and never prints
or saves it. It only reads. The output holds counts, field names, units and yes/no
answers: no names, ids, dates or health numbers, so it is safe to paste back.

It asks for the same fields and dates as the integration (coordinator.py), and once
more for activities up to today only, to compare.
"""

from __future__ import annotations

import getpass
import json
import math
import re
import runpy
import sys
import urllib.error
import urllib.parse
import urllib.request
import warnings
from base64 import b64encode
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

BASE_URL = "https://intervals.icu/api/v1/athlete/0"
# The API's host may block the default Python-urllib one.
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)
# Fitness is a 42 day exponential average, so this is one day without training.
DECAY = math.exp(-1 / 42)
# The integration's own lists of fields and categories.
CONST = runpy.run_path(
    str(Path(__file__).parents[1] / "custom_components/intervals_training/const.py")
)
CANNOT_TELL = "can't tell today"


def label(value: object) -> str:
    """Return a field name, unit or code, hiding anything that looks like free text."""
    text = str(value)
    return text if re.fullmatch(r"[A-Za-z0-9_%/.]{1,40}", text) else "(other)"


def labels(values) -> str:
    return ", ".join(sorted({label(value) for value in values})) or "none"


def day_of(item: dict) -> str:
    return str(item.get("start_date_local") or "")[:10]


def yes_no(value: object) -> str:
    return "yes" if value else "no"


def is_planned(event: dict) -> bool:
    return str(event.get("category")).startswith(("WORKOUT", "RACE_"))


def has_fitness(row: dict) -> bool:
    return row.get("ctl") is not None and row.get("atl") is not None


def activity_report(activities: list[dict]) -> list[str]:
    """Count activities by source. A stub is an activity with no type."""
    if not activities:
        return ["Activities in the last 4 weeks: none"]
    lines = ["Activities in the last 4 weeks, by source:"]
    stubs = [item for item in activities if not item.get("type")]
    sources = [label(item.get("source")) for item in activities]
    stub_sources = [label(item.get("source")) for item in stubs]
    for source in sorted(set(sources)):
        lines.append(
            f"  {source}: {sources.count(source)} activities, "
            f"{stub_sources.count(source)} stubs"
        )
    if stubs:
        fields = (
            key for stub in stubs for key, value in stub.items() if value is not None
        )
        lines.append(f"Fields a stub has: {labels(fields)}")
    paired = sum(item.get("paired_event_id") is not None for item in activities)
    return [
        *lines,
        f"Activities without a type: {len(stubs)}",
        f"  Of those, without start_date_local: {sum(not day_of(item) for item in stubs)}",
        f"Activities with paired_event_id: {paired}",
    ]


def today_report(
    activities: list[dict], until_today: list[dict], today: date
) -> list[str]:
    """Say whether asking up to today leaves out today's activities."""
    days = [day_of(item) for item in activities]
    # One without a date may be today's. One of a later day says nothing here.
    count = sum(day <= today.isoformat() for day in days)
    before = sum(day_of(item) <= today.isoformat() for item in until_today)
    if today.isoformat() in days:
        trained = "yes"
    else:
        trained = "no" if all(days) else "can't tell"
    if before < count:
        fewer = "yes"
    else:
        fewer = "no" if trained == "yes" else CANNOT_TELL
    return [
        f"An activity today: {trained}",
        f"newest=today returns fewer activities than newest=tomorrow: {fewer}",
    ]


def ahead_report(wellness: list[dict], events: list[dict], today: date) -> list[str]:
    """Count the days after today that have fitness and fatigue."""
    rows = [row for row in wellness if str(row.get("id")) > today.isoformat()]
    planned_days = {day_of(event) for event in events if is_planned(event)}
    planned = [row for row in rows if row.get("id") in planned_days]
    return [
        f"Days after today: {len(rows)}, with both ctl and atl: "
        f"{sum(map(has_fitness, rows))}",
        f"  Of those, with a planned workout or race: {len(planned)}, "
        f"with both ctl and atl: {sum(map(has_fitness, planned))}",
    ]


def load_report(
    wellness: list[dict], events: list[dict], activities: list[dict], today: date
) -> list[str]:
    """Say whether today's load already counts a workout that is still to do."""
    done = [item for item in activities if day_of(item) in ("", today.isoformat())]
    paired = {item.get("paired_event_id") for item in activities} - {None}
    to_do = any(
        day_of(event) == today.isoformat()
        and is_planned(event)
        and (event.get("icu_training_load") or 0) > 0
        and event.get("id") not in paired
        for event in events
    )
    load = next(
        (row.get("ctlLoad") for row in wellness if row.get("id") == today.isoformat()),
        None,
    )
    # The load of an activity without a type is not known, nor whether one without
    # a date is today's.
    unknown = any(not item.get("type") or not day_of(item) for item in done)
    if not to_do:
        answer = f"{CANNOT_TELL} (it takes a planned workout, with a load, still to do)"
    elif load is None or unknown:
        answer = f"{CANNOT_TELL} (a load is not known)"
    else:
        answer = yes_no(
            load > sum(item.get("icu_training_load") or 0 for item in done) + 0.5
        )
    return [f"Today's ctlLoad is above the load of today's activities: {answer}"]


def races_report(answer: list[dict] | str) -> list[str]:
    """Say whether the request for races works; `answer` is its error if not."""
    if isinstance(answer, str):
        result = f"no ({answer})"
    elif all(str(event.get("category")).startswith("RACE_") for event in answer):
        result = f"yes ({len(answer)} races)"
    else:
        result = "no (other events came back too)"
    return [f"The races request works: {result}"]


def fitness_report(
    wellness: list[dict], events: list[dict], activities: list[dict], today: date
) -> list[str]:
    """Say whether future fitness exists, and whether today's counts planned training."""
    rows = {row.get("id"): row for row in wellness}
    future = any(
        day > today.isoformat() and row.get("ctl") is not None
        for day, row in rows.items()
    )
    lines = [f"Fitness on days after today: {'yes' if future else 'no'}"]

    planned = any(
        day_of(event) == today.isoformat()
        and is_planned(event)
        and (event.get("icu_training_load") or 0) > 0
        for event in events
    )
    done = any(day_of(item) == today.isoformat() for item in activities)
    now = rows.get(today.isoformat(), {})
    before = rows.get((today - timedelta(days=1)).isoformat(), {})

    if not planned or done or now.get("ctl") is None or before.get("ctl") is None:
        lines.append(
            "Cannot tell whether today's fitness counts a planned workout. Run this "
            "again on a day with a planned workout (with a load) you have not done yet."
        )
    else:
        differs = abs(now["ctl"] - before["ctl"] * DECAY) > 0.05
        lines += [
            "A planned workout today is not done yet:",
            f"  Today's fitness differs from yesterday's decayed value: {'yes' if differs else 'no'}",
            f"  Today's ctlLoad is above zero: {'yes' if (now.get('ctlLoad') or 0) > 0 else 'no'}",
        ]
    return lines


def steps_report(events: list[dict]) -> list[str]:
    """List the key names and units used in planned workout steps."""
    keys: set[str] = set()
    units: set[str] = set()
    targets: set[str] = set()

    def walk(step: dict, prefix: str = "") -> None:
        for key, value in step.items():
            name = prefix + label(key)
            keys.add(name)
            if key == "units":
                units.add(str(value))
            if key == "steps" and isinstance(value, list):  # a repeat block
                for child in value:
                    walk(child)
            elif isinstance(value, dict):
                if "units" in value:
                    targets.add(f"{label(key)} in {label(value['units'])}")
                walk(value, f"{name}.")

    with_steps = 0
    for event in events:
        steps = (event.get("workout_doc") or {}).get("steps")
        if steps:
            with_steps += 1
            for step in steps:
                walk(step)
    if not with_steps:
        return ["Events with workout_doc.steps: no"]
    return [
        f"Events with workout_doc.steps: yes ({with_steps})",
        f"Step keys: {labels(keys)}",
        f"Step units: {labels(units)}",
        f"Step targets: {', '.join(sorted(targets)) or 'none'}",
    ]


def zones_report(activities: list[dict]) -> list[str]:
    ids = (
        zone.get("id")
        for item in activities
        for zone in item.get("icu_zone_times") or []
    )
    return [f"Zone ids in icu_zone_times: {labels(ids)}"]


def report(
    activities: list[dict],
    wellness: list[dict],
    events: list[dict],
    today: date,
    *,
    until_today: list[dict],
    races: list[dict] | str,
) -> list[str]:
    return [
        *activity_report(activities),
        *today_report(activities, until_today, today),
        *fitness_report(wellness, events, activities, today),
        *ahead_report(wellness, events, today),
        *load_report(wellness, events, activities, today),
        *races_report(races),
        *steps_report(events),
        *zones_report(activities),
    ]


def fetch(api_key: str, path: str, **params: object):
    url = BASE_URL + path
    if params:
        url += "?" + urllib.parse.urlencode(params, safe=",")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    token = b64encode(f"API_KEY:{api_key}".encode()).decode()
    # Unredirected, so the key is never passed on to wherever a redirect points.
    request.add_unredirected_header("Authorization", f"Basic {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def fetch_races(api_key: str, today: date) -> list[dict] | str:
    """The races of the next year, or what went wrong, without details."""
    try:
        races = fetch(
            api_key,
            "/events",
            oldest=today,
            newest=today + timedelta(days=365),
            category=CONST["RACE_CATEGORIES"],
        )
    except urllib.error.HTTPError as err:
        return f"HTTP {err.code}"
    except Exception as err:  # Only the type: the message could hold your data.
        return type(err).__name__
    return races if isinstance(races, list) else "not a list"


def athlete_today(athlete: dict) -> date:
    try:
        return datetime.now(ZoneInfo(athlete["timezone"])).date()
    except (KeyError, TypeError, ValueError, OSError):
        return date.today()


def main() -> int:
    # Stop rather than show the key if the terminal cannot hide it.
    warnings.simplefilter("error", getpass.GetPassWarning)
    try:
        key = getpass.getpass("Intervals.icu API key (hidden): ").strip()
        today = athlete_today(fetch(key, ""))
        ahead = today + timedelta(days=14)
        activities = {
            "oldest": today - timedelta(days=28),
            "fields": CONST["ACTIVITY_FIELDS"],
        }
        lines = report(
            fetch(key, "/activities", newest=today + timedelta(days=1), **activities),
            fetch(
                key,
                "/wellness",
                oldest=today - timedelta(days=365),
                newest=ahead,
                fields=CONST["WELLNESS_FIELDS"],
            ),
            fetch(
                key,
                "/events",
                oldest=today - timedelta(days=today.weekday()),
                newest=ahead,
            ),
            today,
            until_today=fetch(key, "/activities", newest=today, **activities),
            races=fetch_races(key, today),
        )
    except urllib.error.HTTPError as err:
        hint = " (check the API key)" if err.code in (401, 403) else ""
        print(f"Intervals.icu answered HTTP {err.code}{hint}.")
        return 1
    except urllib.error.URLError:
        print("Could not reach Intervals.icu.")
        return 1
    except Exception as err:  # Only the type: the message could hold your data.
        print(f"The check failed: {type(err).__name__}.")
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
