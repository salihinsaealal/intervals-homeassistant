"""The Intervals.icu integration."""

from __future__ import annotations

from functools import partial

from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .api import IntervalsClient
from .cards import async_register_cards, async_unregister_cards
from .const import (
    CONF_API_KEY,
    CONF_ATHLETE_ID,
    DOMAIN,
    ENTRY_VERSION,
    SIGNAL_UPDATE,
)
from .coordinator import IntervalsConfigEntry, IntervalsCoordinator, forget
from .entity import TOPIC_GROUPS, has_device
from .migration import async_migrate, replaced_issue_id
from .websocket import async_register_commands

PLATFORMS: list[Platform] = [Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Add what all athletes share: the cards and their data."""
    async_register_commands(hass)
    await async_register_cards(hass)
    return True


async def async_migrate_entry(hass: HomeAssistant, entry: IntervalsConfigEntry) -> bool:
    """Upgrade an entry from 1.x; one from a newer version is refused."""
    if entry.version > ENTRY_VERSION:
        return False
    await async_migrate(hass, entry)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: IntervalsConfigEntry) -> bool:
    """Set up Intervals.icu from a config entry."""
    # Removing the last entry removes the card resource: restore it.
    await async_register_cards(hass)
    client = IntervalsClient(
        async_get_clientsession(hass),
        entry.data[CONF_API_KEY],
        entry.data.get(CONF_ATHLETE_ID, "0"),
    )
    coordinator = IntervalsCoordinator(hass, entry, client)
    integration = await async_get_integration(hass, DOMAIN)
    coordinator.version = str(integration.version)
    await coordinator.async_config_entry_first_refresh()
    # Entity ids are permanent and built from the device name, so the first
    # setup waits for the athlete's name. Later ones keep the registered names.
    if not coordinator.athlete and not any(
        has_device(hass, entry, group) for group in TOPIC_GROUPS
    ):
        raise ConfigEntryNotReady("Intervals.icu has not sent the athlete yet")
    entry.runtime_data = coordinator

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    # Cards get the data now and after every update, even with no sensor enabled.
    send = partial(
        async_dispatcher_send,
        hass,
        SIGNAL_UPDATE.format(entry.entry_id),
        coordinator,
    )
    entry.async_on_unload(coordinator.async_add_listener(send))
    send()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: IntervalsConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: IntervalsConfigEntry) -> None:
    """Forget what was kept for a removed entry."""
    forget(hass, entry.entry_id)
    ir.async_delete_issue(hass, DOMAIN, replaced_issue_id(entry.entry_id))
    others = hass.config_entries.async_entries(DOMAIN)
    if all(other.entry_id == entry.entry_id for other in others):
        await async_unregister_cards(hass)
