import type { z } from 'zod';
import type { CatalogRecord, SourceKey } from '../catalog/records';
import type { GameManifest } from './game-manifest';
import type { SetBudget } from '../catalog/budget';
export type SetState = { status: 'partial' | 'complete'; itemCount: number; detailHash: string | null; detailsAt: string | null };
export type LoaderContext = {
  fetchJson(sourceId: string, url: string, opts?: { optional404?: boolean }): Promise<unknown | null>;
  known: { setState(key: SourceKey): Promise<SetState | null>; setsToRefresh(limit: number): Promise<SourceKey[]>;
    // Materialized ownership across all sets, including cards skipped this run.
    cardSets?(source: string): Promise<{ externalId: string; setKey: SourceKey }[]> };
  signal: AbortSignal; log(msg: string): void;
  budget?: SetBudget & { sourceStopped(source: string): boolean };
};
export type ProbeTarget = { source?: string; url: string; schema: z.ZodType; path?: (string | number)[] };
export type ProbeContext = { sampleSize: number; check(target: ProbeTarget): Promise<unknown | null> };
/** Exportformate anderer Apps (Spec Fremd-Import §2); der CSV-Kern erkennt sie an den Spaltennamen und nennt kein Spiel. */
export type ImportProfile = 'manabox' | 'dragonshield' | 'collectr';
export type ProfileImport = {
  /** Das Profil gehört immer zu diesem Spiel; höchstens ein Modul je Profil (Vertragstest). */ only?: boolean;
  /** Werte der Spiel-Spalte (Collectr `Category`) für dieses Spiel. */ categories?: string[];
  /** Set-Code und Nummer der Datei dürfen zuordnen; sonst bleiben sie Hinweis. */ matchSetNumber?: boolean;
  /** Druck der Datei → Variante des Moduls, sonst `undefined` (dann bleibt der Rohwert als Hinweis an der Zeile). */ variant?: (raw: string) => string | undefined;
};
export type GameModule = {
  manifest: GameManifest; load(ctx: LoaderContext): AsyncIterable<CatalogRecord>;
  imports?: Partial<Record<ImportProfile, ProfileImport>>;
  probeList?: ProbeTarget | readonly ProbeTarget[]; probeSampleSize?: number;
  probeSamples?(list: unknown, ctx: ProbeContext): Promise<void>;
};
