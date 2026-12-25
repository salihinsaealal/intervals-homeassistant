"""Setup and sign-in for Intervals.icu. All it asks for is the API key."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .api import IntervalsAuthError, IntervalsClient, IntervalsError
from .const import CONF_API_KEY, CONF_ATHLETE_ID, DOMAIN, ENTRY_VERSION

SETTINGS_URL = "https://intervals.icu/settings"
SCHEMA = vol.Schema(
    {
        vol.Required(CONF_API_KEY): TextSelector(
            TextSelectorConfig(type=TextSelectorType.PASSWORD)
        )
    }
)


class IntervalsIcuConfigFlow(ConfigFlow, domain=DOMAIN):
    """Add an athlete, or give one a new API key."""

    VERSION = ENTRY_VERSION

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Add the athlete who owns the key."""
        errors: dict[str, str] = {}
        if user_input is not None:
            api_key = user_input[CONF_API_KEY].strip()
            # Athlete "0" is the owner of the key.
            athlete, errors = await self._load(api_key, "0", "invalid_auth")
            if not errors:
                athlete_id = str(athlete["id"])
                await self.async_set_unique_id(athlete_id)
                self._abort_if_unique_id_configured()
                return self.async_create_entry(
                    title=athlete.get("name") or "Intervals.icu",
                    data={CONF_ATHLETE_ID: athlete_id, CONF_API_KEY: api_key},
                )
        return self._form("user", errors)

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Start signing in again after the key was refused."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Sign in again."""
        return await self._new_key(
            "reauth_confirm", self._get_reauth_entry(), user_input
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Replace the key when the person asks to."""
        return await self._new_key(
            "reconfigure", self._get_reconfigure_entry(), user_input
        )

    async def _new_key(
        self, step: str, entry: ConfigEntry, user_input: dict[str, Any] | None
    ) -> ConfigFlowResult:
        """Save a new key if it works and can read the entry's athlete."""
        errors: dict[str, str] = {}
        if user_input is not None:
            api_key = user_input[CONF_API_KEY].strip()
            # First the key on its own, to tell a bad key from another person's.
            # A coach's key passes both.
            _, errors = await self._load(api_key, "0", "invalid_auth")
            if not errors:
                athlete_id = entry.data.get(CONF_ATHLETE_ID, "0")
                _, errors = await self._load(api_key, athlete_id, "wrong_athlete")
            if not errors:
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_API_KEY: api_key}
                )
        return self._form(step, errors)

    async def _load(
        self, api_key: str, athlete_id: str, refused: str
    ) -> tuple[dict[str, Any] | None, dict[str, str]]:
        """Return the athlete, or the form error: `refused` if the key may not."""
        client = IntervalsClient(
            async_get_clientsession(self.hass), api_key, athlete_id
        )
        try:
            athlete = await client.athlete()
        except IntervalsAuthError:
            return None, {"base": refused}
        except IntervalsError:
            return None, {"base": "cannot_connect"}
        if not athlete.get("id"):
            return None, {"base": "cannot_connect"}
        return athlete, {}

    def _form(self, step: str, errors: dict[str, str]) -> ConfigFlowResult:
        return self.async_show_form(
            step_id=step,
            data_schema=SCHEMA,
            errors=errors,
            description_placeholders={"url": SETTINGS_URL},
        )
