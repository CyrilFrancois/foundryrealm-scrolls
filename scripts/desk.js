// The craft desk: a player asks for scrolls, the active GM agrees, the coins are paid and the scrolls made. Pure: every
// read, write, coin and prompt goes through `io` (main.js gives Foundry's, the tests a table in memory).
//
// A request lives on the crafter's actor: { id, state, spell, name, rank, qty, by, at } and, once paid for, cp (its price)
// and « ruined » when the check failed so badly that only a part is paid and no scroll is made.
//   asked → paying (written before a coin moves) → paid (written before a scroll is made) → closed (deleted)
//   paid → returning (no scroll could be added: written before the coins come back) → closed
// One client writes the money: the active GM's, one payment after the other, over all its tabs (turns.js; an open prompt holds nobody up). A request found « paying », « paid » or « returning » was
// stopped halfway: the GM looks at the sheet and says what happened. Nothing is paid or given back by itself.
//
// io: { isActiveGM(), read(actor) → { id: request }, write(actor, id, request | null), quote(actor, request) → { cp, days, dc, missing, problem },
//   coins(actor) → cp, take(actor, cp, still) → false when short, give(actor, cp, still), make(actor, request, still) → false when nothing
//   was added (all three await still() right before anything moves: it throws when another client went on),
//   roll(actor, request, quote) → degree of success or null (no check at this table), ask(actor, request, quote) → true | false | null (closed),
//   turns(actor), saved(actor), mark(actor, path, value), wait(ms), cut(): turns.js's,
//   settle(actor, request) → true (it was done) | false | null, say(kind, actor, request, quote) }
import { createTurns } from "./turns.js";

const fail = (code) => Object.assign(new Error(code), { code });
const same = (a, b) => ["spell", "rank", "qty"].every((k) => a?.[k] === b?.[k]);

export function createDesk(io) {
  let last = Promise.resolve();
  const asking = new Set(), later = new Set(), key = (actor, id) => `${actor}:${id}`; // closed without an answer: asked again only when the GM opens it
  const turn = createTurns(io), inTurn = (actor, work) => { const done = last.then(() => turn(actor, (has) => { mine = has; return work(); })); last = done.catch(() => {}); return done; };
  const close = (actor, id) => io.write(actor, id, null);
  let mine = async () => true; // has this client still its turn? One work at a time, so one answer
  const still = async () => { if (!(await mine())) throw fail("notSaved"); };
  async function record(actor, req) {
    await still();
    await io.write(actor, req.id, req);
    if (io.read(actor)[req.id]?.state !== req.state) throw fail("notSaved");
  }
  const end = async (kind, actor, req, quote) => { await close(actor, req.id); await io.say(kind, actor, req, quote); return { outcome: kind, ...quote }; };

  /** Take `cp`; false when it is certain that no coin moved. An error leaves the record as it is: only the purse tells. */
  async function take(actor, cp) {
    if (!cp) return true;
    const before = io.coins(actor);
    return (await io.take(actor, cp, still)) !== false && io.coins(actor) !== before;
  }
  /** Give `cp` back. When the purse did not change, the request stays « returning » and the GM is asked. */
  async function giveBack(actor, cp) {
    const before = io.coins(actor);
    await io.give(actor, cp, still);
    if (io.coins(actor) === before) throw fail("notSaved");
  }
  async function make(actor, req, quote) {
    if (await io.make(actor, req, still)) return end("made", actor, req, quote);
    if (quote.cp) { // certain: nothing was added
      await record(actor, { ...req, state: "returning", cp: quote.cp });
      await giveBack(actor, quote.cp);
    }
    return end("notAdded", actor, req, quote);
  }
  async function pay(actor, request, quote) {
    const { free, ...req } = request, outcome = await io.roll(actor, req, quote);
    await still(); // the check took so long that another client went on
    if (outcome === "failure") return end("failure", actor, req, { ...quote, cp: 0 });
    const ruined = outcome === "criticalFailure"; // 10 % of the raw materials, half the price (Player Core, Craft)
    const due = { ...quote, cp: free ? 0 : ruined ? Math.round(quote.cp / 20) : quote.cp };
    if (io.coins(actor) < due.cp) return end("short", actor, req, due);
    await record(actor, { ...req, state: "paying", cp: due.cp, ruined });
    if (!(await take(actor, due.cp))) return end("notTaken", actor, req, due);
    if (ruined) return end("criticalFailure", actor, req, due);
    await record(actor, { ...req, state: "paid", cp: due.cp });
    return make(actor, req, due);
  }

  /** A request stopped halfway: the GM said what happened, now the rest of it. */
  async function settle(actor, req, done) {
    const quote = { ...(await io.quote(actor, req)), cp: req.cp };
    if (req.state === "paying") {
      if (!done) return end("notTaken", actor, req, quote);
      if (req.ruined) return end("criticalFailure", actor, req, quote);
      await record(actor, { ...req, state: "paid" });
      return make(actor, req, quote);
    }
    if (req.state === "returning") {
      if (!done) await giveBack(actor, req.cp);
      return end("notAdded", actor, req, quote);
    }
    return done ? close(actor, req.id) : make(actor, req, quote);
  }

  async function answer(actor, id, again) {
    const req = io.read(actor)[id];
    if (!req || !io.isActiveGM() || (!again && later.has(key(actor, id)))) return;
    if (req.state !== "asked") {
      // another client may be at work on it: once its turn is over, what is still there was stopped
      const stopped = await inTurn(actor, () => io.read(actor)[id]);
      if (stopped?.state !== req.state) return;
      const done = await io.settle(actor, req);
      if (done === null) return later.add(key(actor, id));
      return inTurn(actor, async () => { const now = io.read(actor)[id]; return now?.state === req.state && io.isActiveGM() ? settle(actor, now, done) : undefined; });
    }
    delete req.free; // a gift is the GM's own
    const quote = await io.quote(actor, req);
    const no = quote.problem ?? (io.coins(actor) < quote.cp ? "short" : null), yes = no ? false : await io.ask(actor, req, quote);
    if (yes === null) return later.add(key(actor, id));
    later.delete(key(actor, id));
    return inTurn(actor, async () => {
      const now = io.read(actor)[id];
      if (now?.state !== "asked" || !io.isActiveGM()) return; // withdrawn, or answered by another client meanwhile
      if (!same(now, req)) return end("changed", actor, req, quote);
      return yes ? pay(actor, req, quote) : end(no ?? "refused", actor, req, quote);
    });
  }

  return {
    /** The active GM's client: answer every request waiting on this actor. `again`: also those closed without an answer. */
    async review(actor, { again = false } = {}) {
      if (!io.isActiveGM()) return;
      await Promise.all(Object.keys(io.read(actor)).filter((id) => !asking.has(key(actor, id))).map(async (id) => {
        asking.add(key(actor, id)); // until it is closed or left for later: one prompt, one payment
        try { await answer(actor, id, again); } finally { asking.delete(key(actor, id)); }
      }));
    },
    /** The active GM crafts at once, without asking anyone; `free`: a gift. */
    craft(actor, request) {
      if (!io.isActiveGM()) return Promise.reject(fail("needsGM"));
      return inTurn(actor, async () => {
        const quote = await io.quote(actor, request);
        return quote.problem ? { outcome: quote.problem, ...quote } : pay(actor, { ...request, state: "asked" }, quote);
      });
    },
  };
}
