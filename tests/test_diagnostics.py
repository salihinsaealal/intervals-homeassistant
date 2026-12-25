"""Tests for the downloadable diagnostics file."""

import json
from pathlib import Path

import pytest
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.intervals_icu.api import IntervalsError
from custom_components.intervals_icu.const import DOMAIN

from .data import ACTIVITIES, ATHLETE, EVENTS, wellness
from .test_coordinator import NOW, TODAY, FakeClient

VERSION = json.loads(
    (
        Path(__file__).parents[1] / "custom_components/intervals_icu/manifest.json"
    ).read_text()
)["version"]


@pytest.fixture(autouse=True)
async def clock(hass, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOW)
    return freezer


async def test_diagnostics(hass, hass_client, monkeypatch):
    fake = FakeClient()
    fake.data["wellness"] = wellness(
        TODAY, menstrualPhase="PERIOD", injury=3, comments="private"
    )
    fake.errors["races"] = IntervalsError("boom")
    monkeypatch.setattr(
        "custom_components.intervals_icu.IntervalsClient", lambda *args: fake
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        title=ATHLETE["name"],
        data={"athlete_id": ATHLETE["id"], "api_key": "not-a-real-key"},
        unique_id=ATHLETE["id"],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    # Only what is listed here may be in the file.
    assert result == {
        "version": VERSION,
        "parts": {
            "athlete": True,
            "wellness": True,
            "activities": True,
            "events": True,
            "races": False,
        },
        "stale": False,
        "updated": NOW.isoformat(),
        "counts": {
            "sports": 2,
            "wellness_days": 60,
            "activities": 3,
            "events": 4,
            "races": 0,
        },
        "fields": {
            "wellness": [
                "atl",
                "ctl",
                "ctlLoad",
                "hrv",
                "id",
                "rampRate",
                "restingHR",
                "sleepScore",
                "sleepSecs",
                "sportInfo",
                "steps",
                "weight",
            ],
            "activities": sorted({key for row in ACTIVITIES for key in row}),
        },
    }
    text = json.dumps(result)
    private = ["not-a-real-key", ATHLETE["id"], ATHLETE["name"]]
    private += [row["name"] for row in (*ACTIVITIES, *EVENTS) if "name" in row]
    private += ["menstrual", "injury", "comments"]
    assert not [item for item in private if item in text]


async def test_diagnostics_of_an_entry_that_did_not_load(
    hass, hass_client, monkeypatch
):
    fake = FakeClient()
    fake.errors["athlete"] = IntervalsError("boom")
    monkeypatch.setattr(
        "custom_components.intervals_icu.IntervalsClient", lambda *args: fake
    )
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        title=ATHLETE["name"],
        data={"athlete_id": ATHLETE["id"], "api_key": "not-a-real-key"},
        unique_id=ATHLETE["id"],
    )
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert result == {"version": VERSION, "state": "setup_retry"}
