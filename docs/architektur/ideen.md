# Ideen und Abstimmung

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.
Grundlage: Spec Umzug §4,
Plan Teil 3. Stand: I1, I2 und I3 (Datenmodell, Kern,
Seite und Verwaltung, Startbestand).

## Datenmodell (Migrationen `0016_ideas` und `0035_idea_topics`)

- `idea` (Instanzdaten): Titel und Text je Sprache (`title_de`, `body_de`, `title_en`, `body_en`; mindestens ein
  Titel), Status `open|planned|done` (Oberfläche: offen, geplant, umgesetzt), `merged_into_id` für zusammengelegte
  Ideen. **Kein Urheber:** Wird ein Konto gelöscht, bleiben freigegebene Ideen ohne Urheber stehen.
- `idea_proposal` (Nutzerdaten, Abschnitt `ideas`): Vorschlag eines Kontos in dessen Sprache (`locale`), Zustand
  `pending|approved|rejected`, nach der Freigabe `idea_id`. Darüber erkennt das eigene Konto „meine Idee“; andere nie.
- `idea_vote` (Nutzerdaten, Abschnitt `ideas`): eine Stimme je Konto und Idee (Primärschlüssel `user_id, idea_id`).
- Konto löschen (Register): Stimmen und alle Vorschläge des Kontos gehen, die Ideen bleiben.
- Instanz-Schalter `ideas:enabled` in `instance_meta`, Standard aus.

## Schichten und Nutzertrennung

- Eigene Zeilen nur über `src/core/ideas/repo/ideas.ts` (jede Funktion `ctx` zuerst, Isolationstest
  `ideas.isolation.test.ts`).
- Über alle Konten nur `src/core/userdata/instance/ideas.ts` (Stimmenzahlen, offene Vorschläge, Freigeben,
  Zusammenlegen). Keine Funktion dort gibt eine Konto-ID heraus: Andere Konten und Admins sehen nur Zahlen, nie wer
  gestimmt oder vorgeschlagen hat (`ideas.test.ts` prüft alle Listen auf fremde Konto-IDs).
- Jede Funktion läuft in einer synchronen `BEGIN IMMEDIATE`-Transaktion; die Tagesgrenze zählt in derselben
  Transaktion wie das Anlegen.

## Schnittstelle für I3 (Startbestand)

Kern `src/core/ideas/ideas.ts`; Fehler als Code mit Meldung in `messages/*.json` (`errors.*`).

| Funktion | Wer | Ergebnis / Fehler |
| --- | --- | --- |
| `ideasEnabled(db?)` | Seite, Fußzeile | `boolean` (Link und Seite nur bei `true`) |
| `listIdeas(ctx)` | Konto | `IdeaView[]` nach Stimmen absteigend: `{ id, title: { de, en }, body: { de, en }, status, topics, votes, voted, mine, createdAt }`; `null` = Sprache fehlt, andere zeigen. Ausgeschaltet: `IDEAS_DISABLED`, Admins bekommen die Liste trotzdem |
| `ownProposals(ctx)` | Konto | `OwnProposal[]`: `{ id, locale, title, body, state, ideaId, createdAt, decidedAt }` |
| `listProposals(admin)` | Admin | offene Vorschläge `{ id, locale, title, body, createdAt }`, ohne Urheber |
| `setIdeasEnabled(admin, enabled)` | Admin | – |
| `approveProposal(admin, id, other?)` | Admin | `{ ideaId }`; `other = { title, body }` ergänzt die andere Sprache; nicht offen: `NOT_FOUND` |
| `rejectProposal(admin, id)` | Admin | nicht offen: `NOT_FOUND` |
| `setIdeaTopics(admin, ideaId, topics)` | Admin | Mehrfachwahl aus der festen Liste, `BAD_REQUEST`, `NOT_FOUND` |
| `setIdeaStatus(admin, ideaId, status)` | Admin | `INVALID_STATUS`, `NOT_FOUND` |
| `setIdeaText(admin, ideaId, locale, { title, body })` | Admin | leerer Titel entfernt die Sprache, außer es ist die letzte (`INVALID_TITLE`) |
| `mergeIdeas(admin, sourceId, targetId)` | Admin | Stimmen ohne Doppelte zum Ziel, Vorschläge zeigen aufs Ziel, Quelle verschwindet; gleiche oder zusammengelegte Idee: `NOT_FOUND` |

Server Actions (erstes Argument die Kontokennung, Client über `useScopedAction`):

| Action | Datei | Argumente → Daten |
| --- | --- | --- |
| `voteIdeaAction` | `src/app/_lib/idea-actions.ts` (`userAction`) | `ideaId` → `{ votes, voted: true }` |
| `unvoteIdeaAction` | dto. | `ideaId` → `{ votes, voted: false }` |
| `proposeIdeaAction` | dto. | `FormData` mit `title` (1–80), `body` (0–500) → `{ id }`; `INVALID_TITLE` (Feld `title`), `INVALID_IDEA_TEXT` (Feld `body`), `IDEA_LIMIT`, `IDEAS_DISABLED` |
| `setIdeasEnabledAction` | `src/app/_lib/admin-actions.ts` (`adminAction`) | `enabled: boolean` |
| `approveProposalAction` | dto. | `proposalId`, `FormData \| null` mit `title`/`body` der anderen Sprache (leerer Titel: keine Ergänzung) → `{ ideaId }` |
| `rejectProposalAction` | dto. | `proposalId` |
| `setIdeaTopicsAction` | dto. | `ideaId`, `IdeaTopic[]` |
| `setIdeaStatusAction` | dto. | `ideaId`, `'open' \| 'planned' \| 'done'` |
| `setIdeaTextAction` | dto. | `ideaId`, `'de' \| 'en'`, `FormData` mit `title`/`body` |
| `mergeIdeasAction` | dto. | `sourceId`, `targetId` |

- Grenzen: `IDEA_TITLE_MAX` 80, `IDEA_BODY_MAX` 500 Zeichen nach dem Trimmen, `IDEA_PROPOSALS_PER_DAY` 5 je Konto in
  den letzten 24 Stunden (Ablehnen gibt keinen Platz frei).
- I3 legt den Startbestand in derselben Transaktion an, in der `setIdeasEnabled` einschaltet, über
  `insertIdea(tx, { titleDe, titleEn, bodyDe, bodyEn })` der Instanz-Schicht, idempotent.
- **Startbestand (I3):** Beim ersten Einschalten legt die Instanz zwölf Ideen aus `src/core/ideas/seed.ts`
  und 13 Ergänzungen aus `src/core/ideas/seed-upgrade.ts` als freigegebene Ideen an, DE und EN je Titel und Text.
  Ihr Status folgt der Startpflege; die Liste enthält offene Wünsche und bereits umgesetzte Funktionen (MVP-Spec §11).
  Ein Marker `ideas:seeded` in `instance_meta` macht das idempotent: zweites
  Einschalten, Aus/Ein und ein Neustart legen nichts doppelt an. Der Bestand gehört danach der Verwaltung
  (Status, Texte, Zusammenlegen wie bei jeder Idee).

## Seite und Verwaltung (I2)

- Seite `/de/ideen` · `/en/ideas` (`src/app/[locale]/(app)/ideas/page.tsx`): nur angemeldet (`requirePageUser`), nur
  bei eingeschaltetem Schalter; sonst `PageHeader` mit dem leeren Zustand und der Meldung `IDEAS_DISABLED`.
  Baustein `IdeasList` (`src/components/app/idea-view.tsx`): Liste aus `listIdeas(ctx)` (Titel und Text in der
  Sprache der Seite, sonst die andere, `pickIdeaText` in `idea-text.ts`), Status-Badge, Stimmenzahl, Stimme geben und
  zurücknehmen über `voteIdeaAction`/`unvoteIdeaAction` mit optimistischem Zähler (`useAdminCall`),
  Vorschlagsformular über `proposeIdeaAction` (`useActionForm`, Feldfehler `INVALID_TITLE`/`INVALID_IDEA_TEXT` am
  Feld), nach dem Vorschlagen die Meldung `ideas.proposed` und `router.refresh()` für „Meine Vorschläge“
  (`ownProposals(ctx)`, nur wenn vorhanden).
- Fußzeilen-Link auf die Ideen (`app-shell.tsx`, `Lightbulb`, `ideas.footerLink`): das Layout liest
  `ideasEnabled` und gibt ihn über `main-shell.tsx` an den Rahmen; erscheint nur bei eingeschaltetem Schalter.
- Verwaltung `…/verwaltung/ideen` (`settings/admin/ideas/page.tsx`, Unter-Tab in `settings-tabs.tsx`): nur Admin
  (`requireAdminPage`), Baustein `AdminIdeas` (`admin-ideas.tsx`) mit Schalter `setIdeasEnabledAction` (`SwitchRow`),
  offene Vorschläge aus `listProposals(ctx)` mit Freigeben (Dialog ergänzt die andere Sprache,
  `approveProposalAction`, danach `router.refresh()`) und Ablehnen (`rejectProposalAction`), Ideen mit Status
  (`setIdeaStatusAction`, NativeSelect mit Rücksetzen bei Fehler), Texten je Sprache (`setIdeaTextAction`, leerer
  Titel entfernt die Sprache außer die letzte; nach dem Speichern schließt der Dialog und `router.refresh()` lädt Liste
  und Formularwerte neu) und Zusammenlegen (`mergeIdeasAction`, danach ebenso `router.refresh()`); Meldungen in einer
  Statuszeile oben (`aria-live="polite"`).
- E2E `e2e/ideas.spec.ts`: ausgeschaltet (Hinweis DE und EN, kein Fußzeilen-Link, axe), Einschalten in der
  Verwaltung, Vorschlag → Freigabe → Stimme geben und zurücknehmen, Verwaltungsadresse ohne Sitzung 307, Titel
  bearbeiten → Liste und erneut geöffnetes Formular zeigen den neuen Titel.
  Vitest für `pickIdeaText` (`idea-text.test.ts`).

## Export und Wiederherstellen

- Abschnitt `ideas` (optional): `proposals` (eigene, alle Zustände, ohne Konto-ID) und `votes` (`ideaId`, `createdAt`).
  Keine Anzahlgrenze: Vorschläge wachsen jeden Tag, die Datei begrenzt allein `RESTORE_MAX_BYTES`.
- Wiederherstellen (`restoreIdeas`) mit denselben Regeln wie im Betrieb; Vorschläge mit neuen IDs und derselben Prüfung
  wie beim Vorschlagen:
  - Entschiedene (freigegeben, abgelehnt) kommen als Historie mit ihren Zeitstempeln und werden nie wieder offen; ein
    freigegebener zeigt auf seine Idee, wenn es sie in der Instanz gibt (auch über Zusammenlegen), sonst bleibt er
    freigegeben ohne Idee. Sie gelten auch bei ausgeschaltetem Schalter (eigene Daten, erscheinen in keiner Verwaltung).
  - Offene nur bei eingeschaltetem Schalter und nur bis zur Tagesgrenze, gezählt und gestempelt mit dem Zeitpunkt des
    Wiederherstellens (importierte Zeitstempel umgehen die Grenze nicht); sie erscheinen beim Admin.
  - Stimmen nur bei eingeschaltetem Schalter und nur für bekannte Ideen.
  - Was wegfällt, meldet je eine Warnung mit Anzahl: `ideas-proposals-skipped:<n>`, `ideas-votes-skipped:<n>`.
- Stimmen und Vorschläge machen ein Konto nicht „nicht leer“: Sie kollidieren mit nichts aus einem Export.

## Themen und Startpflege (TCG-1)

Spec mit Plan.
Migration `0035_idea_topics` ergänzt `idea.topics` als JSON-Array (Standard leer).
Die feste Liste steht in `src/core/ideas/topics.ts`; der Kern validiert und entfernt doppelte Werte.
`setIdeaTopics(admin, id, topics)` und `setIdeaTopicsAction` setzen Themen ausschließlich als Admin.
`IdeaView` enthält `topics`; die Seite filtert im Client nach einem Thema und zeigt Themen als Chips.
Beim Zusammenlegen behält das Ziel seine Themen.

Stufe 1 enthält zwölf Originalideen. Stufe 2 ergänzt 13 Ideen, weist Themen zu und markiert fünf
gebaute Ideen als umgesetzt sowie die Landingpage als geplant. `upgradeIdeaSeed` läuft beim
Start in `startRuntime` und beim Einschalten in einer Transaktion: nur Marker `1` wird auf `2`
angehoben, auch wenn die Ideen gerade ausgeschaltet sind. Ohne Marker erfolgt beim Start keine
Anlage; beim ersten Einschalten entstehen beide Stufen (25 Ideen). Nur Originalideen mit
unveränderten Titeln, Texten, Status `open` und leeren Themen werden gepflegt. IDs und Stimmen
bleiben erhalten; Admin-Änderungen und zusammengelegte Ideen werden übersprungen.

Der optionale Export-Eintrag `ideas.topics` enthält `{ ideaId, topics }` für eigene Stimmen und
referenzierte Vorschläge. Er enthält keine Kontokennung. Wiederherstellen validiert die Themen,
ändert damit aber keine Instanzideen. Ältere Exporte ohne Themen bleiben gültig; ältere
Programmversionen verstehen neue Exporte mit diesem Feld nicht.
