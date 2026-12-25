"""Websocket commands through which the cards get their data.

A subscription listens to a signal named after its entry, not to a coordinator,
so it survives the entry being reloaded.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, SIGNAL_UPDATE
from .coordinator import IntervalsCoordinator
from .entity import athlete_name
from .payload import build_payload


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Add the commands. Any signed-in user may use them."""
    websocket_api.async_register_command(hass, ws_athletes)
    websocket_api.async_register_command(hass, ws_subscribe)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/athletes"})
@callback
def ws_athletes(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """List the athletes a card can show: a disabled one never sends anything."""
    connection.send_result(
        msg["id"],
        [
            {
                "entry_id": entry.entry_id,
                # Never the title: one from 1.x holds the athlete id.
                "name": athlete_name(
                    entry.runtime_data
                    if entry.state is ConfigEntryState.LOADED
                    else None
                ),
            }
            for entry in hass.config_entries.async_entries(DOMAIN)
            if entry.disabled_by is None
        ],
    )


def _find_entry(hass: HomeAssistant, entry_id: str | None) -> ConfigEntry | None:
    """The entry asked for, else the first that is not disabled.

    Loaded or not: after a restart, a card without an entry must not show another
    athlete who happens to load sooner.
    """
    entries = hass.config_entries.async_entries(DOMAIN)
    if entry_id is not None:
        return next((e for e in entries if e.entry_id == entry_id), None)
    return next((e for e in entries if e.disabled_by is None), None)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/subscribe",
        vol.Optional("entry_id"): str,
    }
)
@callback
def ws_subscribe(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send an athlete's payload now, if loaded, and after every update."""
    if not (entry := _find_entry(hass, msg.get("entry_id"))):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "No such Intervals.icu athlete"
        )
        return

    @callback
    def send(coordinator: IntervalsCoordinator) -> None:
        connection.send_message(
            websocket_api.event_message(msg["id"], build_payload(coordinator))
        )

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(
        hass, SIGNAL_UPDATE.format(entry.entry_id), send
    )
    connection.send_result(msg["id"])
    if entry.state is ConfigEntryState.LOADED:
        send(entry.runtime_data)
