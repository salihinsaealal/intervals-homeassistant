"""Shared fixtures."""

from unittest.mock import patch

import pytest
from pytest_homeassistant_custom_component.common import MockModule, mock_integration

from .test_coordinator import FakeClient


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    """Load custom_components/intervals_training in every test."""
    yield


@pytest.fixture(autouse=True)
def stub_frontend(hass):
    """Stand in for HA's frontend (its hass_frontend package isn't in the test env).

    Yields the mock of add_extra_js_url.
    """
    mock_integration(hass, MockModule("frontend"))
    with patch("custom_components.intervals_training.cards.add_extra_js_url") as add_js:
        yield add_js


@pytest.fixture
def clients(monkeypatch):
    """Fake clients by athlete id, used in place of the real one."""
    made: dict[str, FakeClient] = {"i000001": FakeClient()}
    monkeypatch.setattr(
        "custom_components.intervals_training.IntervalsClient",
        lambda session, api_key, athlete_id: made[athlete_id],
    )
    return made


@pytest.fixture
def client(clients):
    return clients["i000001"]
