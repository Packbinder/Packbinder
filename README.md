# Packbinder

Project website: https://packbinder.com · [Build and check the website](docs/betrieb/website.md).


**English** · [Deutsch](README.de.md)

Packbinder is an open, self-hosted collection app for trading card games. It keeps single cards and sealed products of
several games in one collection and shows an estimated value with its price date, a daily history and your cost basis.
It values, it does not recommend: no buy or sell hints, no price forecasts.

Games: Pokémon, Magic: The Gathering, Disney Lorcana, Cyberpunk, Yu-Gi-Oh!, One Piece, Digimon and Riftbound (cards and sealed), Cardfight!! Vanguard (sealed).

Cyberpunk uses English prints from netdeck.gg, with French as an entry language, and Cardmarket sealed products. It has no netdeck images or USD prices. Cardmarket prices use trend first, falling back to trend-foil when trend is unavailable.
Riftbound uses English prints from Riot's official card gallery with Cardmarket sealed products and EUR prices (trend, falling back to trend-foil). Only a name with exactly one print gets a Cardmarket price automatically. No gallery images; with Riftbound on, catalog pages show Riot's required "Legal Jibber Jabber" notice.
Enable Riftbound singles only on non-commercial instances. Riot’s fan rules treat company operation as commercial and restrict apps; being free of charge alone is insufficient. The data licence grants no Riot rights.
One Piece uses Cardmarket singles and sealed products with EUR prices (trend); set and number come from the card code in the product name, the rarity from the official card list via punk-records (`? R / SP` when the prints of a code differ). Parallel, manga and reprint versions are not told apart yet. No images; with One Piece on, catalog pages show a notice on the card data and Bandai's rights.
Digimon works like One Piece: Cardmarket singles and sealed products with EUR prices (trend), set and number from the card code in the product name; rarity and set names come from the digimoncard.io API (`?` when unknown). Alternate arts are not told apart yet. No images; with Digimon on, catalog pages show a notice on the card data and Bandai's rights. Cardfight!! Vanguard has sealed products from Cardmarket only.
Yu-Gi-Oh! uses Cardmarket products and EUR prices, with print numbers, rarities and locally cached images from YGOPRODeck. Unresolved rarities start with `?`. Print mapping is maintained with `pnpm map:yugioh`; the app never calls the price-matching endpoint.
The app runs in German and English. It is free software under AGPL-3.0, without paywall, subscription or ads.

## Start

The public image is `ghcr.io/packbinder/packbinder`. You can also build it from a
checkout under the same name, and the commands below work unchanged:
`docker build -t ghcr.io/packbinder/packbinder:latest .`

The public image is built and tested by the CI of this code mirror when maintainers dispatch a version.
The mirror receives no Git tags ([CONTRIBUTING](CONTRIBUTING.md)).

With `docker run`:

```sh
docker run -d --name packbinder -p 127.0.0.1:3000:3000 -v packbinder-data:/data --restart unless-stopped ghcr.io/packbinder/packbinder:latest
```

With Docker Compose, save this as `compose.yaml` and run `docker compose up -d`:

```yaml
services:
  packbinder:
    image: ghcr.io/packbinder/packbinder:latest
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - packbinder-data:/data
    # environment:
    #   BASE_URL: https://cards.example.org
    restart: unless-stopped

volumes:
  packbinder-data:
    name: packbinder-data
```

Open `http://localhost:3000`. The health check answers at `/api/health` (`status` and `db`; version, price files and images only for an admin session).

The port is bound to this computer only (`127.0.0.1:`), because the first account becomes admin (below). Once
your own account exists, put a reverse proxy in front that sets `X-Forwarded-For` (for example Caddy) and publish
through it; without one, clients choose their own address for the sign-in limit.

- The image is built for amd64 and arm64. It runs as user `node` (UID/GID 1000) and keeps all data in `/data`.
- A new Docker volume gets the right owner by itself. A bind mount must belong to UID 1000 and be writable; otherwise
  the start stops with a message.
- Keep the data folder on a **local file system** (Docker volume or local path, also on a NAS). **Not on NFS or SMB:**
  SQLite's write-ahead log and locks are not reliable there.
- Only one instance may use a data folder. Packbinder locks it with `packbinder.lock`; do not remove that file while the
  app runs.
- Set `BASE_URL` to the address in the browser, including the port: with `-p 8080:3000` that is
  `-e BASE_URL=http://localhost:8080`, behind a reverse proxy your own domain. Uploads (restore, themes) are only
  accepted from that address.

## First account

**The first account becomes admin.** On an empty instance the first sign-up always works, even with registration
closed; the sign-in page leads straight to sign-up (`/en/register`). It asks for a **setup code**: every start without an
account prints it to the log (`docker logs packbinder`, line `Packbinder: Einrichtungscode für das erste Konto: ABCD-EFGH-JKLM`)
and keeps it in the file `setup-code` in the data folder. After the first sign-up the code is used up and the file is gone.
Create your own account before you make the instance reachable from outside anyway.

After sign-up, the setup assistant (`/en/setup`) asks for language, country and currency, the games you collect, how
many prices to keep, and who may register. Games stay off until you turn them on there or later in
**Settings → Administration → Instance**. Every instance always keeps at least one admin.

Mail goes either through [Resend](https://resend.com) (`RESEND_API_KEY`) or through your own SMTP server (`SMTP_URL`), never both. Without either the app sends no mail. Users who forget their password ask the admin, who sets a new one. Open registration requires a mail transport and `MAIL_FROM`; new accounts must verify their email before signing in. The first account is verified and signed in immediately without email. Existing accounts are verified during the update. [Registration operations (German)](docs/betrieb/registrierung.md).

With mail set up, each account can switch on a monthly report in **Settings → Account**: at the start of every month (daily job at 06:37 in `TZ`, catching up on missed days) a short text email with last month's value, change, new items, number of sales and top movers, never purchase prices, cost or profit. Every report has a link to unsubscribe without signing in. Without a mail transport the switch stays off.

You can add up to ten passkeys in **Settings → Account**, within ten minutes of signing in. Sign in with your fingerprint, face, device PIN or password manager; your password remains available. Passkeys belong to the hostname in `BASE_URL` and need no additional environment variable. A password reset removes the account's passkeys. Passkeys are not included in exports. Expired sessions and authentication challenges are removed daily.

## Configuration

Packbinder reads its settings only from environment variables (`docker run -e NAME=value` or `environment` in Compose).
An invalid value stops the start with the variable name and the allowed values.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:<PORT>` | Public HTTP or HTTPS address of the instance. Uploads must come from it, mails link to it |
| `PORT` | `3000` | Port, whole number 1–65535; change the port mapping with it |
| `HOSTNAME` | `0.0.0.0` | Address the server listens on |
| `TZ` | `Europe/Berlin` | IANA time zone for the daily jobs |
| `DATA_DIR` | `/data` | Data folder on a local file system |
| `REGISTRATION_OPEN` | `false` | `true` or `false`: default for new sign-ups until an admin opens or closes registration in the app; opening requires a mail transport (`RESEND_API_KEY` or `SMTP_URL`) and `MAIL_FROM` |
| `SIGNUP_LIMIT_PER_HOUR` | `20` | Maximum new accounts per hour, whole number from 1 |
| `ENTRY_LIMIT_PER_HOUR` | `600` | New collection entries per account and UTC hour; merging does not count |
| `PRODUCT_LIMIT_PER_HOUR` | `20` | Own products per account and UTC hour |
| `PHOTO_LIMIT_PER_HOUR` | `30` | Own photos per account and UTC hour (at most 2,000 per account) |
| `CONFIRM_LIMIT_PER_HOUR` | `30` | Confirmations of other users' products per account and UTC hour |
| `BETTER_AUTH_SECRET` | generated | Session secret, at least 32 characters. If unset, the first start writes `<DATA_DIR>/auth-secret` (mode `0600`) and uses it from then on |
| `RESEND_API_KEY` | not set | Your own [Resend](https://resend.com) key for mail (email verification, password reset and the monthly report, in the account's language) |
| `SMTP_URL` | not set | Your own SMTP server instead of Resend, for the same mail: `smtp://user:password@host:587` (STARTTLS required) or `smtps://user:password@host:465` (TLS from the start); credentials URL-encoded, no path or query. Never together with `RESEND_API_KEY`. The certificate is always verified |
| `SMTP_INSECURE` | `false` | `true`: `smtp://` without TLS, only for a local relay (such as `smtp://localhost:25`); not with `smtps://` |
| `MAIL_FROM` | not set | Sender address; required together with `RESEND_API_KEY` or `SMTP_URL` |
| `TRUSTED_IP_HEADER` | (empty) | Header carrying the client address behind your proxy, for the sign-in limit per address, e.g. `cf-connecting-ip` behind Cloudflare. Set it only if your proxy always sets the header: otherwise clients can choose it. Empty: `X-Forwarded-For` with exactly one address |
| `RESTORE_MAX_BYTES` | `20971520` | Maximum size of a restore file in bytes (20 MiB), whole number from 1; can only be lowered |
| `PRICE_MAX_AGE_DAYS` | `7` | After failed price downloads, the last good prices count for this many days (0–365), with a notice |
| `CATALOG_UPDATE` | `true` | `false` turns off the daily catalog run (04:23 in `TZ`) and its catch-up; admins can still start it by hand |
| `CATALOG_PACKAGE` | `on` | `on` or `off`: use the signed catalog package (bundled and downloaded). `off` also stops the download; sources keep working |
| `CATALOG_URL` | `https://data.packbinder.com/catalog/v1/` | Where the daily run downloads new catalog packages; `off` stops only the download. `https://` only (`http://` on loopback for tests) |
| `IMAGE_CACHE_MAX_MB` | not set | Limit for copied card images in `<DATA_DIR>/images/catalog/`, whole number of MB from 1. When exceeded, the images shown least recently are removed. Unset: no limit |
| `IMAGE_MIN_FREE_MB` | `2048` | Image downloads stop while less than this many MB are free on the disk of `DATA_DIR`; administration and `/api/health` (admin session) show the reason |
| `IMAGE_MIRROR_URL` | not set | Optional image mirror by Packbinder ID (`<url>/<itemId>/<size>.webp`): first for cards (2 s timeout, paused for a minute after three failures), last for sealed products after shared photos and TCGplayer. `https://` only |
| `IMAGE_MIRROR_TOKEN` | not set | Bearer token for `IMAGE_MIRROR_URL`; without it the mirror stays off |
| `CATALOG_PACKAGE_DIR` | image: `/app/catalog/package` | Bundled catalog package, never changed by the app. Downloads go to `<DATA_DIR>/catalog/packages/` |
| `CATALOG_PUBLIC_KEYS` | image: `/app/catalog/keys` | Trusted Ed25519 keys for packages (`*.pub`, blocked keys in `revoked.txt`) |
| `WORKER_DIR` | image: `/app/dist/worker` | Folder of the bundled background worker |
| `MIGRATIONS_DIR` | image: `/app/drizzle` | Folder of the database migrations |

Leave the last four as they are when you use the image. Outside the image they default to folders below the working
directory ([developer guide](docs/entwickeln.md), German).

## Update

Back up first, then pull the new image, then start again. Database migrations run on start; a new version can skip
several releases.

With `docker run`:

```sh
docker stop packbinder
docker run --rm -v packbinder-data:/data:ro -v "$PWD":/backup busybox \
  tar czf /backup/packbinder-$(date +%F).tar.gz -C /data .
docker pull ghcr.io/packbinder/packbinder:latest
docker rm packbinder
docker run -d --name packbinder -p 127.0.0.1:3000:3000 -v packbinder-data:/data --restart unless-stopped ghcr.io/packbinder/packbinder:latest
```

Start the new container with exactly the command you used before, including every `-e` option and mount; options
you leave out fall back to their defaults.

With Compose: `docker compose stop`, back up the volume `packbinder-data` with the same `busybox` command (the
`name:` in `compose.yaml` keeps that name), then `docker compose pull` and
`docker compose up -d`.

Going back to an older version needs the backup from before the update. An older image does not undo migrations.

## Backup

Packbinder does not back itself up. Back up the whole data folder:

- `packbinder.sqlite`: accounts, collections, catalog, daily values; daily.
- `auth-secret`: once and after every change; without it all sessions end. An empty or unreadable file stops the start.
- `prices/<game>.sqlite`: price files per game; at least weekly.
- `images/user/` and `images/shared/`: own and shared photos; together with the main file. `images/catalog/` (copies of card images) is downloaded again by the instance and does not need a backup.

While the app is stopped, a copy of the folder is enough (as in the update above). While it runs, use the SQLite backup
API. Commands, restore and health checks: [backup guide](docs/betrieb/sicherung.md) (German).

Every user can also download their own collection as JSON or CSV under **Settings → Data** and restore the JSON into an
empty account. Under **Collection → To resolve → Import a file** Packbinder accepts a CSV file: its own export, your own table
or the unchanged CSV export of ManaBox, Dragon Shield or Collectr. Every row lands in the list for you to confirm; Magic cards
from ManaBox and Dragon Shield are found in the catalog by set and number.

## Catalog and package download

The public image `ghcr.io/packbinder/packbinder` has no embedded catalog package. After setup, its first full catalog run
downloads the signed package from `CATALOG_URL` (default `https://data.packbinder.com/catalog/v1/`). The private deploy
image embeds the latest checked package. Without a reachable download or an embedded package, a full run still fetches
the enabled sources directly; available records populate the catalog, and the download is retried on the next full run.
Package-only runs do not fetch sources or download a package. Lorcana and Cyberpunk carry only IDs in the package;
their sets and cards need the source fetch. Cyberpunk uses netdeck.gg, enabled by default.

Every day at 04:23 (`TZ`) the catalog run:

1. downloads the newest signed package from `CATALOG_URL`;
2. reads in the newest valid package, bundled or downloaded, never one older than the current;
3. updates the turned-on games from their sources.

The app checks the signature against the keys in `CATALOG_PUBLIC_KEYS` before it reads anything else. A failed download
keeps the current package. **Settings → Administration → Instance → Catalog package** shows the version, where it came
from and the last download error. Until `data.packbinder.com` is live, the download reports a network error;
`CATALOG_URL=off` turns it off. A mirror is any `https://` address with the same files; the keys still guarantee the
content.

## Prices and sources

Prices come from public price lists, never from scraping:

| Source | Used for | Default |
| --- | --- | --- |
| Cardmarket (price guide and product lists) | Prices in EUR, sealed products, product IDs | on |
| TCGplayer via TCGCSV | Prices in USD for Pokémon, Magic and Lorcana, English cards only | off; the app shows a legal note when you turn it on |
| TCGdex · MTGJSON · LorcanaJSON · Riot card gallery · punk-records · digimoncard.io | Card catalog of Pokémon · Magic · Lorcana · Riftbound · rarities of One Piece · rarities and set names of Digimon | on |
| netdeck.gg | Cyberpunk sets and cards | on |

Prices download daily at 06:41 (`TZ`) and stay on your instance: no export, no feed. A missing price shows as "no
value", never as 0. Admins turn sources on and off under **Settings → Administration**. Which source may be used how,
and why, is decided in ADR 0001 (German).

## Images

Images are off by default. Turn them on during setup or under **Settings → Administration → Instance → Images**, with a
switch per source. The instance downloads each image shown once from its source and serves it itself afterwards; you check
copyright yourself. Sources: TCGdex (Pokémon), Scryfall (Magic), LorcanaJSON (Lorcana, not endorsed by Disney or
Ravensburger), for sealed products photos shared by accounts, TCGplayer via TCGCSV (only with TCGCSV on) and optionally your own
image mirror (`IMAGE_MIRROR_URL`, `IMAGE_MIRROR_TOKEN`). Every account can upload its own photos to its entries; only it sees them
until another account confirms sharing one as catalog image.

The interface does not offer prefetching. To fetch all images of a game, stop the app and run
`docker run --rm -v <volume>:/data packbinder:<tag> node dist/images/prefetch.mjs --game <game> [--size large]` (in a checkout
`pnpm images:prefetch --game <game>`): one image per request with at least one second between requests; it can be stopped and
resumes on the next run. Details: [images](docs/architektur/bilder.md) (German).

## Licenses

- **Code:** [AGPL-3.0-only](LICENSE). If you run a changed version for others, you share your changes.
- **Catalog data:** [CC BY-NC 4.0](catalog/LICENSE-DATA.md) for our own fields and the compilation. Fields from a
  source keep that source's license; the MIT texts of TCGdex and MTGJSON ship in the package.
- **IDs are free:** Packbinder IDs, the ID register and the mapping between IDs and source keys may be used by anyone,
  also commercially, solely within Packbinder’s rights; third-party rights remain unaffected ([ADR 0002](docs/adr/0002-katalog-ids-und-zuordnungsmuster.md), German).

Want to help? See [CONTRIBUTING](CONTRIBUTING.md).
