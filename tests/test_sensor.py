"""Tests for the Intervals.icu devices and sensors, through real entry setup."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util.unit_system import METRIC_SYSTEM, US_CUSTOMARY_SYSTEM
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.intervals_training.api import IntervalsAuthError, IntervalsError
from custom_components.intervals_training.const import DOMAIN
from custom_components.intervals_training.coordinator import PARTS

from .data import ACTIVITIES, ATHLETE, EVENTS, MORE_WELLNESS, STUB, wellness
from .test_coordinator import NOW, TODAY, FakeClient

VERSION = json.loads(
    (
        Path(__file__).parents[1] / "custom_components/intervals_training/manifest.json"
    ).read_text()
)["version"]

TITLE = "Intervals.icu (i999)"  # people can put anything in a title
WELLNESS_ON = ("sleep", "sleep_score", "hrv", "resting_hr", "weight", "steps")
WELLNESS_OFF = (
    "readiness",
    "spo2",
    "systolic",
    "diastolic",
    "body_fat",
    "vo2max",
    "respiration",
    "calories_eaten",
    "hydration",
    "soreness",
    "fatigue_rating",
    "stress",
    "mood",
    "motivation",
)
ON = {
    "fitness": (
        "fitness",
        "fatigue",
        "form",
        "form_zone",
        "ramp_rate",
        "last_update",
    ),
    "wellness": WELLNESS_ON,
    "training": (
        "week_load",
        "week_load_planned",
        "week_time",
        "week_activities",
        "next_workout",
        "next_race",
        "days_to_race",
    ),
    "last_activity": (
        "name",
        "start",
        "type",
        "duration",
        "distance",
        "load",
        "average_hr",
        "average_power",
    ),
    "sport_101": ("eftp",),
    "sport_102": (),
}
OFF = {
    "wellness": WELLNESS_OFF,
    "training": ("week_distance",),
    "last_activity": ("calories", "elevation", "rpe", "feel", "intensity"),
    "sport_101": ("ftp", "w_prime", "p_max", "threshold_hr"),
    "sport_102": ("threshold_hr", "threshold_pace"),
}
TRANSLATIONS = (
    Path(__file__).parent.parent / "custom_components/intervals_training/translations"
)


@pytest.fixture(autouse=True)
async def clock(hass, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOW)
    return freezer


@pytest.fixture
def entity_registry_enabled_by_default(monkeypatch):
    """Turn on the sensors that start off, so their values can be read."""
    monkeypatch.setattr(
        "homeassistant.helpers.entity.Entity.entity_registry_enabled_default",
        property(lambda self: True),
    )


async def setup(hass, athlete_id: str | None = "i000001") -> MockConfigEntry:
    data = {"api_key": "not-a-real-key"}
    if athlete_id is not None:
        data["athlete_id"] = athlete_id
    entry = MockConfigEntry(domain=DOMAIN, title=TITLE, data=data, unique_id=athlete_id)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def update(hass, clock, after: timedelta = timedelta(minutes=15)) -> None:
    """Let time pass so the scheduled update runs."""
    clock.tick(after)
    async_fire_time_changed(hass)
    await hass.async_block_till_done(wait_background_tasks=True)


def entity_id(hass, entry, group: str, key: str) -> str | None:
    return er.async_get(hass).async_get_entity_id(
        "sensor", DOMAIN, f"{entry.entry_id}_{group}_{key}"
    )


def state(hass, entry, group: str, key: str):
    return hass.states.get(entity_id(hass, entry, group, key))


def value(hass, entry, group: str, key: str) -> str:
    return state(hass, entry, group, key).state


def registered(hass, entry) -> dict[tuple[str, str], er.RegistryEntry]:
    """The entry's entities by (group, key)."""
    found = {}
    for item in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id):
        rest = item.unique_id.removeprefix(f"{entry.entry_id}_")
        key = item.translation_key
        found[(rest.removesuffix(f"_{key}"), key)] = item
    return found


def device_names(hass, entry) -> set[str]:
    devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    return {device.name for device in devices}


async def test_devices(hass, client):
    entry = await setup(hass)

    assert device_names(hass, entry) == {
        "Sam Sample Fitness",
        "Sam Sample Wellness",
        "Sam Sample Training",
        "Sam Sample Last activity",
        "Sam Sample Cycling",
        "Sam Sample Running",
    }
    devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    for device in devices:
        assert device.entry_type is dr.DeviceEntryType.SERVICE
        assert device.sw_version == VERSION
        assert device.configuration_url == "https://intervals.icu"
    assert {next(iter(d.identifiers))[1] for d in devices} == {
        f"{entry.entry_id}_{group}" for group in ON
    }


async def test_values(hass, client, entity_registry_enabled_by_default):
    client.data["wellness"] = wellness(TODAY, **MORE_WELLNESS)
    entry = await setup(hass)

    def all_of(group, *keys):
        return {key: value(hass, entry, group, key) for key in keys}

    assert all_of("fitness", *ON["fitness"]) == {
        "fitness": "50.6",
        "fatigue": "62.4",
        "form": "-12",
        "form_zone": "optimal",
        "ramp_rate": "1.4",
        "last_update": NOW.isoformat(),
    }
    assert all_of("wellness", *WELLNESS_ON, "systolic", "fatigue_rating") == {
        "sleep": "7.2",
        "sleep_score": "80",
        "hrv": "62",
        "resting_hr": "50",
        "weight": "70.5",
        "steps": "8000",
        "systolic": "118",
        "fatigue_rating": "3",
    }
    assert state(hass, entry, "wellness", "sleep").attributes == {
        "date": "2026-12-25",
        "device_class": "duration",
        "friendly_name": "Sam Sample Wellness Sleep",
        "state_class": "measurement",
        "unit_of_measurement": "h",
    }

    assert value(hass, entry, "training", "week_load") == "95"
    assert value(hass, entry, "training", "week_load_planned") == "115"
    assert float(value(hass, entry, "training", "week_time")) == pytest.approx(
        6600 / 3600
    )
    assert value(hass, entry, "training", "week_activities") == "2"
    assert float(value(hass, entry, "training", "week_distance")) == 38.5
    workout = state(hass, entry, "training", "next_workout")
    assert workout.state == "Sweet spot"
    assert {
        k: workout.attributes[k] for k in ("date", "duration", "load", "sport")
    } == {
        "date": "2026-12-26",
        "duration": 3600,
        "load": 75,
        "sport": "Ride",
    }
    race = state(hass, entry, "training", "next_race")
    assert race.state == "New Year road race"
    assert race.attributes["date"] == "2027-01-03"
    assert value(hass, entry, "training", "days_to_race") == "9"

    assert all_of("last_activity", *ON["last_activity"], *OFF["last_activity"]) == {
        "name": "Evening spin",
        # 18:10 where the athlete is.
        "start": datetime(2026, 12, 24, 10, 10, tzinfo=timezone.utc).isoformat(),
        "type": "Ride",
        "duration": "3900",
        "distance": "30.5",
        "load": "55",
        "average_hr": "138",
        "average_power": "172",
        "calories": "640",
        "elevation": "210.0",
        "rpe": "4",
        "feel": "2",
        "intensity": "68.0",
    }

    assert all_of("sport_101", "eftp", *OFF["sport_101"]) == {
        "eftp": "248.0",
        "ftp": "250",
        "w_prime": "20000",
        "p_max": "900",
        "threshold_hr": "168",
    }


async def test_state_classes(hass, client, entity_registry_enabled_by_default):
    client.data["wellness"] = wellness(TODAY, **MORE_WELLNESS)
    entry = await setup(hass)

    without = {
        key
        for group, key in registered(hass, entry)
        if "state_class" not in state(hass, entry, group, key).attributes
    }

    assert without == {
        "form_zone",
        "last_update",
        "week_load_planned",
        "next_workout",
        "next_race",
        "days_to_race",
        "name",
        "start",
        "type",
        "threshold_pace",
    }


async def test_blood_pressure_stays_in_mmhg(
    hass, client, entity_registry_enabled_by_default
):
    hass.config.units = US_CUSTOMARY_SYSTEM
    client.data["wellness"] = wellness(TODAY, **MORE_WELLNESS)

    entry = await setup(hass)

    for key in ("systolic", "diastolic"):
        attributes = state(hass, entry, "wellness", key).attributes
        assert attributes["unit_of_measurement"] == "mmHg"


async def test_defaults(hass, client):
    client.data["wellness"] = wellness(TODAY, **MORE_WELLNESS)

    entry = await setup(hass)

    entities = registered(hass, entry)
    enabled = {pair for pair, item in entities.items() if not item.disabled_by}
    assert enabled == {(group, key) for group, keys in ON.items() for key in keys}
    assert set(entities) - enabled == {
        (group, key) for group, keys in OFF.items() for key in keys
    }
    assert entities[("fitness", "last_update")].entity_category == "diagnostic"


async def test_wellness_created_when_first_seen(hass, client, clock):
    rows = wellness(TODAY)
    for row in rows:
        del row["weight"]
    client.data["wellness"] = rows
    entry = await setup(hass)
    assert entity_id(hass, entry, "wellness", "weight") is None
    assert entity_id(hass, entry, "wellness", "readiness") is None

    client.data["wellness"] = wellness(TODAY, weight=71.0)[-1:]
    await update(hass, clock)

    assert value(hass, entry, "wellness", "weight") == "71.0"


async def test_old_wellness_value_has_date(hass, client):
    rows = wellness(TODAY)
    rows[-1]["weight"] = rows[-2]["weight"] = None
    rows[-3]["weight"] = 69.8
    client.data["wellness"] = rows

    entry = await setup(hass)

    weight = state(hass, entry, "wellness", "weight")
    assert weight.state == "69.8"
    assert weight.attributes["date"] == "2026-12-23"


async def test_unavailable_by_part(hass, client, clock):
    entry = await setup(hass)
    client.errors["activities"] = IntervalsError("boom")

    await update(hass, clock)
    assert value(hass, entry, "last_activity", "name") == "Evening spin"
    await update(hass, clock, timedelta(hours=2))

    for key in ON["last_activity"]:
        assert value(hass, entry, "last_activity", key) == "unavailable"
    assert value(hass, entry, "training", "week_load") == "unavailable"
    assert value(hass, entry, "training", "next_workout") == "Sweet spot"
    assert value(hass, entry, "fitness", "fitness") == "50.6"
    # Says when everything was last fetched, which matters most now.
    assert value(hass, entry, "fitness", "last_update") == NOW.isoformat()


@pytest.mark.parametrize(
    ("part", "after"),
    [
        ("wellness", timedelta(minutes=15)),
        ("events", timedelta(minutes=15)),
        ("athlete", timedelta(days=1)),  # asked once a day
    ],
)
async def test_refused_key(hass, client, clock, monkeypatch, part, after):
    entry = await setup(hass)
    coordinator = entry.runtime_data
    assert not coordinator.stale

    client.errors[part] = IntervalsAuthError("refused")
    await update(hass, clock, after)

    assert not [name for name in PARTS if coordinator.part_ok(name)]
    assert coordinator.stale
    for group, key in registered(hass, entry):
        item = state(hass, entry, group, key)
        # Last update stays: it says how old the data is.
        if item and key != "last_update":
            assert item.state == "unavailable", key
    # Someone asks for an update while Intervals.icu cannot be reached.
    client.errors = dict.fromkeys(client.data, IntervalsError("offline"))
    await coordinator.async_refresh()
    await hass.async_block_till_done()
    assert not [name for name in PARTS if coordinator.part_ok(name)]
    assert coordinator.stale
    assert value(hass, entry, "fitness", "form") == "unavailable"

    await update(hass, clock)
    flows = hass.config_entries.flow.async_progress_by_handler(DOMAIN)
    assert [flow["context"]["source"] for flow in flows] == ["reauth"]

    client.errors.clear()
    monkeypatch.setattr(
        "custom_components.intervals_training.config_flow.IntervalsClient",
        lambda session, api_key, athlete_id: client,
    )
    await hass.config_entries.flow.async_configure(
        flows[0]["flow_id"], {"api_key": "not-a-real-new-key"}
    )
    await hass.async_block_till_done()

    assert not entry.runtime_data.stale
    assert value(hass, entry, "fitness", "fatigue") != "unavailable"
    assert value(hass, entry, "training", "next_race") == "New Year road race"


async def test_no_activities(hass, client, caplog):
    client.data["activities"] = []

    entry = await setup(hass)

    for key in ON["last_activity"]:
        assert value(hass, entry, "last_activity", key) == "unknown"
    assert value(hass, entry, "training", "week_activities") == "0"
    assert "Error" not in caplog.text


async def test_hidden_week_is_unknown(hass, client, entity_registry_enabled_by_default):
    client.data["activities"] = [STUB, *ACTIVITIES]

    entry = await setup(hass)

    for key in ("week_time", "week_activities", "week_distance"):
        assert value(hass, entry, "training", key) == "unknown"
    assert value(hass, entry, "last_activity", "name") == "Evening spin"


async def test_nothing_planned(hass, client):
    client.data["events"] = client.data["races"] = []

    entry = await setup(hass)

    for key in ("next_workout", "next_race", "days_to_race", "week_load_planned"):
        assert value(hass, entry, "training", key) == "unknown"
    assert "date" not in state(hass, entry, "training", "next_workout").attributes


@pytest.mark.parametrize(
    ("speed", "units", "text"),
    [
        (3.636, "MINS_KM", "4:35 /km"),
        (1.25, "SECS_100M", "1:20 /100 m"),
        (3.636, "MINS_MILE", "7:23 /mi"),
        (1.25, "NONE", None),
        (None, "MINS_KM", None),
    ],
)
async def test_pace_text(
    hass, client, entity_registry_enabled_by_default, speed, units, text
):
    sport = {"id": 7, "types": ["Swim"], "lthr": 150}
    sport |= {"threshold_pace": speed, "pace_units": units}
    client.data["athlete"] = {**ATHLETE, "sportSettings": [sport]}

    entry = await setup(hass)

    assert "Sam Sample Swimming" in device_names(hass, entry)
    if text is None:
        assert entity_id(hass, entry, "sport_7", "threshold_pace") is None
    else:
        assert value(hass, entry, "sport_7", "threshold_pace") == text


async def test_sports_without_values(hass, client, entity_registry_enabled_by_default):
    """No cycling data means no eFTP, and an empty sport gets no device."""
    client.data["athlete"] = {
        **ATHLETE,
        "sportSettings": [
            {"id": 1, "types": ["Run"], "lthr": 170, "ftp": None},
            {"id": 2, "types": ["Ride"], "w_prime": 20000, "p_max": 900},
            {"id": 3, "types": ["Rowing"], "ftp": 200},
        ],
    }
    rows = wellness(TODAY)
    for row in rows:
        row["sportInfo"] = []
    client.data["wellness"] = rows

    entry = await setup(hass)

    sports = {pair for pair in registered(hass, entry) if pair[0].startswith("sport_")}
    assert sports == {("sport_1", "threshold_hr"), ("sport_3", "ftp")}
    assert {"Sam Sample Running", "Sam Sample Rowing"} <= device_names(hass, entry)
    assert "Sam Sample Cycling" not in device_names(hass, entry)


def entity_ids(hass, entry) -> dict[tuple[str, str], str]:
    return {pair: item.entity_id for pair, item in registered(hass, entry).items()}


def assert_no_title(hass, entry) -> None:
    """The entry title, and the athlete id in it, name nothing."""
    names = [*device_names(hass, entry), *entity_ids(hass, entry).values()]
    assert names
    assert not [name for name in names if "i999" in name]


async def reload(hass, entry) -> None:
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()


async def test_first_setup_waits_for_the_athlete(hass, client, clock):
    client.errors["athlete"] = IntervalsError("boom")

    entry = MockConfigEntry(
        domain=DOMAIN,
        title=TITLE,
        data={"api_key": "not-a-real-key", "athlete_id": "i000001"},
    )
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert not device_names(hass, entry)
    assert not registered(hass, entry)

    del client.errors["athlete"]
    await update(hass, clock, timedelta(minutes=15))

    assert entry.state is ConfigEntryState.LOADED
    assert "Sam Sample Fitness" in device_names(hass, entry)
    assert entity_id(hass, entry, "fitness", "form") == (
        "sensor.sam_sample_fitness_form"
    )
    assert_no_title(hass, entry)


async def test_later_setup_without_the_athlete(hass, client, clock):
    rows = wellness(TODAY)
    for row in rows:
        del row["weight"]
    client.data["wellness"] = rows
    client.data["athlete"] = {**ATHLETE, "sportSettings": []}
    entry = await setup(hass)
    names = device_names(hass, entry)
    ids = entity_ids(hass, entry)

    client.errors["athlete"] = IntervalsError("boom")
    await reload(hass, entry)

    assert entry.state is ConfigEntryState.LOADED
    assert value(hass, entry, "fitness", "form") == "-12"
    assert device_names(hass, entry) == names
    assert entity_ids(hass, entry) == ids

    del client.errors["athlete"]
    client.data["athlete"] = ATHLETE
    await update(hass, clock)

    assert device_names(hass, entry) == names | {
        "Sam Sample Cycling",
        "Sam Sample Running",
    }
    assert value(hass, entry, "sport_101", "eftp") == "248.0"
    assert ids.items() <= entity_ids(hass, entry).items()
    assert_no_title(hass, entry)


async def test_new_topic_device_waits_for_the_athlete(hass, client, clock):
    rows = wellness(TODAY)
    for row in rows:
        for field in ("sleepSecs", "sleepScore", "hrv", "restingHR", "weight", "steps"):
            del row[field]
    client.data["wellness"] = rows
    entry = await setup(hass)
    assert "Sam Sample Wellness" not in device_names(hass, entry)

    client.errors["athlete"] = IntervalsError("boom")
    client.data["wellness"] = wellness(TODAY)
    await reload(hass, entry)

    assert entity_id(hass, entry, "wellness", "weight") is None
    assert_no_title(hass, entry)

    del client.errors["athlete"]
    await update(hass, clock)

    assert entity_id(hass, entry, "wellness", "weight") == (
        "sensor.sam_sample_wellness_weight"
    )
    assert_no_title(hass, entry)


async def test_athlete_without_a_name(hass, client):
    client.data["athlete"] = {**ATHLETE, "name": None}

    entry = await setup(hass)

    assert "Intervals.icu Fitness" in device_names(hass, entry)
    assert "Intervals.icu Cycling" in device_names(hass, entry)
    assert_no_title(hass, entry)


@pytest.mark.parametrize(
    ("start_date", "expected"),
    [
        # Ridden where the clock is 1 hour ahead of UTC, not 8 as at home.
        ("2026-12-24T17:10:00Z", "2026-12-24T17:10:00+00:00"),
        ("2026-12-24T18:10:00+01:00", "2026-12-24T17:10:00+00:00"),
        ("2026-12-24T17:10:00", "2026-12-24T17:10:00+00:00"),
        # Without it, the local time is taken to be where the athlete lives.
        (None, "2026-12-24T10:10:00+00:00"),
    ],
)
async def test_start_time(hass, client, start_date, expected):
    client.data["activities"] = [{**ACTIVITIES[0], "start_date": start_date}]

    entry = await setup(hass)

    assert value(hass, entry, "last_activity", "start") == expected


async def test_entry_without_athlete_id(hass, clients):
    clients["0"] = FakeClient()

    entry = await setup(hass, athlete_id=None)

    assert value(hass, entry, "fitness", "form") == "-12"


async def test_private_fields_absent(hass, client, entity_registry_enabled_by_default):
    client.data["wellness"] = wellness(
        TODAY, menstrualPhase="PERIOD", injury=3, comments="private", **MORE_WELLNESS
    )

    entry = await setup(hass)

    seen = []
    for group, key in registered(hass, entry):
        seen += [f"{group}_{key}", *state(hass, entry, group, key).attributes]
    assert seen
    for word in ("menstrual", "injury", "comments"):
        assert not [name for name in seen if word in name.lower()]


async def test_two_athletes(hass, clients):
    second = clients["i000002"] = FakeClient()
    second.data["athlete"] = {**ATHLETE, "id": "i000002", "name": "Kim Sample"}

    one = await setup(hass)
    two = await setup(hass, "i000002")

    assert set(registered(hass, one)) == set(registered(hass, two))
    ids = [item.entity_id for e in (one, two) for item in registered(hass, e).values()]
    assert len(ids) == len(set(ids))
    assert not device_names(hass, one) & device_names(hass, two)


def paths(tree: dict, prefix: str = "") -> set[str]:
    found = set()
    for key, child in tree.items():
        if isinstance(child, dict):
            found |= paths(child, f"{prefix}{key}.")
        else:
            assert child.strip()
            found.add(prefix + key)
    return found


async def test_translations_match(hass, client, entity_registry_enabled_by_default):
    client.data["wellness"] = wellness(TODAY, **MORE_WELLNESS)
    entry = await setup(hass)
    en, ms = (
        json.loads((TRANSLATIONS / f"{lang}.json").read_text(encoding="utf-8"))
        for lang in ("en", "ms")
    )

    assert paths(en) == paths(ms)
    options = state(hass, entry, "fitness", "form_zone").attributes["options"]
    assert set(en["entity"]["sensor"]["form_zone"]["state"]) == set(options)
    assert {key for _, key in registered(hass, entry)} == set(en["entity"]["sensor"])


async def test_distances_follow_the_home(
    hass, client, entity_registry_enabled_by_default
):
    hass.config.units = US_CUSTOMARY_SYSTEM

    entry = await setup(hass)

    for group, key, miles in (
        ("last_activity", "distance", 18.95),
        ("training", "week_distance", 23.92),
    ):
        item = state(hass, entry, group, key)
        assert item.attributes["unit_of_measurement"] == "mi", key
        assert float(item.state) == pytest.approx(miles, abs=0.01)
        assert precision(hass, entry, group, key) == 1
    assert (
        state(hass, entry, "last_activity", "elevation").attributes[
            "unit_of_measurement"
        ]
        == "ft"
    )
    # Home Assistant has no weight in its unit systems. The README says so.
    weight = state(hass, entry, "wellness", "weight")
    assert weight.attributes["unit_of_measurement"] == "kg"


async def test_distances_in_km(hass, client, entity_registry_enabled_by_default):
    entry = await setup(hass)

    for group, key in (("last_activity", "distance"), ("training", "week_distance")):
        item = state(hass, entry, group, key)
        assert item.attributes["unit_of_measurement"] == "km", key
        assert precision(hass, entry, group, key) == 1


async def test_activity_without_a_distance(hass, client):
    client.data["activities"] = [{**ACTIVITIES[0], "distance": None}]

    entry = await setup(hass)

    assert value(hass, entry, "last_activity", "distance") == "unknown"


def precision(hass, entry, group: str, key: str) -> int | None:
    """How many decimals Home Assistant shows."""
    options = registered(hass, entry)[(group, key)].options
    return options.get("sensor", {}).get("suggested_display_precision")


@pytest.mark.parametrize("units", [METRIC_SYSTEM, US_CUSTOMARY_SYSTEM])
async def test_whole_numbers(hass, client, entity_registry_enabled_by_default, units):
    hass.config.units = units

    entry = await setup(hass)

    for group, key in (
        ("training", "week_load"),
        ("training", "week_load_planned"),
        ("last_activity", "load"),
        ("last_activity", "elevation"),
    ):
        assert precision(hass, entry, group, key) == 0, key


async def test_next_workout_after_today_is_done(hass, client):
    today = {**EVENTS[1], "id": 7, "name": "Intervals"}
    today["start_date_local"] = f"{TODAY}T00:00:00"
    client.data["events"] = [today, *EVENTS]
    done = {**ACTIVITIES[0], "paired_event_id": 7}
    client.data["activities"] = [{**done, "start_date_local": f"{TODAY}T07:00:00"}]

    entry = await setup(hass)

    workout = state(hass, entry, "training", "next_workout")
    assert workout.state == "Sweet spot"
    assert workout.attributes["date"] == "2026-12-26"
