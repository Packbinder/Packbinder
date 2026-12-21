# Contributing to Packbinder

> **Deutsch:** Beiträge auf Deutsch sind genauso willkommen. Diese Anleitung ist englisch, die Entwickler-Doku
> ([docs/entwickeln.md](docs/entwickeln.md)) und die Architektur-Doku unter `docs/` sind deutsch. Es gibt keine CLA:
> Code-Beiträge stehen unter AGPL-3.0-only, Daten-Beiträge unter CC0 1.0.

Thanks for helping. There are three easy ways in: a translation, a game module or an addon. Each has a check that tells
you right away whether your contribution fits.

## Before you start

- **Ideas and bugs** go through the public repository on GitHub: bugs as issues, ideas in Discussions (category "Ideas",
  upvotes count), once the maintainers open them there.
- **Setup:** Node.js 24 and Docker. `corepack enable`, then `pnpm install --frozen-lockfile`. Starting the app and
  every test command: [developer guide](docs/entwickeln.md) (German).
- **Before every commit**, all three must pass:

  ```sh
  pnpm lint
  pnpm typecheck
  pnpm test
  ```

- **Rules for agents and the architecture boundaries** are in [AGENTS.md](AGENTS.md). They apply to people too: the
  gates under `tests/gates/` enforce most of them.

## Translation

All app texts live in `messages/de.json` and `messages/en.json`. German and English are equal: every key exists in
both, neither is empty, and both use the same ICU arguments (`{count}`, `{game}` …). Components never contain text of
their own, only keys.

- Tone: [DESIGN.md, "Voice & Tone"](DESIGN.md#voice--tone). English is plain, short, sentence case, addresses the user
  as "you", no exclamation marks. Packbinder values, it does not recommend: "Estimated value", never "sell now".
- A new language needs more than a file: a locale and translated paths in `src/i18n/routing.ts` and a wider gate. Open an
  idea first.

Check:

```sh
pnpm exec vitest run tests/gates/i18n.test.ts
```

## Game module

A game is a module under `modules/games/<id>/`; the core knows no game. The contract is
`src/core/modules/game-manifest.ts` and `src/core/modules/game-module.ts`, the record format
`src/core/catalog/records.ts`. Cardfight!! Vanguard (`modules/games/vanguard/`) is the example for a sealed-only game,
Lorcana (`modules/games/lorcana/`) for cards and sealed. Two commands carry you through: `pnpm module:new` writes the
scaffold, `pnpm module:check` checks it and names file and field of every error.

1. **Open an idea and settle the rights.** Which games Packbinder takes is decided in the idea. Sealed products and
   their prices come from Cardmarket's public product lists. Cards need a source of their own, and a new source needs a
   rights decision first: what Packbinder may load and pass on is decided in
   ADR 0001.
2. **Find the game's Cardmarket number** (`idGame`). The first category of each public product list names the game;
   this reads only the start of each list:

   ```sh
   for i in $(seq 1 30); do
     printf '%s ' "$i"
     curl -s -r 0-600 "https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_$i.json" | grep -o '"categoryName":"[^"]*"' | head -1
     echo; sleep 1
   done
   ```

3. **Write the scaffold.** It registers the module in `modules/games/index.ts` and never overwrites anything:

   ```sh
   pnpm module:new <id> --sealed --cardmarket <idGame> --name-en "<English name>" --name-de "<German name>"
   ```

   Use `--full` instead of `--sealed` for a game with cards. That scaffold has two marked gaps in `loader.ts`, the card
   source and its probe list, and fails the check until both come from a source with settled rights.
4. **Record the fixture**, the recorded answer of the product list without prices or images:

   ```sh
   pnpm exec tsx scripts/record-fixture-sealed.ts <id>
   ```

5. **Sort the categories.** `fixtures/recording.json` lists every Cardmarket category of the game. Enter each one in
   `sealedCategories.map` in `manifest.ts` with its kind (`display`, `booster`, `deck` …), or in `excluded` in
   `loader.test.ts` if it is no sealed product (lots, assembled sets, accessories).
6. **Check the module:**

   ```sh
   pnpm module:check <id>
   ```

   It checks files, registration, manifest, loader and probe list, then the contract with the recorded answers from
   `fixtures/context.ts`, and runs the module's tests with the gates for game modules. Each error is one line
   `modules/games/<id>/<file>: <field>: <message>`.
7. **Probe the real source.** This checks the probe lists against the live source (schema and samples) and builds no
   instance:

   ```sh
   pnpm catalog:package probe --games <id>
   ```

8. Run the three checks from "Before you start". A sealed game needs no other change in the repository.

A scaffold is not an accepted game: the module goes in once the idea is accepted and the checks pass. Each source lives
under `modules/sources/<id>/` and declares hosts, request spacing and which fields may go into the shared catalog
package. Details: [catalog and game modules](docs/architektur/katalog.md#neues-spiel-modul) (German).

For a game that is already in Packbinder, a real run against the source for one set, after `pnpm build`:
`pnpm exec tsx scripts/probe.ts <id> <set> /tmp/probe.json`.

## Addon

An addon adds pages and jobs on top of the core. It ships with the image under `modules/addons/<id>/`; nothing is
loaded at runtime. The template is the test addon in
[`tests/fixtures/addons/test-addon/`](tests/fixtures/addons/test-addon/index.ts).

1. **Manifest:** ID, name and description in German and English, version, core version, permissions (for example
   `entries`, `values`), own tables with the prefix `addon_<id>_`, settings as a Zod schema, allowed hosts, pages
   and jobs.
2. **Page:** a handler per declared path. It gets the bound API and returns a view model
   `{ title, blocks }` with blocks of type `text`, `table` or `stats` (`src/core/addons/page-model.ts`). The core checks
   and renders it; text always stays text.
3. **Migrations** (optional, `drizzle/`): only `CREATE`, `ALTER` and `DROP` on your own tables and indexes.
4. Register the addon in `modules/addons/index.ts` and add a test next to it, modeled on
   `tests/contract/addons.test.ts`.

An addon imports types only from `src/core/addons/public.ts`; it never gets a database or a user context. The gate
is not a sandbox, so every addon is reviewed before it goes into the repository. Details:
[addon contract](docs/architektur/addons-export.md#addon-vertrag-m4d) (German).

Check:

```sh
pnpm exec vitest run modules/addons tests/contract/addons.test.ts tests/gates/addon-surface.test.ts
```

## Commits and pull requests

- One topic per pull request. Documentation that the change makes outdated is updated in the same pull request.
- Push when the work is done and the three checks above pass locally. Every push starts the CI.
- Commit titles are short and say what changes, in German or English. Squash-merged pull requests keep the title.
- New logic with a branch, loop, parser, money or security comes with a small test.
- No new dependency for a few lines of code.
- Never commit secrets, `.env` files, real user data or real prices in fixtures.

**Where pull requests land.** The public repository is a mirror of the maintainers' working repository; `MIRROR_SOURCE`
names the commit it was exported from. Open your pull request against the mirror. A maintainer applies it to the working
repository as a patch, with you as co-author in the commit (`Co-Authored-By`), and closes the pull request with a link to the
mirror commit that contains it. The mirror is never changed directly, so your pull request shows as closed, not merged.

## Licenses of contributions

- **No CLA.** You keep your copyright.
- **Code** contributions are under [AGPL-3.0-only](LICENSE), like the rest of the code.
- **Data** contributions (catalog corrections, mappings in the data repository) are under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), so they can go into the catalog package under its
  license ([data license](catalog/LICENSE-DATA.md)).
