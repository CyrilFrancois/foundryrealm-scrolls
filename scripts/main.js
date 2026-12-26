// FoundryRealm Scrolls: one « Craft a Scroll » button on the pf2e character sheet's Crafting tab.
// Rank → the pf2e system's own « Scroll of Nth-rank Spell » item (its level and price) → the spell (the character's own,
// or any from the compendium) → how many → coins removed → the scrolls, holding the spell heightened to that rank, in
// the inventory, with the days and the coins spent posted to chat.
// Works alone. When the Intermission module is active too, the dialog also offers « Add to the intermission ».
const ID = 'foundryrealm-scrolls';
const SPELL_PACK = 'pf2e.spells-srd';
const busy = new Set();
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
let templatesCache = null;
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
  const idx = await pack.getIndex({ fields: ['system.level.value', 'system.traits.value', 'system.ritual'] });
  const list = idx.filter((e) => {
    const traits = e.system?.traits?.value ?? [];
    return e.type === 'spell' && !traits.includes('cantrip') && !traits.includes('focus') && !e.system?.ritual;
  }).map((e) => ({ name: e.name, rank: e.system.level.value, uuid: e.uuid ?? `Compendium.${SPELL_PACK}.Item.${e._id}` }))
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

/**
 * Craft `quantity` scrolls of `spell` at `rank`. Throws an Error with a user-facing message when a rule refuses, and
 * then nothing has changed. Never takes coins without adding the scrolls (coins are given back if the add fails).
 * @returns {Promise<{outcome:string, item:Item|null, days:number, paid:string|null, dc:number}>}
 */
async function craftScroll(actor, { rank, spell, quantity = 1, free = false, roll, castings = false, skipRollDialog = false } = {}) {
  if (!actor?.isOfType?.('character')) throw new Error('Not a character');
  if (busy.has(actor.id)) throw new Error(t('Err.Busy', { actor: actor.name }));
  busy.add(actor.id);
  try {
    const isGM = game.user.isGM;
    quantity = Math.floor(Number(quantity));
    if (!(quantity >= 1 && quantity <= 99)) throw new Error(t('Err.Quantity'));
    if (!spell) throw new Error(t('Err.NoSpell'));
    if (!scrollable(spell)) throw new Error(t('Err.BadSpell', { spell: spell.name }));
    if (spell.baseRank > rank) throw new Error(t('Err.RankTooLow', { spell: spell.name, base: spell.baseRank }));
    const own = spell.parent?.id === actor.id;
    if (!own && !isGM && game.settings.get(ID, 'ownSpellsOnly')) throw new Error(t('Err.NotOwnSpell'));
    const tpl = (await scrollTemplates()).find((x) => x.rank === rank);
    if (!tpl) throw new Error(`No scroll template for rank ${rank}`);
    if (!isGM && game.settings.get(ID, 'enforce')) {
      const missing = missingPrerequisites(actor, tpl.level);
      if (missing.length) throw new Error(t('Err.Prerequisites', { actor: actor.name, missing: missing.join(' ; ') }));
      // GM Core, Crafting a Scroll (https://2e.aonprd.com/Rules.aspx?ID=3201): one casting from a spell slot per scroll,
      // by the crafter or a caster present. The module cannot see who is present: the player declares it.
      if (!castings) throw new Error(t('Err.Castings', { quantity, spell: spell.name }));
    }
    if (free && !isGM) free = false;
    const rarity = spell.rarity ?? 'common';
    const dc = craftDC(tpl.level, rarity);
    const formulas = await actor.crafting?.getFormulas?.().catch(() => []) ?? [];
    const hasFormula = formulas.some((f) => f.uuid === tpl.uuid);
    const batches = Math.ceil(quantity / BATCH);
    const days = batches * (hasFormula ? 1 : 2);
    const price = tpl.price.scale(quantity);
    const flags = { [ID]: { rank, spell: spell.sourceId ?? spell.uuid, quantity, days, dc } };
    const speaker = ChatMessage.getSpeaker({ actor });
    const say = (line) => ChatMessage.create({ content: line, speaker, flags });
    const what = game.i18n.format(CONFIG.PF2E.spellcastingItems.scroll.nameTemplate, { name: spell.name, level: rank });
    const rules = `<p><em>${esc(t('ChatRules', { level: tpl.level, dc, days, batches, formula: hasFormula ? t('FormulaYes') : t('FormulaNo') }))}</em></p>`;

    // Optional Crafting check (world setting or the caller's choice). Failure: nothing spent but the days.
    // Critical failure: 10 % of the raw materials (half the Price) are ruined (Player Core, Craft).
    // A player cannot skip the check the GM turned on (the API's `roll: false` is honoured for the GM only).
    const doRoll = game.settings.get(ID, 'rollCheck') && !isGM ? true : (roll ?? game.settings.get(ID, 'rollCheck'));
    let outcome = 'success';
    if (doRoll) {
      const r = await actor.skills.crafting.roll({ dc: { value: dc }, extraRollOptions: ['action:craft', `${ID}:scroll`], skipDialog: skipRollDialog });
      outcome = ['criticalFailure', 'failure', 'success', 'criticalSuccess'][r?.degreeOfSuccess ?? 2] ?? 'success';
      if (outcome === 'failure') {
        await say(`<p>${esc(t('ChatFailure', { actor: actor.name, days }))}</p>${rules}`);
        return { outcome, item: null, days, paid: null, dc };
      }
      if (outcome === 'criticalFailure') {
        const lost = tpl.price.scale(quantity).scale(0.5).scale(0.1);
        const ok = free || (await actor.inventory.removeCoins(lost));
        await say(`<p>${esc(t('ChatCritFailure', { actor: actor.name, days, lost: ok ? lost.toString() : '0' }))}</p>${rules}`);
        return { outcome, item: null, days, paid: ok && !free ? lost.toString() : null, dc };
      }
    }
    if (!free && !(await actor.inventory.removeCoins(price))) {
      throw new Error(t('Err.Coins', { actor: actor.name, price: price.toString() }));
    }
    // The scrolls count before the add tells whether an add that threw still created them: refund only when it did not.
    const src = scrollSource(tpl.item, spell, rank, quantity);
    const countOf = () => actor.itemTypes.consumable.filter((i) => i.name === src.name).reduce((n, i) => n + i.quantity, 0);
    const before = countOf();
    let added = null;
    try {
      added = await actor.inventory.add(src, { stack: true });
    } catch (e) {
      console.error(`${ID} | add failed`, e);
    }
    if (!added && countOf() >= before + quantity) {
      added = actor.itemTypes.consumable.find((i) => i.name === src.name) ?? null;
    }
    if (!added) {
      if (!free) await actor.inventory.addCoins(price);
      throw new Error(t('Err.AddFailed'));
    }
    const item = Array.isArray(added) ? added[0] : added;
    const line = free ? t('ChatFree', { actor: actor.name, quantity, item: what, days })
      : t('Chat', { actor: actor.name, quantity, item: what, price: price.toString(), days });
    await say(`<p>${esc(line)}</p>${rules}`);
    return { outcome, item, days, paid: free ? null : price.toString(), dc };
  } finally {
    busy.delete(actor.id);
  }
}

/** The dialog: rank, spell (own spells first, then the compendium), quantity, payment. */
async function openDialog(actor) {
  if (openFor.has(actor.id)) return null; // a second click while the dialog is open does nothing
  openFor.add(actor.id);
  try {
    return await runDialog(actor);
  } finally {
    openFor.delete(actor.id);
  }
}

async function runDialog(actor) {
  const t0 = performance.now();
  const templates = await scrollTemplates();
  const t1 = performance.now();
  const isGM = game.user.isGM;
  const enforce = game.settings.get(ID, 'enforce');
  const maxRank = isGM || !enforce ? 10 : maxRankFor(actor);
  const own = ownSpells(actor);
  const inter = intermissionFor(actor);
  const anySpell = isGM || !game.settings.get(ID, 'ownSpellsOnly');
  console.debug(`${ID} | dialog data: templates ${Math.round(t1 - t0)} ms`);
  const ownSources = new Set(own.map((s) => s.sourceId).filter(Boolean));
  const coins = actor.inventory.coins?.toString?.() ?? '';
  const rankOpts = templates.filter((x) => x.rank <= maxRank).map((x) =>
    `<option value="${x.rank}">${esc(t('RankOption', { rank: x.rank, level: x.level, price: x.price.toString() }))}</option>`).join('');
  const ownOpts = own.map((s) => `<option value="own:${s.id}" data-base="${s.baseRank}">${esc(`${s.name} (${s.baseRank})`)}</option>`).join('');
  // The compendium group is filled once its index arrives (8 s in a slow browser): the dialog opens at once.
  const packOptions = (pack) => pack.filter((s) => !ownSources.has(s.uuid))
    .map((s) => `<option value="uuid:${esc(s.uuid)}" data-base="${s.rank}">${esc(`${s.name} (${s.rank})`)}</option>`).join('');
  const content = `
    <div class="frscrolls">
      <div class="form-group"><label>${esc(t('Rank'))}</label><select name="rank">${rankOpts}</select></div>
      ${anySpell ? `<div class="form-group"><label>${esc(t('Search'))}</label><input type="search" name="filter" placeholder="${esc(t('SearchHint'))}" /></div>` : ''}
      <div class="form-group"><label>${esc(t('Spell'))}</label>
        <select name="spell"><option value="">${esc(t('NoSpell'))}</option>
          ${ownOpts ? `<optgroup label="${esc(t('OwnSpells'))}">${ownOpts}</optgroup>` : ''}
          ${anySpell ? `<optgroup label="${esc(t('Compendium'))}" data-pack><option value="" disabled>${esc(t('Loading'))}</option></optgroup>` : ''}
        </select></div>
      ${anySpell ? `<div class="frscrolls-drop" data-drop>${esc(t('DropHint'))}</div>` : ''}
      <div class="form-group"><label>${esc(t('Quantity'))}</label><input type="number" name="quantity" value="1" min="1" max="99" step="1" /></div>
      <label class="frscrolls-castings"><input type="checkbox" name="castings" ${isGM ? 'checked' : ''} /> <span data-castings></span></label>
      <p class="frscrolls-rules" data-rules></p>
      <p class="frscrolls-missing" data-missing></p>
      <fieldset><legend>${esc(t('Payment'))}</legend>
        <label><input type="radio" name="pay" value="full" checked /> <span data-paylabel></span></label>
        ${isGM ? `<label><input type="radio" name="pay" value="free" /> ${esc(t('Free'))}</label>` : ''}
        <p class="hint">${esc(t('Coins', { coins }))}</p>
      </fieldset>
      ${inter ? `<div class="form-group"><label>${esc(t('InterPayer'))}</label><select name="interPayer"><option value="reserve">${esc(t('PayReserve'))}</option><option value="character">${esc(t('PayCharacter'))}</option></select></div>
      <p class="hint">${esc(t('InterHint'))}</p>` : ''}
    </div>`;

  const refresh = (form) => {
    const rank = Number(form.elements.rank.value);
    const qty = Math.max(1, Math.floor(Number(form.elements.quantity.value) || 1));
    const tpl = templates.find((x) => x.rank === rank);
    form.querySelector('[data-paylabel]').textContent = t('PayFull', { price: tpl.price.scale(qty).toString() });
    const chosen = form.elements.spell.selectedOptions[0];
    const spellName = chosen?.value ? chosen.textContent.replace(/ \(\d+\)$/, '') : '…';
    form.querySelector('[data-castings]').textContent = t('Castings', { quantity: qty, spell: spellName, rank });
    form.querySelector('[data-rules]').textContent = t('Rules', { rank, level: tpl.level, dc: craftDC(tpl.level), batches: Math.ceil(qty / BATCH) });
    const missing = isGM ? [] : missingPrerequisites(actor, tpl.level);
    form.querySelector('[data-missing]').textContent = missing.length ? t(enforce ? 'MissingBlock' : 'MissingWarn', { missing: missing.join(' ; ') }) : '';
    const filter = (form.elements.filter?.value ?? '').trim().toLowerCase();
    for (const o of form.elements.spell.querySelectorAll('option')) {
      if (!o.value) continue;
      o.disabled = Number(o.dataset.base) > rank;
      o.hidden = !!filter && !o.textContent.toLowerCase().includes(filter);
    }
    const sel = form.elements.spell.selectedOptions[0];
    if (sel?.disabled) form.elements.spell.value = '';
  };

  const read = (action) => (_e, button) => {
    const f = button.form.elements;
    return { action, rank: Number(f.rank.value), spell: f.spell.value, quantity: Number(f.quantity.value), pay: f.pay.value, castings: f.castings.checked, payer: f.interPayer?.value };
  };
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: t('Title', { actor: actor.name }), icon: 'fa-solid fa-scroll' },
    classes: [ID],
    position: { width: 460 },
    content,
    render: (_event, dialog) => {
      const form = dialog.element.querySelector('form') ?? dialog.element;
      refresh(form);
      const group = form.querySelector('[data-pack]');
      if (group) {
        const t2 = performance.now();
        compendiumSpells().then((pack) => {
          group.innerHTML = packOptions(pack); // built from escaped names only
          console.debug(`${ID} | dialog data: spells ${Math.round(performance.now() - t2)} ms after opening`);
          refresh(form);
        }).catch((e) => { group.label = t('LoadFailed'); group.replaceChildren(); console.warn(`${ID} | compendium`, e); });
      }
      for (const n of ['rank', 'quantity', 'spell']) form.elements[n].addEventListener('change', () => refresh(form));
      form.elements.quantity.addEventListener('input', () => refresh(form));
      form.elements.filter?.addEventListener('input', () => refresh(form));
      const zone = form.querySelector('[data-drop]');
      if (zone) {
        zone.addEventListener('dragover', (e) => e.preventDefault());
        zone.addEventListener('drop', async (e) => {
          e.preventDefault();
          let data = null;
          try { data = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
          const doc = data?.uuid ? await fromUuid(data.uuid) : null;
          if (!scrollable(doc)) { ui.notifications.warn(t('Err.BadSpell', { spell: doc?.name ?? '?' })); return; }
          const sel = form.elements.spell;
          let opt = [...sel.options].find((o) => o.value === `uuid:${doc.uuid}`);
          if (!opt) { opt = new Option(`${doc.name} (${doc.baseRank})`, `uuid:${doc.uuid}`); opt.dataset.base = doc.baseRank; sel.add(opt); }
          sel.value = opt.value;
          zone.textContent = t('Dropped', { name: doc.name });
          refresh(form);
        });
      }
    },
    buttons: [
      { action: 'craft', label: t('Craft'), icon: 'fa-solid fa-hammer', default: true, callback: read('craft') },
      ...(inter ? [{ action: 'intermission', label: t('AddToIntermission'), icon: 'fa-solid fa-campground', callback: read('intermission') }] : []),
      { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark' },
    ],
    rejectClose: false,
  });
  if (!result || result === 'cancel') return null;
  const [kind, ref] = String(result.spell).split(/:(.*)/s);
  const spell = kind === 'own' ? actor.items.get(ref) : kind === 'uuid' ? await fromUuid(ref) : null;
  try {
    if (result.action === 'intermission') {
      const id = await planScroll(actor, inter, { rank: result.rank, spell, quantity: result.quantity, castings: result.castings, payer: result.payer });
      ui.notifications.info(t('Planned'));
      return { planned: id };
    }
    return await craftScroll(actor, { rank: result.rank, spell, quantity: result.quantity, free: result.pay === 'free', castings: result.castings });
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
}

Hooks.once('init', () => {
  const reg = (key, def) => game.settings.register(ID, key, {
    name: `FRSCROLLS.Setting.${key}.Name`, hint: `FRSCROLLS.Setting.${key}.Hint`,
    scope: 'world', config: true, type: Boolean, default: def,
  });
  reg('ownSpellsOnly', false);
  reg('enforce', true);
  reg('rollCheck', false);
  game.modules.get(ID).api = { craftScroll, planScroll, intermissionFor, openDialog, scrollTemplates, maxRankFor, craftDC, missingPrerequisites, compendiumSpells };
  console.log(`${ID} | init`);
});

// Preload at once: a click soon after joining otherwise waits for the scroll items (8.8 s measured in a slow browser).
Hooks.once('ready', () => { scrollTemplates().then(() => compendiumSpells()).catch((e) => console.warn(`${ID} | preload`, e)); });
Hooks.on('renderCharacterSheetPF2e', addButton);
