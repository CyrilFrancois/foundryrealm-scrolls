// One turn at a time on one actor, over every client at the table: two GMs, or one GM with two tabs open.
// Each client writes a mark of its own on the actor, { on, n }. The server puts all marks in one order and every client
// receives them in that order, so the first one still there has the turn: the others wait for it to go. The one at work counts
// its mark up every BEAT: one item can take a minute on a slow server. A mark first and unchanged for PATIENCE belongs to a
// client that is gone and is removed: what it left half done is in the records, never done again by itself.
// That client may only have been asleep. When it wakes, its own copy of the actor may be old, so before anything moves it asks
// the server whether it still has the turn. Counting up writes « n » alone: a mark that was removed comes back without « on »
// and gives no turn. A client whose connection was cut may have missed any change, purse and records included: it moves nothing
// until its page is loaded again (Foundry itself reloads only after five seconds without a connection).
// The same file is in FoundryRealm Scrolls and FoundryRealm Intermission.
//
// io: { turns(actor) → { token: mark } in the order written, as this client has it; saved(actor) → the same, read from the server;
//   mark(actor, path, value, or null to remove it), wait(ms), cut() → true once the connection was lost }
const STEP = 250, BEAT = 10000, PATIENCE = 90000; // a browser wakes a tab in the background once a minute at worst
const fail = (code) => Object.assign(new Error(code), { code });
const firstOf = (marks) => Object.keys(marks ?? {}).find((token) => marks[token]?.on);

/** `turn(actor, work)`: runs work(mine) when its turn comes; await mine() asks the server whether it still has it. */
export function createTurns(io) {
  return async function turn(actor, work) {
    const token = `t${Math.random().toString(36).slice(2, 12)}`; // starts with a letter: a number would sort before the others
    const mine = async () => firstOf(await io.saved(actor)) === token && !io.cut(); // cut() last: a reconnection comes before the answer
    if (io.cut()) throw fail("cut");
    await io.mark(actor, token, { on: true, n: 1 });
    let busy = true, beating = null;
    const beat = async () => {
      for (let n = 3; ; n++) {
        await io.wait(BEAT);
        if (!busy || !io.turns(actor)[token]?.on) return;
        await (beating = io.mark(actor, `${token}.n`, n).catch((err) => console.error("turn", err)));
      }
    };
    try {
      for (let ahead = null, waited = 0; ;) {
        if (io.cut()) throw fail("cut");
        if (!io.turns(actor)[token]?.on) throw fail("notSaved");
        const now = firstOf(io.turns(actor)), seen = `${now} ${io.turns(actor)[now].n}`;
        if (now === token) { // counted up at once: this tab may have been slow to wake
          await io.mark(actor, `${token}.n`, 2);
          if (!(await mine())) throw fail(io.cut() ? "cut" : "notSaved");
          break;
        }
        if (seen !== ahead) { ahead = seen; waited = 0; }
        if (waited >= PATIENCE) { await io.mark(actor, now, null); waited = 0; continue; }
        await io.wait(STEP);
        waited += STEP;
      }
      beat();
      return await work(mine);
    } finally {
      busy = false;
      await beating; // or it could write the mark back
      if (token in io.turns(actor)) await io.mark(actor, token, null).catch((err) => console.error("turn", err)); // left there: passed over later
    }
  };
}

// pf2e's four coins. It reads one from the compendium when the purse has none of that kind: read first, so that nothing slow is
// left between the server's word on the turn and the coins.
const COINS = ["JuNPeK5Qm1w6wpb4", "B6B7tBWJSqOBz5zz", "5Ew82vBF9YfaiY9f", "lzJ8AVhRcbFul5fh"].map((id) => `Compendium.pf2e.equipment-srd.Item.${id}`);
/** Foundry's side of a payment: « addCoins » or « removeCoins » on an inventory, once await still() did not throw. */
export async function moveCoins(inventory, how, amount, still) {
  await Promise.all(COINS.map((uuid) => fromUuid(uuid)));
  await still();
  return inventory[how](amount);
}
