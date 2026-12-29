"""The integration serves its cards: a Lovelace resource, else an injected script."""

import re
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.config_entries import ConfigEntryState

from custom_components.intervals_training import cards

from .test_sensor import setup

OLD_URL = "/intervals_training_cards/intervals-cards.js"  # an earlier form, with ?v=


def url() -> str:
    """Where the cards are served: the folder's name is their hash."""
    return f"/intervals_training_cards/{cards._digest()}/intervals-cards.js"


async def test_cards_js_served(hass, hass_client, client):
    await setup(hass)

    http = await hass_client()
    response = await http.get(url())

    assert response.status == 200
    code = await response.text()
    assert "Intervals.icu dashboard cards" in code
    # The files it needs come from the same folder.
    names = re.findall(r'from "\./([\w-]+\.js)";', code)
    assert "intervals-core.js" in names
    for name in names:
        part = await http.get(url().replace("intervals-cards.js", name))
        assert part.status == 200, name
        assert "javascript" in part.content_type


async def test_js_url_added_once(hass, stub_frontend, clients):
    clients["i000002"] = clients["i000001"]
    first = await setup(hass)
    second = await setup(hass, "i000002")
    assert await hass.config_entries.async_reload(first.entry_id)
    await hass.async_block_till_done()

    assert second.state is ConfigEntryState.LOADED
    assert stub_frontend.call_count == 1
    assert stub_frontend.call_args.args[1] == url()


class FakeResources:
    """Stand-in for Lovelace's resource collection."""

    def __init__(self, items=None, loaded=True):
        self.items = list(items or [])
        self.loaded = loaded
        self.async_create_item = AsyncMock(side_effect=self._create)
        self.async_update_item = AsyncMock(side_effect=self._update)
        self.async_delete_item = AsyncMock(side_effect=self._delete)

    def _create(self, data):
        self.items.append({"id": "new", "url": data["url"], "type": data["res_type"]})

    def _update(self, item_id, data):
        for item in self.items:
            if item["id"] == item_id:
                item.update(url=data["url"], type=data["res_type"])

    def _delete(self, item_id):
        self.items = [item for item in self.items if item["id"] != item_id]

    def async_items(self):
        return self.items

    async def async_get_info(self):
        self.loaded = True


def lovelace(hass, resources, mode="storage"):
    hass.data["lovelace"] = SimpleNamespace(resource_mode=mode, resources=resources)


async def test_resource_created_in_storage_mode(hass, stub_frontend, client):
    resources = FakeResources(loaded=False)
    lovelace(hass, resources)

    await setup(hass)

    assert resources.loaded
    assert len(resources.items) == 1
    assert resources.items[0]["url"] == url()
    assert resources.items[0]["type"] == "module"
    assert stub_frontend.call_count == 0


@pytest.mark.parametrize(
    "old",
    [
        OLD_URL,
        f"{OLD_URL}?v=0123abcd",
        "/intervals_training_cards/0123abcd/intervals-cards.js",
    ],
)
async def test_old_resource_updated_and_duplicates_dropped(hass, client, old):
    others = [
        {"id": "c", "url": "/local/other.js", "type": "module"},
        {"id": "d", "url": f"/local{OLD_URL}", "type": "module"},
        {"id": "e", "url": "/intervals_training_cards_too/intervals-cards.js"},
    ]
    resources = FakeResources(
        [
            {"id": "a", "url": old, "type": "module"},
            {"id": "b", "url": f"{OLD_URL}?v=older", "type": "module"},
            *others,
        ]
    )
    lovelace(hass, resources)

    await setup(hass)

    resources.async_update_item.assert_awaited_once()
    assert resources.async_update_item.call_args.args[0] == "a"
    resources.async_delete_item.assert_awaited_once_with("b")
    resources.async_create_item.assert_not_awaited()
    assert resources.items == [{"id": "a", "url": url(), "type": "module"}, *others]


async def test_current_resource_is_left_alone(hass, client):
    resources = FakeResources([{"id": "a", "url": url(), "type": "module"}])
    lovelace(hass, resources)

    await setup(hass)

    assert [item["id"] for item in resources.items] == ["a"]
    resources.async_update_item.assert_not_awaited()
    resources.async_create_item.assert_not_awaited()


async def test_yaml_mode_injects_script(hass, stub_frontend, client):
    resources = FakeResources()
    lovelace(hass, resources, mode="yaml")

    await setup(hass)

    assert stub_frontend.call_count == 1
    assert resources.items == []


async def test_resource_removed_with_last_entry(hass, clients):
    clients["i000002"] = clients["i000001"]
    resources = FakeResources()
    lovelace(hass, resources)
    first = await setup(hass)
    second = await setup(hass, "i000002")

    assert await hass.config_entries.async_remove(first.entry_id)
    await hass.async_block_till_done()
    assert len(resources.items) == 1  # an athlete is left

    assert await hass.config_entries.async_remove(second.entry_id)
    await hass.async_block_till_done()
    assert resources.items == []

    await setup(hass)  # without a restart
    assert len(resources.items) == 1


async def test_a_failing_resource_store_breaks_nothing(hass, stub_frontend, client):
    resources = FakeResources()
    resources.async_create_item.side_effect = RuntimeError("broken")
    resources.async_delete_item.side_effect = RuntimeError("broken")
    lovelace(hass, resources)

    entry = await setup(hass)

    assert entry.state is ConfigEntryState.LOADED
    assert stub_frontend.call_count == 1  # the fallback
    resources.items = [{"id": "a", "url": OLD_URL}]
    assert await hass.config_entries.async_remove(entry.entry_id)


async def test_unreadable_card_files_do_not_break_setup(hass, client):
    with patch.object(cards, "_digest", side_effect=OSError("unreadable")):
        entry = await setup(hass)

    assert entry.state is ConfigEntryState.LOADED


def test_hash_covers_every_file(tmp_path):
    with patch.object(cards, "_FRONTEND", tmp_path):
        (tmp_path / "intervals-cards.js").write_text("one")
        first = cards._digest()
        assert cards._digest() == first
        (tmp_path / "added-later.js").write_text("two")
        added = cards._digest()
        (tmp_path / "added-later.js").write_text("three")
        changed = cards._digest()

    assert len({first, added, changed}) == 3


async def test_a_new_card_file_gets_a_new_url(hass, stub_frontend, client, tmp_path):
    (tmp_path / "intervals-cards.js").write_text("one")
    with patch.object(cards, "_FRONTEND", tmp_path):
        await setup(hass)
        expected = url()

    assert expected != url()
    assert stub_frontend.call_args.args[1] == expected
