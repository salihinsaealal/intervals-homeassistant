"""Tests for the Intervals.icu API client."""

import json
from datetime import date

import aiohttp
import pytest
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from custom_components.intervals_training.api import (
    IntervalsAuthError,
    IntervalsClient,
    IntervalsError,
    IntervalsRateLimited,
)

KEY = "invented-key-123"
ATHLETE = "https://intervals.icu/api/v1/athlete/0"
OLDEST = date(2026, 12, 1)
NEWEST = date(2026, 12, 25)
FAILURES = [
    {"status": 401},
    {"status": 403},
    {"status": 429},
    {"status": 500},
    {"exc": TimeoutError(KEY)},
    {"exc": aiohttp.ClientError(KEY)},
    {"text": f"<html>{KEY}</html>"},
    {"text": "null"},
]


@pytest.fixture
async def client(hass, aioclient_mock):  # the mock must exist before the session
    return IntervalsClient(async_get_clientsession(hass), KEY)


async def test_wellness_request(client, aioclient_mock):
    aioclient_mock.get(f"{ATHLETE}/wellness", json=[{"id": "2026-12-25"}])

    assert await client.wellness(OLDEST, NEWEST) == [{"id": "2026-12-25"}]

    method, url, _, headers = aioclient_mock.mock_calls[0]
    assert method == "GET"
    assert url.path == "/api/v1/athlete/0/wellness"
    assert url.query["oldest"] == "2026-12-01"
    assert url.query["newest"] == "2026-12-25"
    assert url.query["fields"].split(",")[:6] == [
        "id",
        "ctl",
        "atl",
        "rampRate",
        "ctlLoad",
        "sportInfo",
    ]
    assert not {"menstrualPhase", "injury", "comments"} & set(
        url.query["fields"].split(",")
    )
    # base64 of "API_KEY:invented-key-123"
    assert headers["Authorization"] == "Basic QVBJX0tFWTppbnZlbnRlZC1rZXktMTIz"


async def test_athlete_request_uses_the_athlete_id(hass, aioclient_mock):
    aioclient_mock.get("https://intervals.icu/api/v1/athlete/i999", json={"name": "A"})

    client = IntervalsClient(async_get_clientsession(hass), KEY, "i999")

    assert await client.athlete() == {"name": "A"}


async def test_activities_request(client, aioclient_mock):
    aioclient_mock.get(f"{ATHLETE}/activities", json=[])

    assert await client.activities(OLDEST, NEWEST) == []

    query = aioclient_mock.mock_calls[0][1].query
    assert query["oldest"] == "2026-12-01"
    assert query["newest"] == "2026-12-25"
    assert query["fields"] == (
        "id,start_date_local,start_date,type,name,source,distance,moving_time,"
        "total_elevation_gain,icu_training_load,average_heartrate,icu_average_watts,calories,icu_rpe,feel,"
        "icu_intensity,icu_zone_times,icu_hr_zone_times,paired_event_id"
    )


@pytest.mark.parametrize("category", [None, "RACE_A,RACE_B,RACE_C"])
async def test_events_request(client, aioclient_mock, category):
    aioclient_mock.get(f"{ATHLETE}/events", json=[])

    assert await client.events(OLDEST, NEWEST, category) == []

    query = aioclient_mock.mock_calls[0][1].query
    assert query["oldest"] == "2026-12-01"
    assert query["newest"] == "2026-12-25"
    assert query.get("category") == category


@pytest.mark.parametrize("status", [401, 403])
async def test_auth_errors(client, aioclient_mock, status):
    aioclient_mock.get(ATHLETE, status=status)

    with pytest.raises(IntervalsAuthError):
        await client.athlete()


@pytest.mark.parametrize(
    ("headers", "seconds"),
    [
        ({"Retry-After": "370"}, 370),
        ({}, 900),
        ({"Retry-After": "soon"}, 900),
        ({"Retry-After": "0"}, 900),
        ({"Retry-After": "-5"}, 900),
    ],
)
async def test_rate_limited(client, aioclient_mock, headers, seconds):
    aioclient_mock.get(ATHLETE, status=429, headers=headers)

    with pytest.raises(IntervalsRateLimited) as err:
        await client.athlete()

    assert err.value.retry_after == seconds


@pytest.mark.parametrize(
    "failure",
    [
        {"status": 500},
        {"exc": TimeoutError()},
        {"exc": aiohttp.ClientError()},
        {"text": "<html>down</html>"},
        {"text": "null"},  # what aiohttp gives for an empty body
    ],
)
async def test_server_and_network_errors(client, aioclient_mock, failure):
    aioclient_mock.get(ATHLETE, **failure)

    with pytest.raises(IntervalsError) as err:
        await client.athlete()

    assert not isinstance(err.value, IntervalsAuthError)


@pytest.mark.parametrize("failure", FAILURES)
async def test_key_never_in_error_text(client, aioclient_mock, failure):
    aioclient_mock.get(ATHLETE, **failure)

    with pytest.raises(IntervalsError) as err:
        await client.athlete()

    assert KEY not in str(err.value)
    assert KEY not in repr(err.value)
    assert err.value.__suppress_context__ or err.value.__context__ is None


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("athlete", "", []),
        ("athlete", "", "text"),
        ("wellness", "/wellness", {"error": "no"}),
        ("activities", "/activities", {}),
        ("events", "/events", 5),
    ],
)
async def test_wrong_json_type(client, aioclient_mock, method, path, body):
    aioclient_mock.get(f"{ATHLETE}{path}", text=json.dumps(body))
    args = () if method == "athlete" else (OLDEST, NEWEST)

    with pytest.raises(IntervalsError):
        await getattr(client, method)(*args)


@pytest.mark.parametrize(
    "failure",
    [
        {"status": 401},
        {"status": 429},
        {"status": 500},
        {"exc": TimeoutError("/athlete/i999")},
        {"exc": aiohttp.ClientError("/athlete/i999")},
        {"text": "<html>i999</html>"},
        {"text": '"i999"'},
    ],
)
async def test_athlete_id_never_in_error_text(hass, aioclient_mock, failure):
    aioclient_mock.get("https://intervals.icu/api/v1/athlete/i999", **failure)
    client = IntervalsClient(async_get_clientsession(hass), KEY, "i999")

    with pytest.raises(IntervalsError) as err:
        await client.athlete()

    assert "i999" not in str(err.value)
    assert "i999" not in repr(err.value)
    assert err.value.__suppress_context__ or err.value.__context__ is None
