"""Tests for the websocket commands the cards use, through real entry setup."""

import pytest
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.helpers.dispatcher import DATA_DISPATCHER
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_training.api import IntervalsAuthError, IntervalsError
from custom_components.intervals_training.const import DOMAIN, SIGNAL_UPDATE
from custom_components.intervals_training.coordinator import PARTS

from .data import ATHLETE, wellness
from .test_coordinator import NOW, TODAY, FakeClient
from .test_sensor import setup, update


@pytest.fixture(autouse=True)
async def clock(hass, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOW)
    return freezer


def down(client: FakeClient) -> None:
    client.errors = {part: IntervalsError("down") for part in PARTS}


async def command(ws, type_: str, **data) -> dict:
    await ws.send_json_auto_id({"type": f"{DOMAIN}/{type_}", **data})
    return await ws.receive_json()


async def subscribe(ws, **data) -> int:
    """Subscribe, expecting success. Returns the subscription's id."""
    reply = await command(ws, "subscribe", **data)
    assert reply["success"], reply
    return reply["id"]


async def event(ws, subscription: int) -> dict:
    message = await ws.receive_json()
    assert (message["id"], message["type"]) == (subscription, "event")
    return message["event"]


async def setup_retrying(hass, athlete_id: str = "i000001") -> MockConfigEntry:
    """Add an entry whose first load fails."""
    data = {"api_key": "not-a-real-key", "athlete_id": athlete_id}
    entry = MockConfigEntry(domain=DOMAIN, data=data, unique_id=athlete_id)
    entry.add_to_hass(hass)
    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_RETRY
    return entry


def add_second(clients: dict) -> None:
    second = clients["i000002"] = FakeClient()
    second.data["athlete"] = {**ATHLETE, "id": "i000002", "name": "Alex Sample"}


def listening(hass, entry) -> int:
    """How many subscriptions wait for this entry's updates."""
    signal = SIGNAL_UPDATE.format(entry.entry_id)
    return len(hass.data.get(DATA_DISPATCHER, {}).get(signal, {}))


async def test_athletes(hass, hass_ws_client, clients):
    add_second(clients)
    first = await setup(hass)
    down(clients["i000002"])
    second = await setup_retrying(hass, "i000002")

    reply = await command(await hass_ws_client(hass), "athletes")

    assert reply["result"] == [
        {"entry_id": first.entry_id, "name": "Sam Sample"},
        {"entry_id": second.entry_id, "name": "Intervals.icu"},
    ]


async def test_athletes_leaves_out_disabled_entries(hass, hass_ws_client, clients):
    add_second(clients)
    first = await setup(hass)
    second = await setup(hass, "i000002")
    await hass.config_entries.async_set_disabled_by(
        first.entry_id, ConfigEntryDisabler.USER
    )

    reply = await command(await hass_ws_client(hass), "athletes")

    assert reply["result"] == [{"entry_id": second.entry_id, "name": "Alex Sample"}]


async def test_payload_is_sent_at_once_and_after_updates(
    hass, hass_ws_client, client, clock
):
    entry = await setup(hass)
    ws = await hass_ws_client(hass)

    subscription = await subscribe(ws, entry_id=entry.entry_id)
    first = await event(ws, subscription)
    assert first["entry_id"] == entry.entry_id
    assert first["fitness"]["ctl"] == 50.6

    client.data["wellness"] = wellness(TODAY, ctl=55.0)
    await update(hass, clock)

    assert (await event(ws, subscription))["fitness"]["ctl"] == 55.0


async def test_a_refused_key_is_pushed_as_stale(hass, hass_ws_client, client, clock):
    await setup(hass)
    ws = await hass_ws_client(hass)
    subscription = await subscribe(ws)
    assert (await event(ws, subscription))["stale"] is False

    client.errors = {"events": IntervalsAuthError("refused")}
    await update(hass, clock)

    assert (await event(ws, subscription))["stale"] is True


async def test_default_is_the_first_entry_even_if_not_loaded(
    hass, hass_ws_client, clients
):
    """After a restart a card must not show another athlete who loads sooner."""
    add_second(clients)
    down(clients["i000001"])
    first = await setup_retrying(hass)
    second = await setup(hass, "i000002")
    ws = await hass_ws_client(hass)

    subscription = await subscribe(ws)
    assert listening(hass, first) == 1
    assert listening(hass, second) == 0

    clients["i000001"].errors = {}
    assert await hass.config_entries.async_reload(first.entry_id)
    await hass.async_block_till_done()
    assert (await event(ws, subscription))["entry_id"] == first.entry_id


async def test_default_skips_a_disabled_entry(hass, hass_ws_client, clients):
    add_second(clients)
    first = await setup(hass)
    second = await setup(hass, "i000002")
    ws = await hass_ws_client(hass)

    await hass.config_entries.async_set_disabled_by(
        first.entry_id, ConfigEntryDisabler.USER
    )
    subscription = await subscribe(ws)
    assert (await event(ws, subscription))["entry_id"] == second.entry_id

    await hass.config_entries.async_set_disabled_by(
        second.entry_id, ConfigEntryDisabler.USER
    )
    assert (await command(ws, "subscribe"))["error"]["code"] == "not_found"


async def test_an_entry_that_is_not_loaded_sends_once_it_loads(
    hass, hass_ws_client, client
):
    down(client)
    entry = await setup_retrying(hass)
    ws = await hass_ws_client(hass)

    subscription = await subscribe(ws)  # the first entry
    client.errors = {}
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert (await event(ws, subscription))["entry_id"] == entry.entry_id


async def test_unknown_entry(hass, hass_ws_client, client):
    await setup(hass)
    other = MockConfigEntry(domain="other")
    other.add_to_hass(hass)
    ws = await hass_ws_client(hass)

    for entry_id in ("missing", other.entry_id):
        reply = await command(ws, "subscribe", entry_id=entry_id)
        assert reply["error"]["code"] == "not_found"


async def test_no_entry_at_all(hass, hass_ws_client):
    assert await async_setup_component(hass, DOMAIN, {})
    ws = await hass_ws_client(hass)

    assert (await command(ws, "athletes"))["result"] == []
    assert (await command(ws, "subscribe"))["error"]["code"] == "not_found"


async def test_a_user_who_is_not_an_admin(
    hass, hass_ws_client, hass_read_only_access_token, client
):
    await setup(hass)
    ws = await hass_ws_client(hass, hass_read_only_access_token)

    assert (await command(ws, "athletes"))["success"]
    subscription = await subscribe(ws)
    assert (await event(ws, subscription))["name"] == "Sam Sample"


async def test_unsubscribing_leaves_no_listener(hass, hass_ws_client, client):
    entry = await setup(hass)
    ws = await hass_ws_client(hass)
    subscription = await subscribe(ws)
    await event(ws, subscription)
    assert listening(hass, entry) == 1

    await ws.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": subscription}
    )
    assert (await ws.receive_json())["success"]

    assert listening(hass, entry) == 0


async def test_a_subscription_survives_a_reload(hass, hass_ws_client, client, clock):
    entry = await setup(hass)
    ws = await hass_ws_client(hass)
    subscription = await subscribe(ws)
    await event(ws, subscription)
    old = entry.runtime_data

    client.data["wellness"] = wellness(TODAY, ctl=55.0)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()

    assert (await event(ws, subscription))["fitness"]["ctl"] == 55.0
    assert not old._listeners  # nothing keeps the old coordinator polling
    assert listening(hass, entry) == 1
    # And only one payload per update from the new one.
    await update(hass, clock)
    await event(ws, subscription)
    assert (await command(ws, "athletes"))["type"] == "result"
