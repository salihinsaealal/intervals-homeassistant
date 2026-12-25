"""Serve the dashboard cards and register them as a Lovelace resource.

A dashboard asks for its resources as it opens but does not wait for them: a card
whose element is not defined yet is drawn once it is. add_extra_js_url is only
the fallback for YAML-mode resources, which an integration cannot change.

The files are served from a folder named after a hash of them all. They import
each other by relative paths, so a browser never mixes two versions.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from pathlib import Path
from typing import Any

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.util.hass_dict import HassKey

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

_FRONTEND = Path(__file__).parent / "frontend"
CARDS_URL = f"/{DOMAIN}_cards"
CARDS_FILE = "intervals-cards.js"
# With any hash, or as it was before the hash was in the path.
_OURS = re.compile(rf"{CARDS_URL}/([^/?]+/)?{re.escape(CARDS_FILE)}(\?.*)?")

_URL: HassKey[str] = HassKey(f"{DOMAIN}_cards_url")
_INJECTED: HassKey[bool] = HassKey(f"{DOMAIN}_cards_injected")
_LOCK: HassKey[asyncio.Lock] = HassKey(f"{DOMAIN}_cards_lock")


def _digest() -> str:
    """Hash of every card file, so that any change gives a new address."""
    digest = hashlib.sha256()
    for path in sorted(path for path in _FRONTEND.rglob("*") if path.is_file()):
        digest.update(path.relative_to(_FRONTEND).as_posix().encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()[:8]


def _lovelace(hass: HomeAssistant) -> tuple[str | None, Any]:
    """(resource mode, resource collection) across Home Assistant versions."""
    data = hass.data.get("lovelace")
    if data is None:
        return None, None
    if isinstance(data, dict):
        return data.get("mode"), data.get("resources")
    mode = getattr(data, "resource_mode", None) or getattr(data, "mode", None)
    return mode, getattr(data, "resources", None)


async def _ours(resources: Any) -> list[dict[str, Any]]:
    """Our dashboard resources, whatever their version."""
    if not getattr(resources, "loaded", True):
        await resources.async_get_info()  # load the store, or we'd add a duplicate
    return [
        item
        for item in resources.async_items() or []
        if _OURS.fullmatch(str(item.get("url", "")))
    ]


async def _async_url(hass: HomeAssistant) -> str:
    """Serve frontend/ once and return the card file's versioned URL."""
    if (url := hass.data.get(_URL)) is None:
        folder = f"{CARDS_URL}/{await hass.async_add_executor_job(_digest)}"
        await hass.http.async_register_static_paths(
            [StaticPathConfig(folder, str(_FRONTEND), cache_headers=False)]
        )
        url = hass.data[_URL] = f"{folder}/{CARDS_FILE}"
    return url


async def _async_sync_resource(hass: HomeAssistant, url: str) -> bool:
    """Make the one dashboard resource current; False if there is no store."""
    mode, resources = _lovelace(hass)
    if mode != "storage" or resources is None:
        return False
    data = {"res_type": "module", "url": url}
    try:
        if not (ours := await _ours(resources)):
            await resources.async_create_item(data)
            return True
        if ours[0].get("url") != url:
            await resources.async_update_item(ours[0]["id"], data)
        for extra in ours[1:]:
            await resources.async_delete_item(extra["id"])
    except Exception:
        _LOGGER.warning(
            "Could not add the Intervals.icu cards as a dashboard resource",
            exc_info=True,
        )
        return False
    return True


async def async_register_cards(hass: HomeAssistant) -> None:
    """Serve the cards and have dashboards load them. Never raises."""
    async with hass.data.setdefault(_LOCK, asyncio.Lock()):
        try:
            url = await _async_url(hass)
            if await _async_sync_resource(hass, url):
                return
            if not hass.data.get(_INJECTED):
                add_extra_js_url(hass, url)
                hass.data[_INJECTED] = True
        except Exception:
            _LOGGER.warning("Could not set up the Intervals.icu cards", exc_info=True)


async def async_unregister_cards(hass: HomeAssistant) -> None:
    """Remove the dashboard resource (when the last athlete is removed)."""
    mode, resources = _lovelace(hass)
    if mode != "storage" or resources is None:
        return
    try:
        for item in await _ours(resources):
            await resources.async_delete_item(item["id"])
    except Exception:
        _LOGGER.debug("Could not remove the Intervals.icu resource", exc_info=True)
