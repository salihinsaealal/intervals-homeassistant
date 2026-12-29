"""Another integration has the domain `intervals_icu`: what it owns stays as it is."""

from types import SimpleNamespace

from homeassistant.config_entries import ConfigEntryState
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.intervals_training.const import DOMAIN

from .test_coordinator import FakeClient
from .test_frontend import FakeResources

OTHER = "intervals_icu"


async def test_intervals_icu_is_left_alone(hass, monkeypatch):
    monkeypatch.setattr(
        "custom_components.intervals_training.IntervalsClient",
        lambda *args: FakeClient(),
    )
    data = {"athlete_id": "i000001", "api_key": "not-a-real-key"}
    other = MockConfigEntry(domain=OTHER, title="Other", data=data, unique_id="i000001")
    other.add_to_hass(hass)
    card = {"id": "a", "url": f"/{OTHER}_cards/0123abcd/intervals-cards.js"}
    resources = FakeResources([dict(card)])
    hass.data["lovelace"] = SimpleNamespace(
        resource_mode="storage", resources=resources
    )
    ours = MockConfigEntry(domain=DOMAIN, data=data, unique_id="i000001")
    ours.add_to_hass(hass)

    assert await hass.config_entries.async_setup(ours.entry_id)
    await hass.async_block_till_done()
    assert hass.config_entries.async_entries(DOMAIN) == [ours]
    assert len(resources.items) == 2

    await hass.config_entries.async_remove(ours.entry_id)
    await hass.async_block_till_done()

    assert hass.config_entries.async_entries(OTHER) == [other]
    assert (other.title, dict(other.data), other.version) == ("Other", data, 1)
    assert other.state is ConfigEntryState.NOT_LOADED
    assert resources.items == [card]
