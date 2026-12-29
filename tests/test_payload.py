"""Tests for the data the dashboard cards read."""

import json
from datetime import timedelta

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_training.api import IntervalsError
from custom_components.intervals_training.const import DOMAIN
from custom_components.intervals_training.coordinator import PARTS, IntervalsCoordinator
from custom_components.intervals_training.payload import build_payload

from .data import ACTIVITIES, EVENTS, STUB, wellness
from .test_coordinator import NOW, TODAY, FakeClient, ago, ahead


@pytest.fixture(autouse=True)
async def clock(hass, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOW)
    return freezer


@pytest.fixture
def client():
    return FakeClient()


@pytest.fixture
def coordinator(hass, client):
    entry = MockConfigEntry(domain=DOMAIN, entry_id="entry-1")
    entry.add_to_hass(hass)
    return IntervalsCoordinator(hass, entry, client)


async def payload(coordinator) -> dict:
    """Refresh, then build the payload and check that it is JSON."""
    await coordinator.async_refresh()
    built = build_payload(coordinator)
    assert json.loads(json.dumps(built, allow_nan=False)) == built
    return built


def near(mean: float, spread: float) -> dict:
    return {
        "low": pytest.approx(mean - spread),
        "high": pytest.approx(mean + spread),
    }


async def test_full_sample(coordinator, client):
    planned = {"id": ahead(1).isoformat(), "ctl": 51.5, "atl": 60.0}
    client.data["wellness"] = [planned, *wellness(TODAY)]
    client.data["events"] = [
        {**event, "description": "3x10m <90%>"} if event["id"] == 2 else event
        for event in EVENTS
    ]

    history = [
        [
            ago(back).isoformat(),
            round(50.6 - 0.2 * back, 1),
            round(62.4 - 0.2 * back, 1),
        ]
        for back in range(59, -1, -1)
    ]
    history.append([ahead(1).isoformat(), 51.5, 60.0])
    main_set = [[600, 90], [300, 55]]

    assert await payload(coordinator) == {
        "entry_id": "entry-1",
        "name": "Sam Sample",
        "today": "2026-12-25",
        "time_zone": "Asia/Kuala_Lumpur",
        "updated": "2026-12-25T04:00:00+00:00",
        "stale": False,
        "fitness": {
            "ctl": 50.6,
            "atl": 62.4,
            "form": -12,
            "zone": "optimal",
            "best_before": 50.4,
            "six_weeks_ago": 42.2,
        },
        "history": history,
        "trained_today": False,
        "race": {"name": "New Year road race", "date": "2027-01-03", "days": 9},
        "night": [
            {
                "key": "sleep",
                "value": 25920,
                "date": "2026-12-25",
                **near(26820, 734.846922834954),
            },
            {"key": "hrv", "value": 62, "date": "2026-12-25", **near(64, 2**0.5)},
            {
                "key": "resting_hr",
                "value": 50,
                "date": "2026-12-25",
                **near(51, (2 / 3) ** 0.5),
            },
            {"key": "weight", "value": 70.5, "date": "2026-12-25", **near(70.5, 0)},
        ],
        "eftp": {"sport": "Ride", "watts": 248.0},
        "week": {
            "start": "2026-12-21",
            "done": [0, 40, 0, 55, 0, 0, 0],
            "planned": [0, 40, 0, 0, 0, 75, 0],
            "load_done": 95,
            "load_planned": 115,
            "hidden": False,
        },
        "next_workout": {
            "name": "Sweet spot",
            "date": "2026-12-26",
            "sport": "Ride",
            "seconds": 3600,
            "load": 75,
            "steps": [[600, 55], *main_set * 3, [300, 50]],
            "text": "3x10m <90%>",
        },
        "last": {
            "name": "Evening spin",
            "sport": "Ride",
            "start": "2026-12-24T18:10:00",
            "metres": 30500.0,
            "seconds": 3900,
            "load": 55,
            "zones": [900, 2400, 600],
            "newer_hidden": False,
        },
    }


async def test_nothing_to_show(coordinator, client):
    client.data.update(athlete={}, wellness=[], activities=[], events=[], races=[])

    built = await payload(coordinator)

    assert built["name"] == "Intervals.icu"
    assert built["time_zone"] == "UTC"  # Home Assistant's
    assert built["fitness"] == dict.fromkeys(
        ("ctl", "atl", "form", "zone", "best_before", "six_weeks_ago")
    )
    assert built["history"] == []
    assert built["night"] == []
    assert built["week"]["planned"] is None
    assert built["week"]["load_planned"] is None
    for key in ("race", "eftp", "next_workout", "last"):
        assert built[key] is None


async def test_new_account(coordinator, client):
    client.data["wellness"] = wellness(TODAY, n=3)

    built = await payload(coordinator)

    assert built["fitness"]["six_weeks_ago"] is None
    assert len(built["history"]) == 3
    assert built["night"][0]["low"] is None
    assert built["night"][0]["high"] is None


async def test_first_day(coordinator, client):
    client.data["wellness"] = wellness(TODAY, n=1)

    built = await payload(coordinator)

    assert built["fitness"]["best_before"] is None


async def test_night_leaves_out_values_that_are_not_recent(coordinator, client):
    client.data["wellness"] = [
        {"id": ago(8).isoformat(), "weight": 70.0},
        {"id": ago(7).isoformat(), "hrv": 60},
    ]

    built = await payload(coordinator)

    assert built["night"] == [
        {
            "key": "hrv",
            "value": 60,
            "date": ago(7).isoformat(),
            "low": None,
            "high": None,
        }
    ]


async def test_history_leaves_out_days_without_fitness(coordinator, client):
    client.data["wellness"] = [
        {"id": TODAY.isoformat(), "ctl": 50.0},
        {"id": ago(1).isoformat(), "atl": 40.0},
        {"id": ago(2).isoformat(), "ctl": None, "atl": 40.0},
    ]

    built = await payload(coordinator)

    assert built["history"] == [[TODAY.isoformat(), 50.0, None]]


async def test_trained_today_counts_activities_that_cannot_be_shared(
    coordinator, client
):
    client.data["activities"] = [STUB, *ACTIVITIES]

    built = await payload(coordinator)

    assert built["trained_today"] is True
    assert built["last"]["name"] == "Evening spin"
    assert built["last"]["newer_hidden"] is True
    assert built["week"]["hidden"] is True


async def test_eftp_of_another_sport_when_there_is_no_ride(coordinator, client):
    client.data["wellness"] = wellness(
        TODAY, n=1, sportInfo=[{"type": "Run", "eftp": 300.0}]
    )

    assert (await payload(coordinator))["eftp"] == {"sport": "Run", "watts": 300.0}


async def test_ride_eftp_comes_first(coordinator, client):
    client.data["wellness"] = wellness(
        TODAY,
        n=1,
        sportInfo=[{"type": "Run", "eftp": 300.0}, {"type": "Ride", "eftp": 250.0}],
    )

    assert (await payload(coordinator))["eftp"] == {"sport": "Ride", "watts": 250.0}


async def test_no_private_fields(coordinator, client):
    private = {
        "comments": "PRIVATE",
        "injury": "PRIVATE",
        "menstrualPhase": "PRIVATE",
        "menstrualPhasePredicted": "PRIVATE",
    }
    client.data["athlete"] = {**client.data["athlete"], **private}
    client.data["wellness"] = [row | private for row in wellness(TODAY)]
    for part in ("activities", "events", "races"):
        client.data[part] = [item | private for item in client.data[part]]

    text = json.dumps(await payload(coordinator))

    assert "PRIVATE" not in text
    assert "i000001" not in text


async def test_old_values_are_kept_and_marked_stale(coordinator, client, clock):
    fresh = await payload(coordinator)
    client.errors = {part: IntervalsError("down") for part in PARTS}
    clock.tick(timedelta(hours=3))

    built = await payload(coordinator)

    assert built == fresh | {"stale": True}


async def test_only_activities_that_cannot_be_shared(coordinator, client):
    client.data["activities"] = [STUB]

    built = await payload(coordinator)

    assert built["last"] == {
        "name": None,
        "sport": None,
        "start": None,
        "metres": None,
        "seconds": None,
        "load": None,
        "zones": None,
        "newer_hidden": True,
    }
    assert built["trained_today"] is True
    assert built["week"]["hidden"] is True


async def test_an_activity_without_a_date_does_not_break_the_cards(coordinator, client):
    fresh = await payload(coordinator)
    client.data["activities"] = [{"id": "s9", "source": "STRAVA"}, *ACTIVITIES]
    client.data["events"] = [{"id": 9, "category": "WORKOUT"}, *EVENTS]

    assert await payload(coordinator) == fresh


async def test_a_failing_race_request_is_not_an_outage(coordinator, client):
    client.errors["races"] = IntervalsError("races: HTTP 422")

    built = await payload(coordinator)

    assert built["stale"] is False
    assert built["race"] is None


async def test_next_workout_is_one_still_to_do(coordinator, client):
    today = {
        **EVENTS[1],
        "id": 7,
        "name": "Morning",
        "start_date_local": f"{TODAY}T00:00:00",
    }
    client.data["events"] = [today, *EVENTS]
    assert (await payload(coordinator))["next_workout"]["name"] == "Morning"

    done = {
        **ACTIVITIES[0],
        "start_date_local": f"{TODAY}T07:00:00",
        "paired_event_id": 7,
    }
    client.data["activities"] = [done, *ACTIVITIES]
    built = await payload(coordinator)

    assert built["next_workout"]["name"] == "Sweet spot"
    # So the Climb card says neither "Rest day" nor "Workout planned today".
    assert built["trained_today"] is True
    assert built["week"]["load_planned"] == 190  # the done one is still in the plan
