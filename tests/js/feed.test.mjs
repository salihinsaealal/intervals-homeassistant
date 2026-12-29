import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";

import { join } from "../../custom_components/intervals_training/frontend/intervals-feed.js";

/** Stands in for hass.connection; `answer` decides how a subscribe command ends. */
class FakeConnection extends EventTarget {
  subscriptions = [];
  answer = () => {};
  get open() {
    return this.subscriptions.filter((s) => s.open);
  }
  async subscribeMessage(send, message, options) {
    const subscription = { send, message, options, open: false };
    this.subscriptions.push(subscription);
    await this.answer();
    subscription.open = true;
    return async () => {
      subscription.open = false;
    };
  }
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};
const later = async (seconds) => {
  mock.timers.tick(seconds * 1000);
  await settle();
};
const fails = (code) => () => Promise.reject({ code });

describe("join", () => {
  let connection;

  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    connection = new FakeConnection();
  });

  /** A card that joins the feed and notes what it was last told. */
  const card = (athlete) => {
    const seen = { calls: 0 };
    seen.leave = join(connection, athlete, (feed) => {
      seen.calls += 1;
      const { payload, missing, late } = feed;
      Object.assign(seen, { payload, missing, late });
    });
    return seen;
  };

  test("shares one subscription, and a new card gets the last payload at once", async () => {
    const first = card();
    await settle();
    connection.open[0].send({ today: "a" });
    assert.deepEqual(first.payload, { today: "a" });

    const second = card();
    assert.deepEqual(second.payload, { today: "a" });
    connection.open[0].send({ today: "b" });
    assert.deepEqual([first.payload, second.payload], [{ today: "b" }, { today: "b" }]);
    assert.equal(connection.subscriptions.length, 1);
  });

  test("asks for the first athlete, or the one chosen", async () => {
    card();
    card("abc");
    await settle();
    assert.deepEqual(
      connection.open.map((s) => s.message),
      [{ type: "intervals_training/subscribe" }, { type: "intervals_training/subscribe", entry_id: "abc" }],
    );
  });

  test("closes a little after its last card is gone", async () => {
    const first = card();
    const second = card();
    await settle();
    first.leave();
    first.leave(); // harmless twice
    await later(60);
    assert.equal(connection.open.length, 1);

    second.leave();
    await later(1);
    const again = card(); // a dashboard being edited
    await later(60);
    assert.equal(connection.open.length, 1);
    assert.equal(connection.subscriptions.length, 1);

    again.leave();
    await later(6);
    assert.equal(connection.open.length, 0);
    const { calls } = again;
    await later(600);
    connection.dispatchEvent(new Event("ready"));
    await later(600);
    assert.equal(again.calls, calls);
    assert.equal(connection.subscriptions.length, 1);
  });

  test("closes a subscription that was answered after the last card left", async () => {
    let answer;
    connection.answer = () => new Promise((resolve) => (answer = resolve));
    card().leave();
    await later(6);
    answer();
    await settle();
    assert.equal(connection.subscriptions.length, 1);
    assert.equal(connection.open.length, 0);
  });

  test("tries again every 10 seconds until the command and the athlete are there", async () => {
    connection.answer = fails("unknown_command");
    const seen = card();
    await settle();
    assert.equal(seen.missing, false);

    connection.answer = fails("not_found");
    await later(9);
    assert.equal(connection.subscriptions.length, 1);
    await later(1);
    assert.equal(connection.subscriptions.length, 2);
    assert.equal(seen.missing, true);

    connection.answer = () => {};
    await later(10);
    assert.equal(seen.missing, false);
    await later(60);
    assert.equal(connection.subscriptions.length, 3);
  });

  test("stops trying when its cards are gone", async () => {
    connection.answer = fails("not_found");
    const seen = card();
    await settle();
    seen.leave();
    await later(6);
    const tries = connection.subscriptions.length;
    await later(60);
    assert.equal(connection.subscriptions.length, tries);
  });

  test("says so after 20 seconds without a payload, and keeps waiting", async () => {
    const seen = card();
    await later(19);
    assert.equal(seen.late, false);
    await later(1);
    assert.equal(seen.late, true);
    connection.open[0].send({ today: "a" });
    assert.deepEqual(seen.payload, { today: "a" });
  });

  test("tells its cards every minute, so they can see data grow old", async () => {
    const seen = card();
    await settle();
    connection.open[0].send({});
    const { calls } = seen;
    await later(60);
    await later(60);
    assert.equal(seen.calls, calls + 2);
  });

  test("subscribes again itself after a lost connection", async () => {
    const seen = card();
    await settle();
    const [old] = connection.open;
    assert.deepEqual(old.options, { resubscribe: false });
    old.send({ today: "a" });

    connection.answer = fails("unknown_command"); // Home Assistant is starting
    connection.dispatchEvent(new Event("ready"));
    await settle();
    assert.deepEqual(seen.payload, { today: "a" });
    connection.answer = () => {};
    await later(10);
    connection.subscriptions.at(-1).send({ today: "b" });
    old.send({ today: "late" });
    assert.deepEqual(seen.payload, { today: "b" });
  });

  test("keeps telling the other cards when one fails, and lets that one leave", async () => {
    const log = mock.method(console, "error", () => {});
    const leave = join(connection, undefined, () => {
      throw new Error("broken card");
    });
    const seen = card();
    await settle();
    connection.open[0].send({ today: "a" });
    assert.deepEqual(seen.payload, { today: "a" });
    assert.ok(log.mock.callCount() >= 2);
    assert.match(log.mock.calls[0].arguments.join(" "), /broken card/);
    log.mock.restore();

    seen.leave();
    leave();
    await later(6);
    assert.equal(connection.open.length, 0);
  });
});
