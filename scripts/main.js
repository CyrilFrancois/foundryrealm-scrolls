// FoundryRealm Scrolls: one « Craft a Scroll » button on the pf2e character sheet's Crafting tab.
// Rank → the pf2e system's own « Scroll of Nth-rank Spell » item (its level and price) → the spell (the character's own,
// or any from the compendium) → how many → the GM agrees → coins removed → the scrolls, holding the spell heightened to
// that rank, in the inventory, with the days and the coins spent posted to chat. The order of a payment is desk.js's.
// Works alone. When the Intermission module is active too, the dialog also offers « Add to the intermission ».
import { createDesk } from './desk.js';
import { mountSpells } from './spells.js';
import { moveCoins } from './turns.js';

const ID = 'foundryrealm-scrolls';
const SPELL_PACK = 'pf2e.spells-srd';
const openFor = new Set(); // actor ids with a dialog open in this client (one dialog per actor)

// Level-based DCs as pf2e 8.7.2 computes them (calculateDC, table `va`; GM Core « DCs by Level »,
// https://2e.aonprd.com/Rules.aspx?ID=2627), and its rarity
// adjustments (uncommon +2, rare +5, unique +10). The system does not export calculateDC.
const DC_BY_LEVEL = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const RARITY_DC = { common: 0, uncommon: 2, rare: 5, unique: 10 };
const craftDC = (level, rarity = 'common') => DC_BY_LEVEL[Math.clamp(level, 0, 25)] + (RARITY_DC[rarity] ?? 0);
// Player Core, Crafting « Consumables and Ammunition » (https://2e.aonprd.com/Skills.aspx?ID=37): batches of up to four
// of the same item with one check, all raw materials up front.
const BATCH = 4;
// Proficiency rank needed in Crafting by item level (Player Core, Craft: 9th or higher master, 17th or higher legendary).
const rankNeeded = (level) => (level >= 17 ? 4 : level >= 9 ? 3 : 1);

/** The Intermission module's API when it is active and this character is in its party; else null (nothing is shown). */
function intermissionFor(actor) {
  const mod = game.modules.get('foundryrealm-intermission');
  if (!mod?.active || !mod.api?.plan) return null;
  return game.actors.party?.members?.some((m) => m.id === actor.id) ? mod.api : null;
}
/** Plan the scrolls as an activity of the intermission: its own rules give the price, the days and the check. */
async function planScroll(actor, api, { rank, spell, quantity, castings, payer }) {
  if (!spell) throw new Error(t('Err.NoSpell'));
  if (!scrollable(spell)) throw new Error(t('Err.BadSpell', { spell: spell.name }));
  if (spell.baseRank > rank) throw new Error(t('Err.RankTooLow', { spell: spell.name, base: spell.baseRank }));
  if (!game.user.isGM && spell.parent?.id !== actor.id && game.settings.get(ID, 'ownSpellsOnly')) throw new Error(t('Err.NotOwnSpell'));
  quantity = Math.floor(Number(quantity));
  if (!(quantity >= 1 && quantity <= 99)) throw new Error(t('Err.Quantity'));
  if (!castings) throw new Error(t('Err.Castings', { quantity, spell: spell.name }));
  const template = (await scrollTemplates()).find((x) => x.rank === rank);
  const formulas = await actor.crafting?.getFormulas?.().catch(() => []) ?? [];
  try {
    return await api.plan({ act: 'craft-scroll', who: actor.id, payer, params: { item: spell.name, spell: spell.sourceId ?? spell.uuid,
      base: spell.baseRank, rarity: spell.rarity ?? 'common', rank, qty: quantity, castings: true, formula: formulas.some((f) => f.uuid === template?.uuid) } });
  } catch (e) { // the intermission throws a code: say it in its own words when it has them
    const key = `FRINTER.Why.${e.code}`;
    throw new Error(e.code && game.i18n.has(key) ? game.i18n.localize(key) : e.message);
  }
}

const t = (key, data) => (data ? game.i18n.format(`FRSCROLLS.${key}`, data) : game.i18n.localize(`FRSCROLLS.${key}`));
const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The ten scroll templates of the pf2e system: [{ rank, uuid, item, level, price (Coins) }], loaded in one query per
 * pack (one fromUuid per rank took 90 s on a loaded PC; the batch 1.9 s) and cached for the session.
 */
let templatesCache = null, Coins = null; // Coins: pf2e's own class, taken from a price since the system does not export it
function scrollTemplates() {
  // The promise is cached, so a click during the preload waits for it instead of starting a second load.
  templatesCache ??= loadTemplates().catch((e) => { templatesCache = null; throw e; });
  return templatesCache;
}
async function loadTemplates() {
  const entries = Object.entries(CONFIG.PF2E.spellcastingItems.scroll.compendiumUuids).map(([rank, uuid]) => {
    const parsed = foundry.utils.parseUuid(uuid);
    return { rank: Number(rank), uuid, pack: parsed.collection?.collection, id: parsed.id };
  });
  const docs = new Map();
  for (const packId of new Set(entries.map((e) => e.pack))) {
    const pack = game.packs.get(packId);
    const ids = entries.filter((e) => e.pack === packId).map((e) => e.id);
    for (const d of (await pack?.getDocuments({ _id__in: ids })) ?? []) docs.set(d.uuid, d);
  }
  Coins = docs.values().next().value?.price?.value?.constructor ?? null;
  return entries.map((e) => {
    const item = docs.get(e.uuid);
    if (!item?.isOfType?.('consumable')) throw new Error(`${ID}: scroll template for rank ${e.rank} not found (${e.uuid})`);
    return { rank: e.rank, uuid: e.uuid, item, level: item.level, price: item.price.value };
  });
}

/** Highest scroll rank an actor of this level may craft (item level 2r−1 ≤ actor level). */
const maxRankFor = (actor) => Math.clamp(Math.ceil((actor.level ?? 1) / 2), 1, 10);

const scrollable = (spell) => spell?.isOfType?.('spell') && !spell.isCantrip && !spell.isFocusSpell && !spell.isRitual;

/** Spells on the actor's sheet that can go in a scroll, one per source, lowest rank first. */
function ownSpells(actor) {
  const seen = new Map();
  for (const s of actor.itemTypes.spell) {
    if (!scrollable(s)) continue;
    const key = s.sourceId ?? s.name;
    if (!seen.has(key)) seen.set(key, s);
  }
  return [...seen.values()].sort((a, b) => a.baseRank - b.baseRank || a.name.localeCompare(b.name));
}

/** The compendium's scrollable spells (name, rank, uuid), read from the pack index. */
let spellsCache = null;
function compendiumSpells() {
  spellsCache ??= loadSpells().catch((e) => { spellsCache = null; throw e; });
  return spellsCache;
}
async function loadSpells() {
  const pack = game.packs.get(SPELL_PACK);
  if (!pack) return [];
  const idx = await pack.getIndex({ fields: ['system.level.value', 'system.traits.value', 'system.traits.traditions', 'system.ritual'] });
  const list = idx.filter((e) => {
    const traits = e.system?.traits?.value ?? [];
    return e.type === 'spell' && !traits.includes('cantrip') && !traits.includes('focus') && !e.system?.ritual;
  }).map((e) => ({ name: e.name, img: e.img, rank: e.system.level.value, traditions: e.system.traits?.traditions ?? [], uuid: e.uuid ?? `Compendium.${SPELL_PACK}.Item.${e._id}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

/** What the rules ask of the crafter that this actor lacks (empty when it may craft). */
function missingPrerequisites(actor, itemLevel) {
  const missing = [];
  const prof = actor.skills?.crafting?.rank ?? 0;
  const need = rankNeeded(itemLevel);
  if (prof < need) missing.push(t('Req.Proficiency', { rank: game.i18n.localize(CONFIG.PF2E.proficiencyLevels[need]) }));
  if (!actor.itemTypes.feat.some((f) => f.slug === 'magical-crafting')) missing.push(t('Req.Feat'));
  if (itemLevel > actor.level) missing.push(t('Req.Level', { level: itemLevel }));
  return missing;
}

/** Same item the pf2e system builds in createConsumableFromSpell (pf2e 8.7.2), so the scroll casts like a pf2e one. */
function scrollSource(template, spell, rank, quantity) {
  const src = { ...template.toObject(), _id: null };
  const traditions = new Set(Object.keys(CONFIG.PF2E.magicTraditions));
  const traits = [...new Set([...src.system.traits.value, ...spell.system.traits.value])];
  if (traits.includes('magical') && traits.some((x) => traditions.has(x))) traits.splice(traits.indexOf('magical'), 1);
  src.system.traits.value = traits.sort();
  src.system.traits.rarity = spell.rarity;
  src.system.quantity = quantity;
  src.name = game.i18n.format(CONFIG.PF2E.spellcastingItems.scroll.nameTemplate, { name: spell.name, level: rank });
  const link = spell.parent ? spell.sourceId : spell.uuid;
  const head = link ? `@UUID[${link}]{${esc(spell.name)}}` : spell.description;
  src.system.description.value = `<p>${head}</p><hr />${src.system.description.value}`;
  src.system.spell = foundry.utils.mergeObject(spell._source, {
    _id: foundry.utils.randomID(),
    system: { location: { value: null, heightenedLevel: rank } },
  }, { inplace: false });
  return src;
}

const requestsOf = (actor) => foundry.utils.deepClone(actor?.flags?.[ID]?.requests ?? {});
const goldOf = (cp) => ({ gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 });
const coinsText = (cp) => (Coins ? new Coins(goldOf(cp)).toString() : `${cp / 100} gp`);
const scrollName = (req) => game.i18n.format(CONFIG.PF2E.spellcastingItems.scroll.nameTemplate, { name: req.name, level: req.rank });
const templateFor = async (rank) => (await scrollTemplates()).find((x) => x.rank === rank);

/** What a request costs by the rules, read from the actor and the spell now, never from what the player wrote. */
async function quoteOf(actor, req) {
  const [tpl, spell, known] = await Promise.all([templateFor(req.rank), fromUuid(req.spell).catch(() => null), Promise.resolve(actor.crafting?.getFormulas?.()).catch(() => [])]);
  const problem = !tpl || !scrollable(spell) ? 'badSpell' : spell.baseRank > req.rank ? 'rankTooLow' : !(Number.isInteger(req.qty) && req.qty >= 1 && req.qty <= 99) ? 'badQuantity' : null;
  if (problem) return { cp: 0, days: 0, dc: 0, missing: [], problem };
  const formula = (known ?? []).some((f) => f.uuid === tpl.uuid), batches = Math.ceil(req.qty / BATCH);
  return { cp: tpl.price.scale(req.qty).copperValue, days: batches * (formula ? 1 : 2), batches, formula, level: tpl.level, dc: craftDC(tpl.level, spell.rarity ?? 'common'), missing: missingPrerequisites(actor, tpl.level), problem: null };
}

/** Put the scrolls in the inventory; false when nothing was added. It looks at the sheet, since add() can throw after creating them. */
async function makeScrolls(actor, req, still) {
  const [tpl, spell] = await Promise.all([templateFor(req.rank), fromUuid(req.spell).catch(() => null)]);
  if (!tpl || !scrollable(spell)) return false;
  const src = scrollSource(tpl.item, spell, req.rank, req.qty);
  const count = () => actor.itemTypes.consumable.filter((i) => i.name === src.name).reduce((n, i) => n + i.quantity, 0), before = count();
  await still(); // the compendium may have been slow
  try { await actor.inventory.add(src, { stack: true }); } catch (e) { console.error(`${ID} | add failed`, e); }
  return count() >= before + req.qty;
}

/** The facts of a request, for the GM's prompt. */
function requestHtml(actor, req, q) {
  const fact = (icon, label, value) => `<div class="form-group"><label><i class="${icon}"></i> ${esc(label)}</label><strong>${esc(value)}</strong></div>`;
  return `<p>${esc(t('Ask.Intro', { actor: actor.name, player: req.by?.name ?? '?' }))}</p>
    ${fact('fa-solid fa-scroll', t('Spell'), scrollName(req))}${fact('fa-solid fa-layer-group', t('Quantity'), req.qty)}
    ${fact('fa-solid fa-coins', t('Ask.Price'), coinsText(req.cp ?? q.cp))}${fact('fa-solid fa-hourglass-half', t('Ask.Days'), t('Ask.DaysValue', { days: q.days }))}
    <p class="hint">${esc(t('Coins', { coins: actor.inventory.coins.toString() }))}. ${q.problem ? '' : esc(t('ChatRules', { level: q.level, dc: q.dc, days: q.days, batches: q.batches, formula: t(q.formula ? 'FormulaYes' : 'FormulaNo') }))}</p>
    ${q.missing.length ? `<p class="frscrolls-missing">${esc(t('MissingWarn', { missing: q.missing.join(' ; ') }))}</p>` : ''}`;
}
/** Markup of ours for a dialog: as a bare <div> Foundry takes it as it is (text it would clean), and copies it: listeners are added at render. */
function trusted(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div;
}
/** A question to the GM: true, false, or null when it was closed. */
async function question(title, icon, html, yes, no) {
  const content = trusted(`<div class="frscrolls">${html}</div>`);
  const r = await foundry.applications.api.DialogV2.wait({ window: { title, icon }, classes: [`${ID}-ask`], position: { width: 420 }, content, rejectClose: false,
    buttons: [{ action: 'yes', label: yes, icon: 'fa-solid fa-check' }, { action: 'no', label: no, icon: 'fa-solid fa-xmark' }] });
  return r === 'yes' ? true : r === 'no' ? false : null;
}

let cut = false; // the connection was lost once: this page may have missed changes
const stopped = (e) => { console.error(ID, e); return t(cut ? 'Err.Cut' : 'Err.Stopped'); };
const SAID = { made: 'Chat', failure: 'ChatFailure', criticalFailure: 'ChatCritFailure', refused: 'Said.refused', short: 'Said.short', changed: 'Said.changed', notTaken: 'Said.notTaken', notAdded: 'Said.notAdded', badSpell: 'Said.badSpell', rankTooLow: 'Said.badSpell', badQuantity: 'Said.badSpell' };
const io = {
  isActiveGM: () => game.user.isActiveGM,
  read: (id) => requestsOf(game.actors.get(id)),
  write: (id, req, value) => game.actors.get(id).update({ [`flags.${ID}.requests.${req}`]: value ? _replace(value) : _del }),
  turns: (id) => game.actors.get(id).flags?.[ID]?.turn ?? {},
  saved: async (id) => (await CONFIG.DatabaseBackend.get(foundry.documents.BaseActor, { query: { _id: id } }))[0]?.flags?.[ID]?.turn ?? {},
  mark: (id, path, value) => game.actors.get(id).update({ [`flags.${ID}.turn.${path}`]: value ?? _del }),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  quote: (id, req) => quoteOf(game.actors.get(id), req),
  coins: (id) => game.actors.get(id).inventory.coins.copperValue,
  cut: () => cut,
  take: (id, cp, still) => moveCoins(game.actors.get(id).inventory, 'removeCoins', goldOf(cp), still),
  give: (id, cp, still) => moveCoins(game.actors.get(id).inventory, 'addCoins', goldOf(cp), still),
  make: (id, req, still) => makeScrolls(game.actors.get(id), req, still),
  /** The optional check, thrown on the GM's client once the GM agreed. */
  async roll(id, req, q) {
    if (!(req.check ?? game.settings.get(ID, 'rollCheck'))) return null;
    const r = await game.actors.get(id).skills.crafting.roll({ dc: { value: q.dc }, extraRollOptions: ['action:craft', `${ID}:scroll`], skipDialog: true });
    return ['criticalFailure', 'failure', 'success', 'criticalSuccess'][r?.degreeOfSuccess ?? 2];
  },
  ask: (id, req, q) => question(t('Ask.Title', { actor: game.actors.get(id).name }), 'fa-solid fa-scroll', requestHtml(game.actors.get(id), req, q), t('Ask.Yes'), t('Ask.No')),
  async settle(id, req) {
    const actor = game.actors.get(id), q = await quoteOf(actor, req), [ask, yes, no] = { paying: ['Coins', 'Paid', 'NotPaid'], returning: ['Back', 'Returned', 'NotReturned'] }[req.state] ?? ['Scrolls', 'There', 'NotThere'];
    return question(t('Settle.Title', { actor: actor.name }), 'fa-solid fa-triangle-exclamation', `<p>${esc(t(`Settle.${ask}`))}</p>${requestHtml(actor, req, q)}`, t(`Settle.${yes}`), t(`Settle.${no}`));
  },
  async say(kind, id, req, q) {
    const actor = game.actors.get(id), made = kind === 'made', open = made || kind === 'failure' || kind === 'criticalFailure';
    const line = t(made && !q.cp ? 'ChatFree' : SAID[kind] ?? 'Said.changed', { actor: actor.name, quantity: req.qty, item: scrollName(req), days: q.days, price: coinsText(q.cp), lost: coinsText(q.cp) });
    const rules = open ? `<p><em>${esc(t('ChatRules', { level: q.level, dc: q.dc, days: q.days, batches: q.batches, formula: t(q.formula ? 'FormulaYes' : 'FormulaNo') }))}</em></p>` : '';
    // a refusal is between the GM and the one who asked; what was made is everyone's
    const whisper = open ? [] : [...new Set([req.by?.id, game.user.id].filter(Boolean))];
    await ChatMessage.create({ content: `<p>${esc(line)}</p>${rules}`, speaker: ChatMessage.getSpeaker({ actor }), whisper, flags: { [ID]: { outcome: kind, spell: req.spell, rank: req.rank, quantity: req.qty, days: q.days, dc: q.dc } } });
  },
};
const desk = createDesk(io);
const requestFor = (spell, rank, qty) => ({ id: foundry.utils.randomID(), state: 'asked', spell: spell.uuid, name: spell.name, rank, qty, by: { id: game.user.id, name: game.user.name }, at: Date.now() });

/** What must hold before anyone is asked. Throws an Error with a user-facing message; nothing has changed then. */
async function checkRequest(actor, { rank, spell, quantity, castings, free }) {
  if (!actor?.isOfType?.('character')) throw new Error('Not a character');
  const qty = Math.floor(Number(quantity));
  if (!(qty >= 1 && qty <= 99)) throw new Error(t('Err.Quantity'));
  if (!spell) throw new Error(t('Err.NoSpell'));
  if (!scrollable(spell)) throw new Error(t('Err.BadSpell', { spell: spell.name }));
  if (spell.baseRank > rank) throw new Error(t('Err.RankTooLow', { spell: spell.name, base: spell.baseRank }));
  const isGM = game.user.isGM;
  if (spell.parent?.id !== actor.id && !isGM && game.settings.get(ID, 'ownSpellsOnly')) throw new Error(t('Err.NotOwnSpell'));
  const req = requestFor(spell, rank, qty), q = await quoteOf(actor, req);
  if (q.problem) throw new Error(t('Err.BadSpell', { spell: spell.name }));
  if (!isGM && game.settings.get(ID, 'enforce')) {
    if (q.missing.length) throw new Error(t('Err.Prerequisites', { actor: actor.name, missing: q.missing.join(' ; ') }));
    // GM Core, Crafting a Scroll (https://2e.aonprd.com/Rules.aspx?ID=3201): one casting from a spell slot per scroll,
    // by the crafter or a caster present. The module cannot see who is present: the player declares it.
    if (!castings) throw new Error(t('Err.Castings', { quantity: qty, spell: spell.name }));
  }
  if (!free && actor.inventory.coins.copperValue < q.cp) throw new Error(t('Err.Coins', { actor: actor.name, price: coinsText(q.cp) }));
  return req;
}

/** Ask the GM for scrolls. Resolves to the request's id: the GM's client does the rest. */
async function askScroll(actor, choice) {
  const req = await checkRequest(actor, { quantity: 1, ...choice, free: false });
  await io.write(actor.id, req.id, req);
  return req.id;
}
/**
 * The active GM crafts at once: { outcome, days, paid (text or null), dc }. Throws a user-facing message when a rule or
 * the purse refuses; anyone else goes through askScroll. `roll` overrides the table's setting for the check.
 */
async function craftScroll(actor, { free = false, roll, ...choice } = {}) {
  if (!game.user.isActiveGM) throw new Error(t('Err.NeedsGM'));
  const req = await checkRequest(actor, { quantity: 1, castings: true, ...choice, free });
  const r = await desk.craft(actor.id, { ...req, free, ...(roll === undefined ? {} : { check: roll }) }).catch((e) => { throw new Error(stopped(e)); });
  if (r.outcome === 'notAdded') throw new Error(t('Err.AddFailed'));
  if (r.outcome === 'short' || r.outcome === 'notTaken') throw new Error(t('Err.Coins', { actor: actor.name, price: coinsText(r.cp) }));
  return { outcome: r.outcome === 'made' ? 'success' : r.outcome, days: r.days, paid: r.cp ? coinsText(r.cp) : null, dc: r.dc };
}
/** The requests waiting on this actor, for the active GM. */
const review = (actor, again = false) => { if (game.user.isActiveGM && Object.keys(requestsOf(actor)).length) desk.review(actor.id, { again }).catch((e) => ui.notifications.error(stopped(e))); };
const reviewAll = () => { if (game.user.isActiveGM) for (const a of game.actors) review(a); };

/** The dialog: rank, spell (a grid of cards), how many, payment. */
async function openDialog(actor) {
  if (openFor.has(actor.id)) return null; // a second click while the dialog is open does nothing
  openFor.add(actor.id);
  try {
    return await runDialog(actor);
  } finally {
    openFor.delete(actor.id);
  }
}

/** A spell of the sheet, as the picker shows it. */
const cardOf = (s, own = true) => ({ uuid: s.uuid, name: s.name, img: s.img, rank: s.baseRank, traditions: [...(s.system?.traits?.traditions ?? [])], source: s.sourceId ?? null, own });

async function runDialog(actor) {
  const templates = await scrollTemplates();
  const isGM = game.user.isGM, direct = game.user.isActiveGM; // the active GM needs nobody's agreement
  const enforce = game.settings.get(ID, 'enforce');
  const max = isGM || !enforce ? 10 : maxRankFor(actor);
  const own = ownSpells(actor).map((s) => cardOf(s)), ownSources = new Set(own.map((s) => s.source).filter(Boolean));
  const inter = intermissionFor(actor);
  const anySpell = isGM || !game.settings.get(ID, 'ownSpellsOnly');
  const priceOf = (rank, n = 1) => templates.find((x) => x.rank === rank).price.scale(n).toString();
  const html = `<div class="frscrolls">
      <div class="form-group"><label>${esc(t('Rank'))}</label><select name="rank">${templates.filter((x) => x.rank <= max).map((x) => `<option value="${x.rank}">${esc(t('RankOption', { rank: x.rank, level: x.level, price: x.price.toString() }))}</option>`).join('')}</select></div>
      <div data-spells></div>
      <p class="frscrolls-chosen" data-chosen ${anySpell ? 'data-drop' : ''}></p>
      <div class="form-group"><label>${esc(t('Quantity'))}</label><input type="number" name="quantity" value="1" min="1" max="99" step="1" /></div>
      <label class="frscrolls-castings"><input type="checkbox" name="castings" ${isGM ? 'checked' : ''} /> <span data-castings></span></label>
      <p class="hint" data-rules></p>
      <p class="frscrolls-missing" data-missing></p>
      <fieldset><legend>${esc(t('Payment'))}</legend>
        <p class="frscrolls-pay"><i class="fa-solid fa-coins"></i> <strong data-paylabel></strong> <span class="hint">${esc(t('Coins', { coins: actor.inventory.coins.toString() }))}</span></p>
        ${direct ? `<label class="frscrolls-castings"><input type="checkbox" name="free" /> ${esc(t('Free'))}</label>` : `<p class="hint">${esc(t('AskHint'))}</p>`}
        ${inter ? `<div class="form-group"><label>${esc(t('InterPayer'))}</label><select name="interPayer"><option value="reserve">${esc(t('PayReserve'))}</option><option value="character">${esc(t('PayCharacter'))}</option></select></div>
        <p class="hint">${esc(t('InterHint'))}</p>` : ''}
      </fieldset></div>`;
  let content = null, picker = null; // the dialog's own copy of the markup, once drawn
  const field = (name) => content.querySelector(`[name="${name}"]`), at = (name) => content.querySelector(`[data-${name}]`);
  const refresh = () => {
    const rank = Number(field('rank').value), qty = Math.max(1, Math.floor(Number(field('quantity').value) || 1));
    const tpl = templates.find((x) => x.rank === rank);
    if ((picker.chosen()?.rank ?? 0) > rank) picker.set({ chosen: null, rank }); else picker.set({ rank });
    const spell = picker.chosen()?.name;
    at('chosen').textContent = spell ? t('Chosen', { spell, rank }) : t(anySpell ? 'NoSpellDrop' : 'NoSpell');
    at('paylabel').textContent = t('PayFull', { price: priceOf(rank, qty) });
    at('castings').textContent = t('Castings', { quantity: qty, spell: spell ?? '…', rank });
    at('rules').textContent = t('Rules', { rank, level: tpl.level, dc: craftDC(tpl.level), batches: Math.ceil(qty / BATCH) });
    const missing = isGM ? [] : missingPrerequisites(actor, tpl.level);
    at('missing').textContent = missing.length ? t(enforce ? 'MissingBlock' : 'MissingWarn', { missing: missing.join(' ; ') }) : '';
  };
  const wire = (root) => {
    content = root;
    picker = mountSpells(at('spells'), { spells: own, rank: 1, max, loading: anySpell, price: (rank) => priceOf(rank),
      words: { rank: (rank) => t('RankShort', { rank }), tradition: (x) => game.i18n.localize(CONFIG.PF2E.magicTraditions[x] ?? x), own: t('OwnSpells'), tooHigh: t('TooHigh'), none: t('NoneFound'), search: t('SearchHint'), list: t('Spell'), loading: t('Loading'), count: (n) => t('Count', { n }) },
      // a spell above the scroll's rank raises the rank to its own
      onPick: (s) => { if (Number(field('rank').value) < s.rank) field('rank').value = String(s.rank); queueMicrotask(refresh); } });
    if (anySpell) compendiumSpells().then((pack) => { picker.set({ loading: false, spells: [...own, ...pack.filter((s) => !ownSources.has(s.uuid))] }); refresh(); })
      .catch((e) => { picker.set({ loading: false }); ui.notifications.warn(t('LoadFailed')); console.warn(`${ID} | compendium`, e); });
    for (const n of ['rank', 'quantity']) field(n).addEventListener('input', refresh);
    if (anySpell) {
      content.addEventListener('dragover', (e) => e.preventDefault());
      content.addEventListener('drop', async (e) => {
        e.preventDefault();
        let doc = null;
        try { doc = await fromUuid(JSON.parse(e.dataTransfer.getData('text/plain')).uuid); } catch { /* not a document */ }
        if (!scrollable(doc)) { ui.notifications.warn(t('Err.BadSpell', { spell: doc?.name ?? '?' })); return; }
        if (doc.baseRank > max) { ui.notifications.warn(t('TooHigh')); return; }
        picker.add(cardOf(doc, doc.parent?.id === actor.id));
      });
    }
    refresh();
  };
  const read = (action) => () => ({ action, rank: Number(field('rank').value), spell: picker.chosen()?.uuid ?? null, quantity: Number(field('quantity').value), castings: field('castings').checked, free: !!field('free')?.checked, payer: field('interPayer')?.value });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: t('Title', { actor: actor.name }), icon: 'fa-solid fa-scroll' },
    classes: [ID],
    position: { width: 660 },
    content: trusted(html),
    render: (_event, dialog) => wire(dialog.element.querySelector('.frscrolls')),
    buttons: [
      { action: 'craft', label: t(direct ? 'CraftNow' : 'AskNow'), icon: 'fa-solid fa-hammer', default: true, callback: read('craft') },
      ...(inter ? [{ action: 'intermission', label: t('AddToIntermission'), icon: 'fa-solid fa-campground', callback: read('intermission') }] : []),
      { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark' },
    ],
    rejectClose: false,
  });
  if (!result?.action) return null;
  try {
    const spell = result.spell ? await fromUuid(result.spell) : null;
    if (result.action === 'intermission') {
      const id = await planScroll(actor, inter, { ...result, spell });
      ui.notifications.info(t('Planned'));
      return { planned: id };
    }
    if (direct) return await craftScroll(actor, { ...result, spell });
    const id = await askScroll(actor, { ...result, spell });
    ui.notifications.info(t(game.users.activeGM ? 'Asked' : 'AskedNoGM'));
    return { asked: id };
  } catch (e) {
    ui.notifications.warn(e.message);
    return null;
  }
}

/** Adds the button at the top of the character sheet's Crafting tab (AppV1 or V2 render hook). */
function addButton(app, html) {
  const actor = app.actor;
  if (!actor?.isOfType?.('character') || !actor.isOwner) return;
  const root = html instanceof HTMLElement ? html : html?.[0] ?? app.element?.[0] ?? app.element;
  const tab = root?.querySelector?.('.tab[data-tab="crafting"]');
  if (!tab || tab.querySelector(`.${ID}-button`)) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `${ID}-button`;
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-scroll';
  btn.append(icon, ` ${t('Button')}`);
  btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openDialog(actor); });
  tab.prepend(btn);
  const waiting = Object.keys(requestsOf(actor)).length;
  if (!waiting) return;
  // what waits for the GM is said on the sheet; the active GM opens it from there
  const wait = document.createElement(game.user.isActiveGM ? 'button' : 'p');
  if (game.user.isActiveGM) { wait.type = 'button'; wait.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); review(actor, true); }); }
  wait.className = `${ID}-waiting`;
  wait.textContent = t(game.user.isActiveGM ? 'WaitingGM' : 'Waiting', { n: waiting });
  btn.after(wait);
}

const warnCut = () => { if (cut && game.user?.isGM) ui.notifications?.warn(t('Err.Cut'), { permanent: true }); };
Hooks.once('init', () => {
  game.socket.on('disconnect', () => { cut = true; warnCut(); });
  const reg = (key, def) => game.settings.register(ID, key, {
    name: `FRSCROLLS.Setting.${key}.Name`, hint: `FRSCROLLS.Setting.${key}.Hint`,
    scope: 'world', config: true, type: Boolean, default: def,
  });
  reg('ownSpellsOnly', false);
  reg('enforce', true);
  reg('rollCheck', false);
  game.modules.get(ID).api = { askScroll, craftScroll, planScroll, review: (actor) => review(actor, true), intermissionFor, openDialog, scrollTemplates, maxRankFor, craftDC, missingPrerequisites, compendiumSpells };
  console.log(`${ID} | init`);
});

// Preload at once: a click soon after joining otherwise waits for the scroll items (8.8 s measured in a slow browser).
Hooks.once('ready', () => { warnCut(); reviewAll(); scrollTemplates().then(() => compendiumSpells()).catch((e) => console.warn(`${ID} | preload`, e)); });
Hooks.on('renderCharacterSheetPF2e', addButton);
Hooks.on('updateActor', (actor, changes) => { if (changes.flags?.[ID]?.requests && game.user.isActiveGM) review(actor); });
Hooks.on('userConnected', () => setTimeout(reviewAll, 500)); // the active GM may have changed
