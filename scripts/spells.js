// The spell picker: a search box over a grid of cards, four a row. No Foundry here but the paths of its icons.
// The same file is in the Craft a Scroll and the Intermission modules, which work without each other (a test compares them).
//
// spell: { uuid, name, rank, traditions: [slug], img, own: is it on the character's sheet }
const FEATURES = "systems/pf2e/icons/features/classes";
export const TRADITION_ICON = { arcane: `${FEATURES}/arcane-bond.webp`, divine: `${FEATURES}/divine-spellcasting.webp`, occult: `${FEATURES}/occult-spellcasting.webp`, primal: `${FEATURES}/primal-spellcasting.webp` };
export const COIN_ICON = "icons/commodities/currency/coin-embossed-crown-gold.webp";
const PAGE = 48; // cards drawn at once; the next ones come as the grid is scrolled

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Text as it is compared: no accent, no case, no ligature, one space between words. */
export const fold = (s) => String(s ?? "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The spells whose name holds the text: those that start with it, then those with a word that does, then the others. */
export function searchSpells(list, query) {
  const q = fold(query);
  if (!q) return list;
  const place = (s) => { const n = fold(s.name); return n.startsWith(q) ? 0 : ` ${n}`.includes(` ${q}`) ? 1 : n.includes(q) ? 2 : 3; };
  return list.map((s) => [place(s), s]).filter(([p]) => p < 3).sort((a, b) => a[0] - b[0]).map(([, s]) => s); // stable: the list's order within each
}

/** One card. o: { rank (the scroll's), max (the highest this crafter may make), price(rank) → text, chosen, words } */
export function cardHtml(s, o) {
  const { words } = o, rank = Math.max(o.rank, s.rank), high = s.rank > o.max;
  const icons = (s.traditions ?? []).filter((x) => TRADITION_ICON[x]).map((x) => `<img src="${TRADITION_ICON[x]}" alt="${esc(words.tradition(x))}" title="${esc(words.tradition(x))}">`).join("");
  return `<button type="button" class="fr-spell" data-spell="${esc(s.uuid)}" aria-pressed="${s.uuid === o.chosen}"${high ? ` disabled title="${esc(words.tooHigh)}"` : ""}>
  <img class="fr-spell-img" src="${esc(s.img || "icons/svg/book.svg")}" alt="" loading="lazy">
  <span class="fr-spell-name">${esc(s.name)}${s.own ? ` <i class="fa-solid fa-user" title="${esc(words.own)}"></i>` : ""}</span>
  <span class="fr-spell-rank">${esc(words.rank(s.rank === rank ? s.rank : `${s.rank} → ${rank}`))}</span>
  <span class="fr-spell-traditions">${icons}</span>
  <span class="fr-spell-price"><img src="${COIN_ICON}" alt=""> ${esc(o.price(rank))}</span></button>`;
}
export const gridHtml = (list, o) => (list.length ? list.map((s) => cardHtml(s, o)).join("") : `<p class="fr-spell-none">${esc(o.words.none)}</p>`);

/**
 * Put the search box and the grid in `root`. options: { spells, rank, max, price, words, onPick(spell) }.
 * Returns { set(changes), add(spell), chosen() }: `set` redraws with a new rank, list or choice.
 */
export function mountSpells(root, options) {
  const o = { spells: [], chosen: null, ...options }, { words } = o;
  root.classList.add("fr-spells");
  root.innerHTML = `<label class="fr-spell-search"><i class="fa-solid fa-magnifying-glass"></i> <input type="search" name="filter" autocomplete="off" placeholder="${esc(words.search)}" aria-label="${esc(words.search)}"></label>
  <div class="fr-spell-grid" role="group" aria-label="${esc(words.list)}"></div><p class="fr-spell-count" role="status"></p>`;
  const box = root.querySelector("input"), grid = root.querySelector(".fr-spell-grid"), count = root.querySelector(".fr-spell-count");
  let found = [], shown = 0;
  const more = () => { const next = found.slice(shown, shown + PAGE); shown += next.length; if (next.length) grid.insertAdjacentHTML("beforeend", gridHtml(next, o)); };
  const draw = (top = false) => {
    const at = top ? 0 : grid.scrollTop, keep = top ? PAGE : Math.max(PAGE, shown);
    found = searchSpells(o.spells, box.value);
    grid.innerHTML = gridHtml(found.slice(0, keep), o);
    shown = Math.min(keep, found.length);
    grid.scrollTop = at;
    count.textContent = o.loading ? words.loading : words.count(found.length);
  };
  const pick = (uuid) => {
    const s = o.spells.find((x) => x.uuid === uuid);
    if (!s || s.rank > o.max) return;
    o.chosen = uuid;
    o.onPick?.(s);
    draw();
    grid.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  box.addEventListener("input", (e) => { e.stopPropagation(); draw(true); });
  // Enter picks the first spell found; it must not press the dialog's button
  box.addEventListener("keydown", (e) => { if (e.key !== "Enter") return; e.preventDefault(); e.stopPropagation(); const first = found.find((s) => s.rank <= o.max); if (first && box.value.trim()) pick(first.uuid); });
  grid.addEventListener("click", (e) => { const b = e.target.closest("[data-spell]"); if (b && !b.disabled) pick(b.dataset.spell); });
  grid.addEventListener("scroll", () => { if (grid.scrollTop + grid.clientHeight > grid.scrollHeight - 200) more(); });
  draw(true);
  return {
    set(changes) { Object.assign(o, changes); draw(); },
    add(s) { if (!o.spells.some((x) => x.uuid === s.uuid)) o.spells = [s, ...o.spells]; draw(); pick(s.uuid); },
    chosen: () => o.spells.find((s) => s.uuid === o.chosen) ?? null,
  };
}
