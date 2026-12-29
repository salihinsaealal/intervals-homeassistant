"""Tests for the account check script, with invented data."""

import importlib.util
import json
import math
import sys
import urllib.error
import urllib.parse
import warnings
from datetime import date
from io import BytesIO
from pathlib import Path

import pytest
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_training.api import IntervalsClient
from custom_components.intervals_training.const import DOMAIN
from custom_components.intervals_training.coordinator import IntervalsCoordinator

from .test_coordinator import NOW

_SPEC = importlib.util.spec_from_file_location(
    "check_account", Path(__file__).parents[1] / "scripts" / "check_account.py"
)
check_account = importlib.util.module_from_spec(_SPEC)
sys.modules["check_account"] = check_account  # so that freezer sets its clock
_SPEC.loader.exec_module(check_account)

TODAY = date(2026, 12, 25)
DECAY = math.exp(-1 / 42)
PLANNED = {
    "id": 9001,
    "name": "Secret session",
    "category": "WORKOUT",
    "start_date_local": "2026-12-25T00:00:00",
    "icu_training_load": 77,
    "workout_doc": {
        "steps": [
            {
                "duration": 613,
                "text": "Secret cue",
                "power": {"value": 57, "units": "%ftp"},
            },
            {
                "reps": 3,
                "steps": [
                    {"duration": 61, "hr": {"start": 71, "end": 83, "units": "%lthr"}}
                ],
            },
        ]
    },
}
ACTIVITIES = [
    {
        "id": "i555",
        "name": "Secret ride",
        "type": "Ride",
        "source": "GARMIN_CONNECT",
        "start_date_local": "2026-12-20T07:00:00",
        "icu_zone_times": [
            {"id": "Z1", "secs": 431},
            {"id": "Z2", "secs": 97},
            {"id": "SS", "secs": 13},
        ],
    },
    {
        "id": "777888",
        "source": "STRAVA",
        "start_date_local": "2026-12-21T07:00:00",
        "_note": "Secret note",
        "distance": None,
    },
]


def rows(today_ctl, future=True):
    result = [
        {"id": "2026-12-24", "ctl": 43.21, "ctlLoad": 0},
        {
            "id": "2026-12-25",
            "ctl": today_ctl,
            "ctlLoad": 77 if today_ctl > 43.21 else 0,
        },
    ]
    if future:
        result.append({"id": "2026-12-26", "ctl": 44.44})
    return result


def run(
    wellness=None,
    events=(PLANNED,),
    activities=tuple(ACTIVITIES),
    until_today=None,
    races=(),
):
    return "\n".join(
        check_account.report(
            list(activities),
            rows(43.21 * DECAY) if wellness is None else wellness,
            list(events),
            TODAY,
            until_today=list(activities if until_today is None else until_today),
            races=list(races) if isinstance(races, tuple) else races,
        )
    )


def on(day, **fields):
    return {"id": 1, "type": "Ride", "start_date_local": f"{day}T06:00:00", **fields}


def test_activities_by_source_and_stubs():
    output = run()

    assert "GARMIN_CONNECT: 1 activities, 0 stubs" in output
    assert "STRAVA: 1 activities, 1 stubs" in output
    assert "Fields a stub has: _note, id, source, start_date_local" in output


@pytest.mark.parametrize(("future", "answer"), [(True, "yes"), (False, "no")])
def test_future_fitness(future, answer):
    assert f"Fitness on days after today: {answer}" in run(rows(42.0, future))


@pytest.mark.parametrize(
    ("today_ctl", "answer"), [(43.21 * DECAY, "no"), (44.0, "yes")]
)
def test_today_includes_planned_workout(today_ctl, answer):
    assert f"differs from yesterday's decayed value: {answer}" in run(rows(today_ctl))


def test_cannot_tell_without_an_undone_workout():
    done = [*ACTIVITIES, {"type": "Ride", "start_date_local": "2026-12-25T06:00:00"}]

    for output in (run(events=()), run(activities=done)):
        assert "Cannot tell whether today's fitness counts a planned workout" in output
        assert "differs from yesterday" not in output


def test_workout_steps_and_zone_ids():
    output = run()

    assert "Events with workout_doc.steps: yes (1)" in output
    assert (
        "Step keys: duration, hr, hr.end, hr.start, hr.units, power, power.units, "
        "power.value, reps, steps, text"
    ) in output
    assert "Step units: %ftp, %lthr" in output
    assert "Zone ids in icu_zone_times: SS, Z1, Z2" in output


def test_empty_account():
    output = run(wellness=[], events=(), activities=())

    assert "Activities in the last 4 weeks: none" in output
    assert "Events with workout_doc.steps: no" in output
    assert "Zone ids in icu_zone_times: none" in output


def test_activities_without_a_type_or_date():
    undated = {"id": "s1", "source": "STRAVA"}
    output = run(activities=[*ACTIVITIES, undated])

    assert "Activities without a type: 2" in output
    assert "Of those, without start_date_local: 1" in output
    assert "Activities without a type: 0" in run(activities=ACTIVITIES[:1])


UNTIL_TODAY = "newest=today returns fewer activities than newest=tomorrow"


@pytest.mark.parametrize(
    ("activities", "until_today", "today", "fewer"),
    [
        ([on("2026-12-25"), on("2026-12-20")], [on("2026-12-20")], "yes", "yes"),
        ([on("2026-12-25")], [on("2026-12-25")], "yes", "no"),
        ([on("2026-12-20")], [on("2026-12-20")], "no", "can't tell today"),
        ([], [], "no", "can't tell today"),
        # Already the next day where someone trained: that one is left out anyway.
        ([on("2026-12-26")], [], "no", "can't tell today"),
        # One without a date could be today's.
        ([{"id": "s1"}], [], "can't tell", "yes"),
        ([{"id": "s1"}], [{"id": "s1"}], "can't tell", "can't tell today"),
    ],
)
def test_newest_today_leaves_out_todays(activities, until_today, today, fewer):
    output = run(activities=activities, until_today=until_today)

    assert f"An activity today: {today}\n" in output
    assert f"{UNTIL_TODAY}: {fewer}\n" in output


def test_planned_days_ahead():
    ahead = [
        {"id": "2026-12-26", "ctl": 44.4, "atl": 50.1},
        {"id": "2026-12-27", "ctl": 44.4, "atl": None},
        {"id": "2026-12-28"},
    ]
    events = [
        {**PLANNED, "start_date_local": f"2026-12-{day}T00:00:00"} for day in (26, 28)
    ]
    output = run([*rows(44.0, future=False), *ahead], events)

    assert "Days after today: 3, with both ctl and atl: 1" in output
    assert (
        "Of those, with a planned workout or race: 2, with both ctl and atl: 1"
        in output
    )


ABOVE = "Today's ctlLoad is above the load of today's activities"


@pytest.mark.parametrize(
    ("load", "activities", "answer"),
    [
        (77, [], "yes"),
        (0, [], "no"),
        (117, [on("2026-12-25", icu_training_load=40)], "yes"),
        (40, [on("2026-12-25", icu_training_load=40)], "no"),
        # The planned workout is done.
        (77, [on("2026-12-25", icu_training_load=77, paired_event_id=9001)], None),
        # An activity whose load is not known, or that may be today's.
        (77, [on("2026-12-25", type=None)], None),
        (77, [{"id": "s1", "source": "STRAVA"}], None),
        (None, [], None),
    ],
)
def test_load_of_a_workout_still_to_do(load, activities, answer):
    wellness = [{"id": "2026-12-25", "ctl": 44.0, "ctlLoad": load}]

    output = run(wellness, activities=activities)

    expected = f"{ABOVE}: {answer}\n" if answer else f"{ABOVE}: can't tell today"
    assert expected in output


def test_no_workout_to_do_says_nothing_about_todays_load():
    assert f"{ABOVE}: can't tell today" in run(events=())


@pytest.mark.parametrize(
    ("races", "answer"),
    [
        ((), "yes (0 races)"),
        (({"category": "RACE_A"}, {"category": "RACE_C"}), "yes (2 races)"),
        (({"category": "RACE_A"}, PLANNED), "no (other events came back too)"),
        ("HTTP 422", "no (HTTP 422)"),
    ],
)
def test_races_request(races, answer):
    assert f"The races request works: {answer}" in run(races=races)


def test_step_targets_and_paired_activities():
    activities = [on("2026-12-20", paired_event_id=8), on("2026-12-21")]

    output = run(activities=activities)

    assert "Step targets: hr in %lthr, power in %ftp" in output
    assert "Activities with paired_event_id: 1" in output


async def test_asks_as_the_integration_does(hass, aioclient_mock, monkeypatch, freezer):
    """Its answers only count if the requests are the same."""
    freezer.move_to(NOW)
    base = "https://intervals.icu/api/v1/athlete/0"
    aioclient_mock.get(base, json={"id": "i000001", "timezone": "Asia/Kuala_Lumpur"})
    for path in ("wellness", "activities", "events"):
        aioclient_mock.get(f"{base}/{path}", json=[])
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    client = IntervalsClient(async_get_clientsession(hass), "invented-key")
    await IntervalsCoordinator(hass, entry, client).async_refresh()
    integration = {
        (url.path, tuple(sorted(url.query.items())))
        for _, url, _, _ in aioclient_mock.mock_calls
    }

    asked = set()

    def answer(request, timeout):
        url = urllib.parse.urlsplit(request.full_url)
        asked.add((url.path, tuple(sorted(urllib.parse.parse_qsl(url.query)))))
        return _answer(request, timeout)

    monkeypatch.setattr(check_account.getpass, "getpass", lambda prompt: "invented-key")
    monkeypatch.setattr(check_account.urllib.request, "urlopen", answer)
    with warnings.catch_warnings():
        assert check_account.main() == 0

    assert len(integration) == 5
    assert integration < asked
    (extra,) = asked - integration
    assert extra[0].endswith("/activities")
    assert ("newest", "2026-12-25") in extra[1]


def test_a_refused_races_request_does_not_stop_the_check(monkeypatch, capsys):
    def answer(request, timeout):
        if "category=" in request.full_url:
            raise urllib.error.HTTPError("https://x/i424242", 422, "no", {}, None)
        return _answer(request, timeout)

    monkeypatch.setattr(check_account.getpass, "getpass", lambda prompt: "invented-key")
    monkeypatch.setattr(check_account.urllib.request, "urlopen", answer)
    with warnings.catch_warnings():
        assert check_account.main() == 0

    output = capsys.readouterr().out
    assert "The races request works: no (HTTP 422)" in output
    assert "i424242" not in output


def _answer(request, timeout):
    assert request.get_method() == "GET"
    assert "Mozilla" in request.get_header("User-agent")
    # urllib must not forward the key to another host on a redirect
    assert request.unredirected_hdrs["Authorization"].startswith("Basic ")
    path = request.full_url.split("?")[0].removeprefix(
        "https://intervals.icu/api/v1/athlete/0"
    )
    body = {
        "": {"id": "i424242", "name": "Secret Person", "timezone": "Asia/Kuala_Lumpur"},
        "/wellness": rows(44.0),
        "/activities": [{**ACTIVITIES[0], "paired_event_id": 9001}, ACTIVITIES[1]],
        "/events": [PLANNED],
    }[path]
    if "category=" in request.full_url:
        body = [{"id": 9002, "name": "Secret race", "category": "RACE_A"}]
    return BytesIO(json.dumps(body).encode())


def test_main_prints_nothing_private(monkeypatch, capsys):
    monkeypatch.setattr(check_account.getpass, "getpass", lambda prompt: "invented-key")
    monkeypatch.setattr(check_account.urllib.request, "urlopen", _answer)

    with warnings.catch_warnings():
        assert check_account.main() == 0

    output = capsys.readouterr().out
    assert "STRAVA" in output
    for private in (
        "invented-key",
        "Secret",
        "i424242",
        "i555",
        "777888",
        "9001",
        "9002",
        "Kuala",
        "2026",
        "43.2",
        "44.",
        "613",
        "431",
    ):
        assert private not in output


@pytest.mark.parametrize(
    ("error", "message"),
    [
        (urllib.error.HTTPError("https://x/i424242", 401, "no", {}, None), "HTTP 401"),
        (urllib.error.URLError("invented-key"), "Could not reach"),
        (KeyError("invented-key"), "KeyError"),
    ],
)
def test_main_reports_errors_without_details(monkeypatch, capsys, error, message):
    def fail(request, timeout):
        raise error

    monkeypatch.setattr(check_account.getpass, "getpass", lambda prompt: "invented-key")
    monkeypatch.setattr(check_account.urllib.request, "urlopen", fail)

    with warnings.catch_warnings():
        assert check_account.main() == 1

    output = capsys.readouterr().out
    assert message in output
    assert "invented-key" not in output
    assert "i424242" not in output
