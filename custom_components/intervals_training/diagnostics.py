"""The downloadable diagnostics file."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.loader import async_get_integration

from .const import ACTIVITY_FIELDS, DOMAIN, WELLNESS_FIELDS
from .coordinator import PARTS, IntervalsConfigEntry
from .entity import sport_settings


def _fields(rows: list[dict[str, Any]], asked: str) -> list[str]:
    """Which of the fields we ask for have data. Names only, never values."""
    return sorted(
        field
        for field in asked.split(",")
        if any(row.get(field) is not None for row in rows)
    )


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: IntervalsConfigEntry
) -> dict[str, Any]:
    """Describe the entry's data without any of it.

    Only what is listed here goes in the file, so nothing personal can slip in.
    """
    if entry.state is not ConfigEntryState.LOADED:  # there is no data to describe
        integration = await async_get_integration(hass, DOMAIN)
        return {"version": str(integration.version), "state": entry.state.value}
    coordinator = entry.runtime_data
    days = list(coordinator.days.values())
    updated = coordinator.updated
    return {
        "version": coordinator.version,
        "parts": {part: coordinator.part_ok(part) for part in PARTS},
        "stale": coordinator.stale,
        "updated": updated.isoformat() if updated else None,
        "counts": {
            "sports": len(sport_settings(coordinator)),
            "wellness_days": len(days),
            "activities": len(coordinator.activities),
            "events": len(coordinator.events),
            "races": len(coordinator.races),
        },
        "fields": {
            "wellness": _fields(days, WELLNESS_FIELDS),
            "activities": _fields(coordinator.activities, ACTIVITY_FIELDS),
        },
    }
