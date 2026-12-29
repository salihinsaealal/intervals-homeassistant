// One subscription per athlete for all the cards on a page. No DOM.

const RETRY = 10_000; // the integration may still be starting
const LATE = 20_000;
const TICK = 60_000;
const GRACE = 5_000; // dashboards remove and re-add cards while being edited

const feeds = new WeakMap(); // connection -> Map of athlete -> Feed

/** What the cards of one athlete know: the payload, and why there is none. */
class Feed {
  payload = null;
  missing = false; // no such athlete, or no athlete at all
  late = false; // nothing came in the first 20 seconds
  cards = new Set();
  #connection;
  #message;
  #turn = 0; // answers to an earlier attempt are ignored
  #unsubscribe = null;
  #retry;
  #late;
  #tick;

  constructor(connection, athlete) {
    this.#connection = connection;
    this.#message = { type: "intervals_training/subscribe" };
    if (athlete) this.#message.entry_id = athlete;
    this.#late = setTimeout(() => {
      this.late = true;
      this.#tell();
    }, LATE);
    this.#tick = setInterval(() => this.#tell(), TICK);
    connection.addEventListener("ready", this.#open);
    this.#open();
  }

  close() {
    this.#turn += 1;
    clearTimeout(this.#retry);
    clearTimeout(this.#late);
    clearInterval(this.#tick);
    this.#connection.removeEventListener("ready", this.#open);
    drop(this.#unsubscribe);
  }

  #tell() {
    for (const card of [...this.cards]) this.tell(card);
  }

  /** One card that fails must not keep the news from the others. */
  tell(card) {
    try {
      card(this);
    } catch (error) {
      console.error("Intervals.icu card:", error);
    }
  }

  // Home Assistant's own resubscribing gives up for good if the integration is
  // not up yet after a restart, so this runs again on every "ready". The old
  // subscription ended with its connection.
  #open = async () => {
    const turn = ++this.#turn;
    clearTimeout(this.#retry);
    this.#unsubscribe = null;
    const receive = (payload) => {
      if (turn !== this.#turn) return;
      clearTimeout(this.#late);
      this.payload = payload;
      this.missing = false;
      this.#tell();
    };
    try {
      const unsubscribe = await this.#connection.subscribeMessage(receive, this.#message, {
        resubscribe: false,
      });
      if (turn !== this.#turn) {
        drop(unsubscribe);
        return;
      }
      this.#unsubscribe = unsubscribe;
      this.missing = false;
    } catch (error) {
      if (turn !== this.#turn) return;
      this.missing = error?.code === "not_found";
      this.#retry = setTimeout(this.#open, RETRY);
    }
    this.#tell();
  };
}

/** Ends a subscription; if the connection is gone, it has ended already. */
async function drop(unsubscribe) {
  try {
    await unsubscribe?.();
  } catch {
    // nothing left to end
  }
}

/**
 * Calls `card(feed)` now and whenever something changes, and every minute so it
 * can see its data grow old. Without `athlete` it follows the first one. Returns
 * a function that leaves the feed, which closes soon after its last card left.
 */
export function join(connection, athlete, card) {
  if (!feeds.has(connection)) feeds.set(connection, new Map());
  const open = feeds.get(connection);
  const key = athlete ?? "";
  if (!open.has(key)) open.set(key, new Feed(connection, athlete));
  const feed = open.get(key);
  clearTimeout(feed.closing);
  feed.cards.add(card);
  feed.tell(card);
  return () => {
    if (!feed.cards.delete(card) || feed.cards.size) return;
    feed.closing = setTimeout(() => {
      open.delete(key);
      feed.close();
    }, GRACE);
  };
}
