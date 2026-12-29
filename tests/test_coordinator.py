"""Tests for the Intervals.icu coordinator."""

import asyncio
from datetime import date, datetime, timedelta, timezone

import pytest
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import UpdateFailed
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_training.api import (
    IntervalsAuthError,
    IntervalsClient,
    IntervalsError,
    IntervalsRateLimited,
)
from custom_components.intervals_training.const import API_BASE_URL, DOMAIN
from custom_components.intervals_training.coordinator import (
    LOGGED,
    PARTS,
    PAUSED_UNTIL,
    IntervalsCoordinator,
)

from .data import ACTIVITIES, ATHLETE, EVENTS, wellness

# Friday 2026-12-25 12:00 in Kuala Lumpur.
NOW = datetime(2026, 12, 25, 4, 0, tzinfo=timezone.utc)
TODAY = date(2026, 12, 25)
MONDAY = date(2026, 12, 21)
STEP = timedelta(minutes=15)


def ago(days: int) -> date:
    return TODAY - timedelta(days=days)


def ahead(days: int) -> date:
    return TODAY + timedelta(days=days)


class FakeClient:
    """Answer from the sample data and record each call by part."""

    def __init__(self) -> None:
        self.calls: list[tuple] = []
        self.errors: dict[str, BaseException] = {}
        self.data = {
            "athlete": ATHLETE,
            "wellness": wellness(TODAY),
            "activities": ACTIVITIES,
            "events": EVENTS,
            "races": [EVENTS[3]],
        }

    async def _answer(self, part: str, *args):
        self.calls.append((part, *args))
        if part in self.errors:
            raise self.errors[part]
        return self.data[part]

    async def athlete(self):
        return await self._answer("athlete")

    async def wellness(self, oldest, newest):
        return await self._answer("wellness", oldest, newest)

    async def activities(self, oldest, newest):
        return await self._answer("activities", oldest, newest)

    async def events(self, oldest, newest, category=None):
        if category:
            return await self._answer("races", oldest, newest, category)
        return await self._answer("events", oldest, newest)

    def take(self) -> dict[str, tuple]:
        """Return the calls made since the last take, as part: arguments."""
        calls, self.calls = self.calls, []
        assert len(calls) == len({call[0] for call in calls})
        return {part: tuple(args) for part, *args in calls}


@pytest.fixture(autouse=True)
async def clock(hass, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOW)
    return freezer


@pytest.fixture
def client():
    return FakeClient()


@pytest.fixture
def coordinator(hass, client):
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    return IntervalsCoordinator(hass, entry, client)


async def refresh(coordinator, clock, after: timedelta = STEP) -> None:
    clock.tick(after)
    await coordinator.async_refresh()


async def test_first_fetch_ranges(coordinator, client):
    await coordinator.async_refresh()

    assert coordinator.last_update_success
    assert client.calls[0] == ("athlete",)
    assert client.take() == {
        "athlete": (),
        "wellness": (ago(365), ahead(14)),
        "activities": (ago(28), ahead(1)),
        "events": (MONDAY, ahead(14)),
        "races": (TODAY, ahead(365), "RACE_A,RACE_B,RACE_C"),
    }
    assert coordinator.athlete == ATHLETE
    assert coordinator.days[TODAY]["sleepSecs"] == 25920
    assert coordinator.activities == ACTIVITIES
    assert coordinator.events == EVENTS
    assert coordinator.races == [EVENTS[3]]
    assert coordinator.updated == NOW
    assert not coordinator.stale
    assert all(coordinator.part_ok(part) for part in PARTS)
    assert coordinator.update_interval == STEP


async def test_later_fetch_is_small(coordinator, client, clock):
    await coordinator.async_refresh()
    client.take()

    client.data["wellness"] = [{"id": TODAY.isoformat(), "ctl": 70.0}]
    await refresh(coordinator, clock)

    assert client.take() == {
        "wellness": (ago(14), ahead(14)),
        "activities": (ago(28), ahead(1)),
        "events": (MONDAY, ahead(14)),
    }
    assert coordinator.days[TODAY] == {"id": TODAY.isoformat(), "ctl": 70.0}
    assert ago(1) in coordinator.days
    assert ago(59) in coordinator.days
    assert coordinator.updated == NOW + STEP

    # 00:00 on Saturday in Kuala Lumpur, still Friday in UTC.
    clock.move_to(datetime(2026, 12, 25, 16, 0, tzinfo=timezone.utc))
    await coordinator.async_refresh()

    assert client.take() == {
        "athlete": (),
        "wellness": (ago(364), ahead(15)),
        "activities": (ago(27), ahead(2)),
        "events": (MONDAY, ahead(15)),
        "races": (ahead(1), ahead(366), "RACE_A,RACE_B,RACE_C"),
    }
    # The full fetch replaces everything.
    assert list(coordinator.days) == [TODAY]


@pytest.mark.parametrize("part", ["athlete", "wellness", "races"])
async def test_failed_daily_part_is_retried_every_update(
    coordinator, client, clock, part
):
    await coordinator.async_refresh()
    client.take()
    client.errors[part] = IntervalsError("boom")

    await refresh(coordinator, clock, timedelta(days=1))
    first = client.take()[part]
    await refresh(coordinator, clock)

    assert client.take()[part] == first

    del client.errors[part]
    await refresh(coordinator, clock)
    assert part in client.take()
    assert not coordinator.stale

    await refresh(coordinator, clock)
    calls = client.take()
    assert "athlete" not in calls
    assert "races" not in calls
    assert calls["wellness"] == (ago(13), ahead(15))


async def test_one_part_fails(coordinator, client, clock):
    await coordinator.async_refresh()
    client.errors["activities"] = IntervalsError("boom")
    client.data["activities"] = []
    client.data["wellness"] = [{"id": TODAY.isoformat(), "ctl": 70.0}]

    await refresh(coordinator, clock)

    assert coordinator.last_update_success
    assert coordinator.days[TODAY]["ctl"] == 70.0
    assert coordinator.activities == ACTIVITIES
    assert coordinator.stale
    assert coordinator.updated == NOW

    # The 2 hours run from the first failure, not the latest.
    await refresh(coordinator, clock, timedelta(hours=1, minutes=59))
    assert coordinator.part_ok("activities")
    await refresh(coordinator, clock, timedelta(minutes=2))
    assert not coordinator.part_ok("activities")
    assert coordinator.part_ok("wellness")
    assert coordinator.stale

    del client.errors["activities"]
    await refresh(coordinator, clock)
    assert coordinator.part_ok("activities")
    assert coordinator.activities == []
    assert not coordinator.stale


async def test_part_that_never_succeeded(coordinator, client):
    client.errors["activities"] = IntervalsError("boom")

    await coordinator.async_refresh()

    assert coordinator.last_update_success
    assert not coordinator.part_ok("activities")
    assert coordinator.part_ok("wellness")
    assert coordinator.updated is None
    assert coordinator.stale


async def test_all_fail_later_keeps_data(coordinator, client, clock):
    await coordinator.async_refresh()
    client.errors = {part: IntervalsError("boom") for part in PARTS}

    await refresh(coordinator, clock, timedelta(days=1))

    assert coordinator.last_update_success
    assert coordinator.activities == ACTIVITIES
    assert coordinator.events == EVENTS
    assert TODAY in coordinator.days


@pytest.mark.parametrize("part", PARTS)
async def test_auth_failure(coordinator, client, part):
    client.errors[part] = IntervalsAuthError("refused")

    with pytest.raises(ConfigEntryAuthFailed):
        await coordinator._async_update_data()


async def test_all_fail_first_time(coordinator, client):
    client.errors = {part: IntervalsError("boom") for part in PARTS}

    with pytest.raises(UpdateFailed):
        await coordinator._async_update_data()


async def test_rate_limited_first_time(coordinator, client):
    client.errors["athlete"] = IntervalsRateLimited(1800)

    with pytest.raises(UpdateFailed):
        await coordinator._async_update_data()

    # Nothing else is asked for once told to wait.
    assert list(client.take()) == ["athlete"]


@pytest.mark.parametrize("part", ["athlete", "activities"])
async def test_rate_limit_waits(coordinator, client, clock, part):
    await coordinator.async_refresh()
    clock.tick(timedelta(days=1))
    client.take()
    client.errors[part] = IntervalsRateLimited(1800)
    await coordinator.async_refresh()
    client.take()
    client.errors = {}

    await refresh(coordinator, clock)

    assert client.take() == {}
    assert coordinator.last_update_success
    assert coordinator.activities == ACTIVITIES
    assert coordinator.part_ok(part)

    await refresh(coordinator, clock)

    assert part in client.take()
    assert not coordinator.stale


@pytest.mark.parametrize("part", ["athlete", "events"])
@pytest.mark.parametrize("error", [KeyError("bug"), asyncio.CancelledError()])
async def test_unexpected_errors_are_raised(coordinator, client, part, error):
    client.errors[part] = error

    with pytest.raises(type(error)):
        await coordinator._async_update_data()


async def test_today_uses_athlete_zone(coordinator, client, clock):
    clock.move_to(datetime(2026, 12, 25, 17, 0, tzinfo=timezone.utc))

    await coordinator.async_refresh()

    assert coordinator.today == date(2026, 12, 26)
    assert coordinator.now.utcoffset() == timedelta(hours=8)
    assert coordinator.time_zone == "Asia/Kuala_Lumpur"


@pytest.mark.parametrize("name", ["Nowhere/Nothing", "", None])
async def test_unknown_zone_uses_home_assistants(
    hass, coordinator, client, clock, name
):
    await hass.config.async_set_time_zone("America/New_York")
    client.data["athlete"] = {**ATHLETE, "timezone": name}
    clock.move_to(datetime(2026, 12, 26, 3, 0, tzinfo=timezone.utc))

    await coordinator.async_refresh()

    assert coordinator.last_update_success
    assert coordinator.today == TODAY
    assert coordinator.now.utcoffset() == timedelta(hours=-5)
    assert coordinator.time_zone == "America/New_York"


async def test_long_pause_counts_as_failing(coordinator, client, clock):
    await coordinator.async_refresh()
    client.take()
    client.errors["wellness"] = IntervalsRateLimited(36000)
    await refresh(coordinator, clock)
    client.take()
    client.errors = {}

    # Activities worked last time; they start failing at the first skipped update.
    await refresh(coordinator, clock)
    assert coordinator.stale
    await refresh(coordinator, clock, timedelta(hours=1, minutes=59))
    assert coordinator.part_ok("activities")
    assert coordinator.part_ok("events")
    # Wellness has been failing since the update before.
    assert not coordinator.part_ok("wellness")

    await refresh(coordinator, clock, timedelta(minutes=2))
    assert not coordinator.part_ok("activities")
    assert not coordinator.part_ok("events")
    # Already fetched today, so not due and not failing.
    assert coordinator.part_ok("athlete")
    assert coordinator.part_ok("races")
    assert client.take() == {}

    await refresh(coordinator, clock, timedelta(hours=8))
    assert set(client.take()) == {"wellness", "activities", "events"}
    assert all(coordinator.part_ok(part) for part in PARTS)
    assert not coordinator.stale


async def test_daily_parts_fail_when_due_during_a_pause(coordinator, client, clock):
    await coordinator.async_refresh()
    client.take()
    client.errors["activities"] = IntervalsRateLimited(2 * 86400)
    await refresh(coordinator, clock)
    client.take()
    client.errors = {}

    await refresh(coordinator, clock, timedelta(days=1))
    assert coordinator.part_ok("athlete")
    assert coordinator.part_ok("races")
    await refresh(coordinator, clock, timedelta(hours=2, minutes=1))

    assert not coordinator.part_ok("athlete")
    assert not coordinator.part_ok("races")
    assert client.take() == {}

    await refresh(coordinator, clock, timedelta(days=1))
    assert set(client.take()) == set(PARTS)
    assert not coordinator.stale


async def test_rate_limited_athlete_fails_the_uncalled_parts(
    coordinator, client, clock
):
    await coordinator.async_refresh()
    client.take()
    client.errors["athlete"] = IntervalsRateLimited(36000)

    await refresh(coordinator, clock, timedelta(days=1))

    assert list(client.take()) == ["athlete"]
    assert coordinator.stale
    client.errors = {}
    # No update in between: the parts have been failing since the request above.
    clock.tick(timedelta(hours=1, minutes=59))
    assert all(coordinator.part_ok(part) for part in PARTS)
    clock.tick(timedelta(minutes=2))
    assert not any(coordinator.part_ok(part) for part in PARTS)

    await refresh(coordinator, clock, timedelta(hours=8))
    assert set(client.take()) == set(PARTS)
    assert all(coordinator.part_ok(part) for part in PARTS)
    assert not coordinator.stale


async def test_pause_outlives_the_coordinator(hass, coordinator, client, clock):
    client.errors["athlete"] = IntervalsRateLimited(1800)
    with pytest.raises(UpdateFailed):
        await coordinator._async_update_data()
    client.take()
    client.errors = {}

    # Home Assistant retries setup with a new coordinator each time.
    retry = IntervalsCoordinator(hass, coordinator.config_entry, client)
    clock.tick(timedelta(minutes=29))
    with pytest.raises(UpdateFailed):
        await retry._async_update_data()
    assert client.take() == {}

    other = MockConfigEntry(domain=DOMAIN)
    other.add_to_hass(hass)
    await IntervalsCoordinator(hass, other, client)._async_update_data()
    assert set(client.take()) == set(PARTS)

    clock.tick(timedelta(minutes=1))
    await retry._async_update_data()
    assert set(client.take()) == set(PARTS)
    assert coordinator.config_entry.entry_id not in hass.data[PAUSED_UNTIL]


async def test_removing_the_entry_forgets_what_was_kept(hass, coordinator, client):
    client.errors["athlete"] = IntervalsRateLimited(1800)
    await coordinator.async_refresh()
    entry_id = coordinator.config_entry.entry_id
    assert entry_id in hass.data[PAUSED_UNTIL]
    assert entry_id in hass.data[LOGGED]

    await hass.config_entries.async_remove(entry_id)

    assert entry_id not in hass.data[PAUSED_UNTIL]
    assert entry_id not in hass.data[LOGGED]


@pytest.mark.parametrize(("seconds", "calls"), [(890, False), (899, True)])
async def test_pause_allows_an_early_update(coordinator, client, clock, seconds, calls):
    await coordinator.async_refresh()
    client.take()
    client.errors["activities"] = IntervalsRateLimited(900)
    await refresh(coordinator, clock)
    client.take()
    client.errors = {}

    await refresh(coordinator, clock, timedelta(seconds=seconds))

    assert bool(client.take()) is calls


@pytest.mark.parametrize(("first", "second"), [(3600, 1800), (1800, 3600)])
async def test_later_pause_end_wins(coordinator, client, clock, first, second):
    await coordinator.async_refresh()
    client.take()
    client.errors["wellness"] = IntervalsRateLimited(first)
    client.errors["activities"] = IntervalsRateLimited(second)
    await refresh(coordinator, clock)
    client.take()
    client.errors = {}

    await refresh(coordinator, clock, timedelta(minutes=45))
    assert client.take() == {}

    await refresh(coordinator, clock)
    assert client.take()


async def test_wellness_rows_without_a_date_are_skipped(coordinator, client, caplog):
    good = {"id": TODAY.isoformat(), "ctl": 70.0}
    client.data["wellness"] = [
        {"ctl": 111.5},
        {"id": None, "ctl": 111.5},
        {"id": "secret-row", "ctl": 111.5},
        {"id": 5, "ctl": 111.5},
        good,
    ]
    caplog.set_level("DEBUG")

    await coordinator.async_refresh()

    assert coordinator.last_update_success
    assert coordinator.days == {TODAY: good}
    assert coordinator.activities == ACTIVITIES
    assert coordinator.part_ok("wellness")
    assert "Skipped a wellness row" in caplog.text
    assert "secret-row" not in caplog.text
    assert "111.5" not in caplog.text


@pytest.mark.parametrize("part", ["activities", "events", "races"])
async def test_items_without_a_date_are_dropped(coordinator, client, caplog, part):
    good = client.data[part]
    client.data[part] = [
        {"id": "secret-1", "source": "STRAVA"},
        {"id": "secret-2", "start_date_local": None},
        {"id": "secret-3", "start_date_local": "soon"},
        {"id": "secret-4", "start_date_local": "2026-12-24Tnoon"},
        {"id": "secret-5", "start_date_local": 20261224},
        None,
        *good,
    ]
    caplog.set_level("DEBUG")

    await coordinator.async_refresh()

    assert coordinator.last_update_success
    assert getattr(coordinator, part) == good
    assert coordinator.part_ok(part)
    assert "without a valid date" in caplog.text
    assert "secret" not in caplog.text


@pytest.mark.parametrize("part", ["athlete", "races"])
async def test_a_failing_daily_part_is_not_an_outage(coordinator, client, clock, part):
    client.errors[part] = IntervalsError("boom")

    await coordinator.async_refresh()
    assert not coordinator.stale
    await refresh(coordinator, clock, timedelta(hours=3))

    assert not coordinator.stale
    assert not coordinator.part_ok(part)
    assert coordinator.updated == NOW + timedelta(hours=3)


@pytest.mark.parametrize("part", ["wellness", "activities", "events"])
async def test_a_failing_quarter_hour_part_is_an_outage(coordinator, client, part):
    client.errors[part] = IntervalsError("boom")

    await coordinator.async_refresh()

    assert coordinator.stale


def logged(caplog) -> list[tuple[str, str]]:
    """What the integration logged at info or above, since the last call."""
    found = [
        (record.levelname, record.getMessage())
        for record in caplog.records
        if record.name.startswith("custom_components.intervals_training")
        and record.levelname != "DEBUG"
    ]
    caplog.clear()
    return found


async def test_a_failing_part_is_logged_once(coordinator, client, clock, caplog):
    caplog.set_level("DEBUG")
    await coordinator.async_refresh()
    assert logged(caplog) == []

    client.errors["activities"] = IntervalsError("activities: HTTP 500")
    await refresh(coordinator, clock)
    assert logged(caplog) == [
        ("WARNING", "Could not fetch activities: activities: HTTP 500")
    ]

    client.errors["activities"] = IntervalsError("activities: timed out")
    await refresh(coordinator, clock)
    await refresh(coordinator, clock, timedelta(hours=3))
    assert logged(caplog) == []

    client.errors.clear()
    await refresh(coordinator, clock)
    assert logged(caplog) == [("INFO", "Fetching activities works again")]
    await refresh(coordinator, clock)
    assert logged(caplog) == []


async def test_a_pause_is_logged_once(coordinator, client, clock, caplog):
    await coordinator.async_refresh()
    caplog.set_level("DEBUG")
    client.errors["wellness"] = IntervalsRateLimited(3600)
    await refresh(coordinator, clock)
    assert [level for level, _ in logged(caplog)] == ["WARNING"]

    client.errors.clear()
    await refresh(coordinator, clock)
    waiting = logged(caplog)
    assert [level for level, _ in waiting] == ["WARNING"] * 2
    assert "activities" in waiting[0][1]
    assert "events" in waiting[1][1]
    await refresh(coordinator, clock)
    assert logged(caplog) == []

    await refresh(coordinator, clock, timedelta(hours=1))
    assert [level for level, _ in logged(caplog)] == ["INFO"] * 3


async def test_setup_retries_do_not_repeat_the_log(hass, coordinator, client, caplog):
    client.errors = {part: IntervalsError("boom") for part in PARTS}
    caplog.set_level("DEBUG")
    with pytest.raises(UpdateFailed):
        await coordinator._async_update_data()
    assert [level for level, _ in logged(caplog)] == ["WARNING"] * len(PARTS)

    # Home Assistant retries setup with a new coordinator each time.
    entry = coordinator.config_entry
    with pytest.raises(UpdateFailed):
        await IntervalsCoordinator(hass, entry, client)._async_update_data()
    assert logged(caplog) == []

    client.errors = {}
    await IntervalsCoordinator(hass, entry, client)._async_update_data()
    assert [level for level, _ in logged(caplog)] == ["INFO"] * len(PARTS)


async def test_the_log_names_nobody(hass, coordinator, aioclient_mock, caplog):
    base = f"{API_BASE_URL}/athlete/i000001"
    aioclient_mock.get(base, json=ATHLETE)
    aioclient_mock.get(f"{base}/wellness", status=500)
    aioclient_mock.get(f"{base}/activities", exc=TimeoutError(base))
    aioclient_mock.get(f"{base}/events", text="<html>not-a-real-key</html>")
    coordinator.client = IntervalsClient(
        async_get_clientsession(hass), "not-a-real-key", "i000001"
    )
    caplog.set_level("INFO")

    await coordinator.async_refresh()

    lines = [text for _, text in logged(caplog)]
    assert len(lines) == 4
    for private in ("i000001", "not-a-real-key", "http"):
        assert not [line for line in lines if private in line]
