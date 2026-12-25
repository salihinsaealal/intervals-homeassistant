"""Upgrade a 1.x entry, without contacting Intervals.icu."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir

from .const import CONF_ATHLETE_ID, DOMAIN, ENTRY_VERSION

# The unique ids of the 1.x sensors are the entry id and one of these.
OLD_SENSORS = (
    "wellness",
    "wellness_details",
    "events",
    "recent_activity",
    "recent_activity_details",
)


def replaced_issue_id(entry_id: str) -> str:
    """The id of the Repairs notice about an entry's removed sensors."""
    return f"sensors_replaced_{entry_id}"


async def async_migrate(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove the 1.x sensors, say what replaced them and raise the version."""
    registry = er.async_get(hass)
    found = [
        entity_id
        for suffix in OLD_SENSORS
        if (
            entity_id := registry.async_get_entity_id(
                "sensor", DOMAIN, f"{entry.entry_id}_{suffix}"
            )
        )
    ]
    for entity_id in found:
        registry.async_remove(entity_id)
    if found:
        ir.async_create_issue(
            hass,
            DOMAIN,
            replaced_issue_id(entry.entry_id),
            is_fixable=False,
            is_persistent=True,
            severity=ir.IssueSeverity.WARNING,
            translation_key="sensors_replaced",
        )
    # 1.x put the athlete id in the title, and Home Assistant logs titles.
    title = entry.title
    if title == f"Intervals.icu {entry.data.get(CONF_ATHLETE_ID)}":
        title = "Intervals.icu"
    hass.config_entries.async_update_entry(entry, title=title, version=ENTRY_VERSION)
