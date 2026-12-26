# Craft a Scroll (PF2e)

**Alpha, very much in progress.** It works, but expect rough edges, and keep it out of a world you care about. Foundry VTT 14 and Pathfinder 2e 8.7.2 or later. English and French.

A « Craft a Scroll » button on the character sheet's Crafting tab: choose the rank, pick the spell, pay, and the scroll
holding that spell is in the inventory.

**[Try it step by step](https://cyrilfrancois.github.io/foundryrealm/quickstart.html#scroll)** · [Roadmap](https://github.com/CyrilFrancois/foundryrealm/blob/main/ROADMAP.md)

## Install
In Foundry's **Setup** screen → **Add-on Modules** → **Install Module**, paste this in « Manifest URL », then **Install**:

```
https://github.com/CyrilFrancois/foundryrealm-scrolls/releases/latest/download/module.json
```

Then in the world: **Game Settings → Manage Modules**, tick **FoundryRealm Scrolls (PF2e)**, save. Foundry may suggest the two sister modules:
they are optional, untick them if you do not want them. Try it in a separate test world first.

## Installation (français)
Écran **Configuration** → **Modules complémentaires** → **Installer un module** : collez l'URL ci-dessus, puis
**Installer**. Dans le monde : **Paramètres du jeu → Gérer les modules**, cochez **FoundryRealm Scrolls (PF2e)**. Les deux autres modules
proposés sont facultatifs. À essayer d'abord dans un monde à part.

## What it does
- Uses the pf2e system's own scroll items and prices, and posts the days and coins to the chat.
- For players it asks for the Magical Crafting feat, the right proficiency and level, and the castings. The GM is never
  blocked and can give scrolls for free.
- Three world settings: only spells of the sheet, enforce the crafting rules, roll a Crafting check first.

## With the other modules
It needs neither of them. When they are active in the same world:
- [foundryrealm](https://github.com/CyrilFrancois/foundryrealm): realm map, hex scenes, voxels
- [foundryrealm-intermission](https://github.com/CyrilFrancois/foundryrealm-intermission): the days between two missions

With Intermission active, the dialog gains « Add to the intermission »: the scrolls become an activity there, with that
module's price, days and check. For now the two prices differ: « Craft » takes the full price at once, the intermission
half of it with a check.

## Known limits
- The search field narrows a drop-down list, which is easy to miss: open the list after typing.
- Crafting at once does not ask the GM first.

## Licence
MIT, see `LICENSE`.
