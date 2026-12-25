"""Tests for setup and sign-in, through Home Assistant's flow manager."""

from base64 import b64encode
from unittest.mock import patch

import pytest
from homeassistant.config_entries import SOURCE_USER
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_icu.const import API_BASE_URL, DOMAIN

from .data import ATHLETE

OWN_URL = f"{API_BASE_URL}/athlete/0"
STORED_URL = f"{API_BASE_URL}/athlete/i000001"
SETTINGS_URL = "https://intervals.icu/settings"
# Replies that are no fault of the key, the last two without an athlete id.
CONNECTION_FAILURES = [
    {"exc": TimeoutError()},
    {"status": 500},
    {"status": 429},
    {"json": {}},
    {"json": {"name": "Sam Sample"}},
]


@pytest.fixture(autouse=True)
def mock_setup():
    """Keep a created or reloaded entry from fetching anything."""
    with patch(
        "custom_components.intervals_icu.async_setup_entry", return_value=True
    ) as mock:
        yield mock


def basic(api_key: str) -> str:
    return "Basic " + b64encode(f"API_KEY:{api_key}".encode()).decode()


def requests(aioclient_mock) -> list[tuple[str, str]]:
    """Each request made, as (URL, authorisation)."""
    return [
        (str(url), headers["Authorization"])
        for _, url, _, headers in aioclient_mock.mock_calls
    ]


def old_entry(hass, **kwargs) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=2,
        title="Sam Sample",
        data={"athlete_id": "i000001", "api_key": "old-key"},
        unique_id="i000001",
        **kwargs,
    )
    entry.add_to_hass(hass)
    return entry


async def submit(hass, result, api_key: str = "new-key"):
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"api_key": api_key}
    )
    await hass.async_block_till_done()
    return result


async def start_user(hass):
    return await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )


async def start(hass, entry, source: str):
    if source == "reauth":
        return await entry.start_reauth_flow(hass)
    return await entry.start_reconfigure_flow(hass)


def fields(result) -> list[str]:
    return [str(key) for key in result["data_schema"].schema]


async def test_setup_asks_only_for_the_key(hass, aioclient_mock):
    aioclient_mock.get(OWN_URL, json=ATHLETE)

    form = await start_user(hass)

    assert form["type"] is FlowResultType.FORM
    assert fields(form) == ["api_key"]
    assert form["description_placeholders"] == {"url": SETTINGS_URL}

    result = await submit(hass, form)

    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Sam Sample"
    assert result["data"] == {"athlete_id": "i000001", "api_key": "new-key"}
    assert result["result"].unique_id == "i000001"
    assert result["result"].version == 2
    assert requests(aioclient_mock) == [(OWN_URL, basic("new-key"))]


async def test_setup_athlete_without_a_name(hass, aioclient_mock):
    aioclient_mock.get(OWN_URL, json={**ATHLETE, "name": None})

    result = await submit(hass, await start_user(hass))

    assert result["title"] == "Intervals.icu"


@pytest.mark.parametrize(
    ("response", "error"),
    [({"status": 401}, "invalid_auth"), ({"status": 403}, "invalid_auth")]
    + [(failure, "cannot_connect") for failure in CONNECTION_FAILURES],
)
async def test_setup_errors(hass, aioclient_mock, response, error):
    aioclient_mock.get(OWN_URL, **response)

    result = await submit(hass, await start_user(hass))

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": error}
    assert result["description_placeholders"] == {"url": SETTINGS_URL}
    assert not hass.config_entries.async_entries(DOMAIN)

    aioclient_mock.clear_requests()
    aioclient_mock.get(OWN_URL, json=ATHLETE)
    assert (await submit(hass, result))["type"] is FlowResultType.CREATE_ENTRY


async def test_unexpected_error_is_not_a_bad_key(hass, aioclient_mock):
    aioclient_mock.get(OWN_URL, exc=RuntimeError("bug"))
    form = await start_user(hass)

    with pytest.raises(RuntimeError):
        await submit(hass, form)


async def test_same_athlete_twice(hass, aioclient_mock):
    entry = old_entry(hass)
    aioclient_mock.get(OWN_URL, json=ATHLETE)

    result = await submit(hass, await start_user(hass))

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    assert entry.data["api_key"] == "old-key"


@pytest.mark.parametrize("source", ["reauth", "reconfigure"])
async def test_new_key(hass, aioclient_mock, mock_setup, source):
    entry = old_entry(hass)
    # A coach's key: its own athlete differs, but it can read the stored one.
    aioclient_mock.get(OWN_URL, json={**ATHLETE, "id": "i000002"})
    aioclient_mock.get(STORED_URL, json=ATHLETE)
    form = await start(hass, entry, source)
    assert fields(form) == ["api_key"]
    assert form["description_placeholders"]["url"] == SETTINGS_URL

    result = await submit(hass, form)

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == f"{source}_successful"
    assert entry.data == {"athlete_id": "i000001", "api_key": "new-key"}
    assert (entry.title, entry.unique_id) == ("Sam Sample", "i000001")
    assert requests(aioclient_mock) == [
        (OWN_URL, basic("new-key")),
        (STORED_URL, basic("new-key")),
    ]
    mock_setup.assert_called_once()  # reloaded


@pytest.mark.parametrize("source", ["reauth", "reconfigure"])
@pytest.mark.parametrize(
    ("own", "stored", "error"),
    [
        ({"status": 401}, {"json": ATHLETE}, "invalid_auth"),
        ({"json": ATHLETE}, {"status": 403}, "wrong_athlete"),
    ]
    + [
        (failure, {"json": ATHLETE}, "cannot_connect")
        for failure in CONNECTION_FAILURES
    ]
    + [
        ({"json": ATHLETE}, failure, "cannot_connect")
        for failure in CONNECTION_FAILURES
    ],
)
async def test_new_key_refused(
    hass, aioclient_mock, mock_setup, source, own, stored, error
):
    entry = old_entry(hass)
    aioclient_mock.get(OWN_URL, **own)
    aioclient_mock.get(STORED_URL, **stored)

    result = await submit(hass, await start(hass, entry, source))

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": error}
    assert result["description_placeholders"]["url"] == SETTINGS_URL
    assert entry.data["api_key"] == "old-key"
    mock_setup.assert_not_called()


async def test_setup_strips_spaces_from_the_key(hass, aioclient_mock):
    aioclient_mock.get(OWN_URL, json=ATHLETE)

    result = await submit(hass, await start_user(hass), " new-key\n")

    assert result["data"]["api_key"] == "new-key"
    assert requests(aioclient_mock) == [(OWN_URL, basic("new-key"))]


@pytest.mark.parametrize("source", ["reauth", "reconfigure"])
async def test_new_key_strips_spaces(hass, aioclient_mock, source):
    entry = old_entry(hass)
    aioclient_mock.get(OWN_URL, json=ATHLETE)
    aioclient_mock.get(STORED_URL, json=ATHLETE)

    result = await submit(hass, await start(hass, entry, source), "\tnew-key ")

    assert result["reason"] == f"{source}_successful"
    assert entry.data["api_key"] == "new-key"
    assert {key for _, key in requests(aioclient_mock)} == {basic("new-key")}
