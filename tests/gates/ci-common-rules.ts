import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';

// Sicherheitsregeln für jede CI (Security-Check TCG-5, #94; Spec öffentlicher Spiegel §2.1): Actions per Commit-SHA, Basis-Images frisch,
// kein eigener Runner bei Triggern von außen, Zugangsdaten eines Checkouts nach Gebrauch entfernt. Gelten im privaten Repo und im Spiegel.
export type Step = { name?: string; id?: string; if?: unknown; run?: unknown; uses?: unknown; with?: Record<string, unknown>; env?: Record<string, unknown>; 'continue-on-error'?: unknown };
export type Job = { if?: unknown; needs?: unknown; permissions?: Record<string, string>; 'runs-on'?: unknown; 'continue-on-error'?: unknown; steps?: Step[] };
export type Workflow = { permissions?: Record<string, string>; jobs: Record<string, Job> };

export const parseWorkflow = (source: string) => load(source) as Workflow;
// `${{ … }}` und Ränder weg; alles andere zählt Zeichen für Zeichen.
export const condition = (value: unknown) => value === undefined ? undefined : String(value).trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1');

/** Workflow-Dateien des Repos; im privaten Repo dazu die des Spiegels (`mirror/overlay/`), die es nur dort gibt. */
export function workflowFiles(root = '.'): string[] {
  return ['.github/workflows', 'mirror/overlay/.github/workflows']
    .filter(dir => existsSync(join(root, dir)))
    .flatMap(dir => readdirSync(join(root, dir)).filter(f => /\.ya?ml$/.test(f)).map(f => `${dir}/${f}`));
}

/** `uses:` ohne 40-stelligen Commit-SHA mit Versionskommentar. */
export function pinViolations(source: string): string[] {
  const found: string[] = [];
  for (const line of source.split('\n').filter(l => /^\s*(?:-\s+)?uses:/.test(l))) {
    if (!/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line)) found.push(`Zeile ohne SHA und Versionskommentar: ${line.trim()}`);
  }
  // Auch über YAML, falls ein `uses` anders geschrieben steht (Fluss-Stil, Anführungszeichen).
  for (const [id, job] of Object.entries(parseWorkflow(source).jobs)) {
    for (const s of job.steps ?? []) if (s.uses !== undefined && !/@[0-9a-f]{40}$/.test(String(s.uses))) found.push(`${id}/${s.name ?? s.uses}: ${String(s.uses)}`);
  }
  return found;
}

/** Bau-Befehle (`docker build`, `docker buildx build`) ohne `--pull`; Fortsetzungszeilen werden zusammengezogen. */
export function builds(text: string) {
  return text.replace(/\\\n/g, ' ').split('\n').filter(l => /\bdocker\s+(?:buildx\s+)?build\b/.test(l));
}
export const withoutPull = (text: string) => builds(text).filter(l => !/\s--pull(?:\s|$)/.test(l));
export const runs = (workflow: Workflow) => Object.values(workflow.jobs).flatMap(j => (j.steps ?? []).map(s => String(s.run ?? ''))).join('\n');

// Security-Check TCG-5: Steht ein Job auf dem eigenen Runner (Docker-Socket), darf kein Workflow von Fremden auslösbar sein; sonst führte
// nach dem Öffentlichwerden jeder Fork-PR fremden Code dort aus.
const FOREIGN_TRIGGERS = ['pull_request', 'pull_request_target', 'pull_request_review', 'pull_request_review_comment', 'issue_comment', 'issues',
  'discussion', 'discussion_comment', 'fork', 'watch', 'workflow_run'];
export function foreignTriggersOnSelfHosted(source: string): string[] {
  const parsed = load(source) as { on?: unknown; true?: unknown; jobs?: Record<string, Job> };
  const selfHosted = Object.values(parsed.jobs ?? {}).some(job => JSON.stringify(job['runs-on'] ?? '').includes('self-hosted'));
  // YAML 1.1 liest `on` als Wahrheitswert; js-yaml nicht, beides wird geprüft.
  const on = parsed.on ?? parsed.true;
  const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on.map(String) : Object.keys((on ?? {}) as object);
  return selfHosted ? triggers.filter(t => FOREIGN_TRIGGERS.includes(t)) : [];
}

/**
 * Ein Checkout behält seine Zugangsdaten nur mit eigenem `path`, für genau einen Schritt danach; der übernächste Schritt entfernt sie
 * (`if: always()`, ohne `continue-on-error`, bearbeitet `<path>/.git/config`), und kein späterer Schritt nutzt den Checkout noch.
 */
export function credentialViolations(workflow: Workflow): string[] {
  const found: string[] = [];
  for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
    const steps = job.steps ?? [];
    steps.forEach((step, index) => {
      if (!/^actions\/checkout@/.test(String(step.uses ?? '')) || step.with?.['persist-credentials'] === false) return;
      const label = `${id}/${step.name ?? step.uses}`;
      const path = step.with?.path;
      if (typeof path !== 'string' || !path) { found.push(`${label}: Zugangsdaten ohne eigenen path`); return; }
      const cleanup = steps[index + 2];
      if (!cleanup || !String(cleanup.run ?? '').includes(`${path}/.git/config`)) found.push(`${label}: Entfernen nicht im übernächsten Schritt`);
      else {
        if (condition(cleanup.if) !== 'always()') found.push(`${id}/${cleanup.name}: Bedingung ${condition(cleanup.if)}`);
        if (cleanup['continue-on-error'] !== undefined) found.push(`${id}/${cleanup.name}: continue-on-error`);
      }
      for (const later of steps.slice(index + 3)) {
        if (String(later.run ?? '').includes(path) || JSON.stringify(later.with ?? {}).includes(path)) found.push(`${id}/${later.name}: nutzt ${path}`);
      }
    });
  }
  return found;
}
