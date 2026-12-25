"""Fetch each kind of Intervals.icu data separately and keep the last good values."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Coroutine
from datetime import date, datetime, timedelta, tzinfo
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util
from homeassistant.util.hass_dict import HassKey

from .api import (
    IntervalsAuthError,
    IntervalsClient,
    IntervalsError,
    IntervalsRateLimited,
)
from .const import DOMAIN, RACE_CATEGORIES, UPDATE_INTERVAL
from .models import Days, day_of

_LOGGER = logging.getLogger(__name__)

PARTS = ("athlete", "wellness", "activities", "events", "races")
LIVE_PARTS = ("wellness", "activities", "events")  # due at every update
DAILY_PARTS = ("athlete", "races")
KEEP_FOR = timedelta(hours=2)
# A refresh can fire slightly early, and must not then wait a whole interval more.
PAUSE_TOLERANCE = timedelta(seconds=5)
# Rate-limit deadline by entry id. Kept in hass.data because a failed setup is
# retried with a new coordinator.
PAUSED_UNTIL: HassKey[dict[str, datetime]] = HassKey(f"{DOMAIN}_paused_until")
# The parts logged as failing, by entry id. Kept there too, so that setup retries
# do not log the same outage again.
LOGGED: HassKey[dict[str, set[str]]] = HassKey(f"{DOMAIN}_logged_failures")

type IntervalsConfigEntry = ConfigEntry[IntervalsCoordinator]


def forget_pause(hass: HomeAssistant, entry_id: str) -> None:
    """Drop an entry's rate-limit pause."""
    hass.data.get(PAUSED_UNTIL, {}).pop(entry_id, None)


def forget(hass: HomeAssistant, entry_id: str) -> None:
    """Drop all that is kept for an entry that was removed."""
    forget_pause(hass, entry_id)
    hass.data.get(LOGGED, {}).pop(entry_id, None)


def _by_date(rows: list[dict[str, Any]]) -> Days:
    """Key wellness rows by their date, leaving out any without one."""
    days: Days = {}
    for row in rows:
        try:
            day = date.fromisoformat(row["id"])
        except (KeyError, TypeError, ValueError):
            _LOGGER.debug("Skipped a wellness row without a valid date")
            continue
        days[day] = row
    return days


def _dated(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Activities or events, leaving out any without a valid date."""
    dated = []
    for item in items:
        try:
            day_of(item)
            datetime.fromisoformat(item["start_date_local"])
        except (KeyError, TypeError, ValueError):
            _LOGGER.debug("Skipped an activity or event without a valid date")
            continue
        dated.append(item)
    return dated


class IntervalsCoordinator(DataUpdateCoordinator[None]):
    """One athlete's data, read from the attributes rather than `data`.

    The athlete, races and a year of wellness are fetched once per athlete-local
    day; recent wellness, activities and events at every update.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        entry: IntervalsConfigEntry,
        client: IntervalsClient,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=UPDATE_INTERVAL,
        )
        self.client = client
        self.version = ""  # of the integration, set at setup
        self.athlete: dict[str, Any] = {}
        self.days: Days = {}
        self.activities: list[dict[str, Any]] = []
        self.events: list[dict[str, Any]] = []
        self.races: list[dict[str, Any]] = []
        self._zone: tzinfo | None = None  # None means Home Assistant's
        self._succeeded: dict[str, datetime] = {}  # last success of each part
        self._failed_since: dict[str, datetime] = {}  # first failure since then
        self._fetched_on: dict[str, date] = {}  # athlete-local day of daily parts
        self._key_refused = False

    @property
    def now(self) -> datetime:
        """The time where the athlete is."""
        return dt_util.now(self._zone)

    @property
    def today(self) -> date:
        """The date where the athlete is."""
        return self.now.date()

    @property
    def time_zone(self) -> str:
        """The IANA name of the zone that `now` and `today` are in."""
        if self._zone is None:
            return self.hass.config.time_zone
        return self.athlete["timezone"]

    def part_ok(self, part: str) -> bool:
        """Whether a part's data is current enough to show."""
        # Updates stop once the key is refused, so old values would freeze.
        if self._key_refused or part not in self._succeeded:
            return False
        since = self._failed_since.get(part)
        return since is None or dt_util.utcnow() - since < KEEP_FOR

    @property
    def updated(self) -> datetime | None:
        """When the oldest of the data fetched at every update was fetched."""
        times = [self._succeeded.get(part) for part in LIVE_PARTS]
        return None if None in times else min(times)

    @property
    def stale(self) -> bool:
        """Whether the key is refused or fetching a live part failed last time.

        The daily parts do not count: one that fails is no outage.
        """
        return self._key_refused or any(
            part in self._failed_since for part in LIVE_PARTS
        )

    async def _async_update_data(self) -> None:
        """Fetch what is due, unless Intervals.icu has told us to wait."""
        if self._paused():
            self._skip_due()
        else:
            await self._fetch_due()
        if not self._succeeded:
            raise UpdateFailed("Nothing could be loaded from Intervals.icu")

    def _paused(self) -> bool:
        """Whether we are still waiting; a pause that has passed is removed."""
        entry_id = self.config_entry.entry_id
        until = self.hass.data.get(PAUSED_UNTIL, {}).get(entry_id)
        if until is None:
            return False
        if dt_util.utcnow() < until - PAUSE_TOLERANCE:
            return True
        forget_pause(self.hass, entry_id)
        return False

    def _pause(self, until: datetime) -> None:
        pauses = self.hass.data.setdefault(PAUSED_UNTIL, {})
        entry_id = self.config_entry.entry_id
        pauses[entry_id] = max(until, pauses.get(entry_id, until))

    def _due(self) -> list[str]:
        """The parts to ask for now."""
        today = self.today
        return [
            part
            for part in PARTS
            if part not in DAILY_PARTS or self._fetched_on.get(part) != today
        ]

    def _skip_due(self) -> None:
        """Count the due parts as failing: a pause stops us asking for them."""
        for part in self._due():
            self._failed(part, "Intervals.icu asked us to wait")

    @property
    def _logged(self) -> set[str]:
        """The parts we have logged as failing."""
        logged = self.hass.data.setdefault(LOGGED, {})
        return logged.setdefault(self.config_entry.entry_id, set())

    def _failed(self, part: str, reason: object) -> None:
        """Note that a part failed, and log it if it worked before."""
        self._failed_since.setdefault(part, dt_util.utcnow())
        if part not in self._logged:
            self._logged.add(part)
            _LOGGER.warning("Could not fetch %s: %s", part, reason)

    def _worked(self, part: str) -> None:
        """Note that a part was fetched, and log it if it failed before."""
        self._succeeded[part] = dt_util.utcnow()
        self._failed_since.pop(part, None)
        if part in self._logged:
            self._logged.remove(part)
            _LOGGER.info("Fetching %s works again", part)

    async def _fetch_due(self) -> None:
        # The athlete comes first: its time zone sets the date ranges.
        if "athlete" in self._due():
            got = await self._fetch({"athlete": self.client.athlete()})
            if "athlete" in got:
                await self._set_athlete(got["athlete"])
            if self._paused():
                self._skip_due()
                return

        due = self._due()  # again: the athlete's zone can change the day
        today = self.today
        all_wellness = self._fetched_on.get("wellness") != today
        monday = today - timedelta(days=today.weekday())
        ahead = today + timedelta(days=14)
        calls = {
            "wellness": self.client.wellness(
                today - timedelta(days=365 if all_wellness else 14), ahead
            ),
            # Up to tomorrow, as a bare date may be read as its midnight.
            "activities": self.client.activities(
                today - timedelta(days=28), today + timedelta(days=1)
            ),
            "events": self.client.events(monday, ahead),
        }
        if "races" in due:
            calls["races"] = self.client.events(
                today, today + timedelta(days=365), RACE_CATEGORIES
            )
        got = await self._fetch(calls)

        if "wellness" in got:
            rows = _by_date(got["wellness"])
            if all_wellness:
                self.days = rows
                self._fetched_on["wellness"] = today
            else:
                self.days.update(rows)
        if "activities" in got:
            self.activities = _dated(got["activities"])
        if "events" in got:
            self.events = _dated(got["events"])
        if "races" in got:
            self.races = _dated(got["races"])
            self._fetched_on["races"] = today

    async def _set_athlete(self, athlete: dict[str, Any]) -> None:
        name = athlete.get("timezone")
        zone = await dt_util.async_get_time_zone(name) if name else None
        # Together, as `time_zone` reads both.
        self.athlete, self._zone = athlete, zone
        self._fetched_on["athlete"] = self.today

    async def _fetch(self, calls: dict[str, Coroutine]) -> dict[str, Any]:
        """Run the calls together and return the results of those that worked."""
        results = dict(
            zip(
                calls,
                await asyncio.gather(*calls.values(), return_exceptions=True),
                strict=True,
            )
        )
        # Only IntervalsError counts as a failed part; anything else is a bug
        # or a cancellation.
        for result in results.values():
            if isinstance(result, BaseException) and not isinstance(
                result, IntervalsError
            ):
                raise result
        if any(isinstance(r, IntervalsAuthError) for r in results.values()):
            # Only signing in clears this: the reload makes a new coordinator.
            self._key_refused = True
            raise ConfigEntryAuthFailed("Intervals.icu refused the API key")

        got = {}
        for part, result in results.items():
            if not isinstance(result, IntervalsError):
                got[part] = result
                self._worked(part)
                continue
            self._failed(part, result)
            if isinstance(result, IntervalsRateLimited):
                self._pause(dt_util.utcnow() + timedelta(seconds=result.retry_after))
        return got
