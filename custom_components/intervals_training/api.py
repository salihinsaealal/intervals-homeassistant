"""Read-only client for the Intervals.icu API: HTTP and errors only."""

from __future__ import annotations

from base64 import b64encode
from datetime import date
from typing import Any

import aiohttp

from .const import (
    ACTIVITY_FIELDS,
    API_BASE_URL,
    DEFAULT_RETRY_AFTER,
    REQUEST_TIMEOUT,
    WELLNESS_FIELDS,
)


class IntervalsError(Exception):
    """A request to Intervals.icu failed."""


class IntervalsAuthError(IntervalsError):
    """The API key was refused."""


class IntervalsRateLimited(IntervalsError):
    """Too many requests."""

    def __init__(self, retry_after: int) -> None:
        super().__init__(f"Rate limited by Intervals.icu for {retry_after} seconds")
        self.retry_after = retry_after


class IntervalsClient:
    """Fetch one athlete's data."""

    def __init__(
        self, session: aiohttp.ClientSession, api_key: str, athlete_id: str = "0"
    ) -> None:
        self._session = session
        token = b64encode(f"API_KEY:{api_key}".encode()).decode()
        self._headers = {"Authorization": f"Basic {token}"}
        self._athlete_url = f"{API_BASE_URL}/athlete/{athlete_id}"

    async def athlete(self) -> dict[str, Any]:
        """Return the athlete's profile and sport settings."""
        return await self._get("", dict)

    async def wellness(self, oldest: date, newest: date) -> list[dict[str, Any]]:
        """Return the daily wellness rows between two dates."""
        return await self._get(
            "/wellness", list, **_range(oldest, newest), fields=WELLNESS_FIELDS
        )

    async def activities(self, oldest: date, newest: date) -> list[dict[str, Any]]:
        """Return the activities between two dates."""
        return await self._get(
            "/activities", list, **_range(oldest, newest), fields=ACTIVITY_FIELDS
        )

    async def events(
        self, oldest: date, newest: date, category: str | None = None
    ) -> list[dict[str, Any]]:
        """Return calendar events, optionally only some categories (comma separated)."""
        params = _range(oldest, newest)
        if category:
            params["category"] = category
        return await self._get("/events", list, **params)

    async def _get(self, path: str, kind: type, **params: str) -> Any:
        # Errors name the path only, and drop their cause: it can carry the athlete id.
        name = path.lstrip("/") or "athlete"
        try:
            async with self._session.get(
                self._athlete_url + path,
                params=params,
                headers=self._headers,
                timeout=aiohttp.ClientTimeout(total=REQUEST_TIMEOUT),
            ) as response:
                if response.status in (401, 403):
                    raise IntervalsAuthError("Intervals.icu refused the API key")
                if response.status == 429:
                    raise IntervalsRateLimited(
                        _retry_after(response.headers.get("Retry-After"))
                    )
                if response.status >= 400:
                    raise IntervalsError(f"{name}: HTTP {response.status}")
                data = await response.json(content_type=None)
        except TimeoutError:
            raise IntervalsError(f"{name}: timed out") from None
        except aiohttp.ClientError as err:
            raise IntervalsError(f"{name}: {type(err).__name__}") from None
        except ValueError:
            raise IntervalsError(f"{name}: response was not JSON") from None
        if data is None:
            raise IntervalsError(f"{name}: empty response")
        if not isinstance(data, kind):
            raise IntervalsError(f"{name}: unexpected response")
        return data


def _range(oldest: date, newest: date) -> dict[str, str]:
    return {"oldest": oldest.isoformat(), "newest": newest.isoformat()}


def _retry_after(header: str | None) -> int:
    try:
        seconds = int(header)
    except (TypeError, ValueError):
        return DEFAULT_RETRY_AFTER
    return seconds if seconds > 0 else DEFAULT_RETRY_AFTER
