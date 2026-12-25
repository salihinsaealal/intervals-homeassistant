"""Tests for the upgrade from 1.x, through real entry setup."""

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_icu.api import IntervalsError
from custom_components.intervals_icu.const import DOMAIN

from .test_coordinator import FakeClient

OLD = (
    "wellness",
    "wellness_details",
    "events",
    "recent_activity",
    "recent_activity_details",
)
TITLE = "Intervals.icu i000001"  # as 1.x set it
DATA = {"athlete_id": "i000001", "api_key": "not-a-real-key"}


@pytest.fixture
def client(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(
        "custom_components.intervals_icu.IntervalsClient", lambda *args: fake
    )
    return fake


def add_entry(
    hass, version: int = 1, old: tuple[str, ...] = OLD, title: str = TITLE
) -> MockConfigEntry:
    """An entry as it was before the upgrade, with its entities."""
    entry = MockConfigEntry(
        domain=DOMAIN, version=version, title=title, data=DATA, unique_id="i000001"
    )
    entry.add_to_hass(hass)
    for suffix in old:
        er.async_get(hass).async_get_or_create(
            "sensor", DOMAIN, f"{entry.entry_id}_{suffix}", config_entry=entry
        )
    return entry


async def setup(hass, entry) -> bool:
    result = await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return result


def unique_ids(hass, entry) -> set[str]:
    items = er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
    return {item.unique_id.removeprefix(f"{entry.entry_id}_") for item in items}


def issue(hass, entry) -> ir.IssueEntry | None:
    return ir.async_get(hass).async_get_issue(
        DOMAIN, f"sensors_replaced_{entry.entry_id}"
    )


async def test_upgrade(hass, client):
    # A 2.0 id that starts like an old one is not touched.
    entry = add_entry(hass, old=(*OLD, "wellness_sleep"))

    assert await setup(hass, entry)

    assert entry.state is ConfigEntryState.LOADED
    assert entry.version == 2
    # Home Assistant logs titles, and the 1.x one held the athlete id.
    assert entry.title == "Intervals.icu"
    assert (dict(entry.data), entry.unique_id) == (DATA, "i000001")
    ids = unique_ids(hass, entry)
    assert not ids & set(OLD)
    assert {"wellness_sleep", "fitness_form"} <= ids
    assert not hass.config_entries.flow.async_progress_by_handler(DOMAIN)

    found = issue(hass, entry)
    assert found.severity is ir.IssueSeverity.WARNING
    assert found.translation_key == "sensors_replaced"
    assert not found.is_fixable
    assert found.is_persistent
    assert not found.translation_placeholders


async def test_upgrade_without_intervals(hass, client):
    error = IntervalsError("boom")
    client.errors = dict.fromkeys(client.data, error)
    entry = add_entry(hass)

    assert not await setup(hass, entry)

    assert entry.state is ConfigEntryState.SETUP_RETRY
    assert entry.version == 2
    assert not unique_ids(hass, entry)
    assert issue(hass, entry)


@pytest.mark.parametrize("suffix", OLD)
async def test_upgrade_with_one_old_entity(hass, client, suffix):
    entry = add_entry(hass, old=(suffix,))

    assert await setup(hass, entry)

    assert suffix not in unique_ids(hass, entry)
    assert issue(hass, entry)


async def test_upgrade_with_no_old_entities(hass, client):
    entry = add_entry(hass, old=())

    assert await setup(hass, entry)

    assert entry.version == 2
    assert not issue(hass, entry)


async def test_newer_version_is_refused(hass, client):
    entry = add_entry(hass, version=3)

    assert not await setup(hass, entry)

    assert entry.state is ConfigEntryState.MIGRATION_ERROR
    assert entry.version == 3
    assert unique_ids(hass, entry) == set(OLD)
    assert not issue(hass, entry)


async def test_removing_the_entry_removes_the_issue(hass, client):
    entry = add_entry(hass)
    assert await setup(hass, entry)
    assert issue(hass, entry)

    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()

    assert not issue(hass, entry)


@pytest.mark.parametrize("title", ["Dad's training", "Intervals.icu i000001 (Dad)"])
async def test_upgrade_keeps_a_chosen_title(hass, client, title):
    entry = add_entry(hass, title=title)

    assert await setup(hass, entry)

    assert entry.version == 2
    assert entry.title == title
