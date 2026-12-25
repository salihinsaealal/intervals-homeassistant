"""The device each sensor belongs to."""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import IntervalsConfigEntry, IntervalsCoordinator

# Devices every athlete has, unlike the sport ones.
TOPIC_GROUPS = ("fitness", "wellness", "training", "last_activity")
# Sport types with their own device name; others are named by the type.
SPORT_NAMES = {"Ride": "cycling", "Run": "running", "Swim": "swimming"}


def sport_settings(
    coordinator: IntervalsCoordinator,
) -> dict[str, dict[str, Any]]:
    """The athlete's sport settings by device group."""
    return {
        f"sport_{sport['id']}": sport
        for sport in coordinator.athlete.get("sportSettings") or []
        if sport.get("id") is not None and sport.get("types")
    }


def athlete_name(coordinator: IntervalsCoordinator | None) -> str:
    """The athlete's name, or the integration's while it is unknown."""
    athlete = coordinator.athlete if coordinator else {}
    return athlete.get("name") or "Intervals.icu"


def has_device(hass: HomeAssistant, entry: IntervalsConfigEntry, group: str) -> bool:
    """Whether the device of a group is already registered."""
    identifiers = {(DOMAIN, f"{entry.entry_id}_{group}")}
    return dr.async_get(hass).async_get_device(identifiers=identifiers) is not None


class IntervalsEntity(CoordinatorEntity[IntervalsCoordinator]):
    """An entity on one of an athlete's topic or sport devices."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: IntervalsCoordinator, group: str, key: str) -> None:
        super().__init__(coordinator)
        entry = coordinator.config_entry
        self._attr_unique_id = f"{entry.entry_id}_{group}_{key}"
        self._attr_translation_key = key

        info = DeviceInfo(
            identifiers={(DOMAIN, f"{entry.entry_id}_{group}")},
            entry_type=DeviceEntryType.SERVICE,
            sw_version=coordinator.version,
            configuration_url="https://intervals.icu",
        )
        # Without the athlete, leave a registered device's name as it is.
        if coordinator.athlete:
            device = group
            placeholders = {"name": athlete_name(coordinator)}
            if sport := sport_settings(coordinator).get(group):
                first = sport["types"][0]
                device = SPORT_NAMES.get(first, "sport")
                if device == "sport":
                    placeholders["sport"] = first
            info["translation_key"] = device
            info["translation_placeholders"] = placeholders
        self._attr_device_info = info
