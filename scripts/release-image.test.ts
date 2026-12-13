import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

// scripts/release-image.sh gegen ein Docker-Double: lokale Images, eine Registry aus Dateien und ein Protokoll der Aufrufe.
// Das Double kennt nur die Aufrufformen des Skripts; jede andere Form bricht ab.
const MOCK = `#!/usr/bin/env bash
set -euo pipefail
s=$MOCK_STATE
echo "$*" >> "$s/log"
key() { local k=\${1//\\//_}; k=\${k//:/_}; echo "\${k//@/_}"; }
case "$1" in
  image)
    [[ "$2 $3 $5" == 'inspect --platform --format' ]] || { echo "Aufruf unbekannt: $*" >&2; exit 2; }
    f="$s/inspect/$(key "$7")__\${4#linux/}"
    [[ -f "$f" ]] || { echo "Error: No such image: $7" >&2; exit 1; }
    cat "$f";;
  tag) echo "$2" > "$s/tags/$(key "$3")";;
  push)
    id=$(cat "$s/tags/$(key "$2")")
    [[ -f "$s/swap" ]] && id=$(cat "$s/swap")
    cp "$s/images/\${id#sha256:}" "$s/registry/$(key "$2")";;
  buildx)
    [[ "$2 $3 $4" == 'imagetools inspect --raw' ]] || { echo "Aufruf unbekannt: $*" >&2; exit 2; }
    if [[ "$5" == *@sha256:* ]]; then f="$s/blobs/\${5##*@sha256:}"; else f="$s/registry/$(key "$5")"; fi
    [[ -f "$f" ]] || { echo "not found: $5" >&2; exit 1; }
    cat "$f";;
  pull)
    [[ "$2" == --platform ]] || { echo "Aufruf unbekannt: $*" >&2; exit 2; }
    f="$s/remote/$(key "$4")__\${3#linux/}"
    [[ -f "$f" ]] || { echo "not found: $4" >&2; exit 1; }
    cp "$f" "$s/inspect/$(key "$4")__\${3#linux/}";;
  *) echo "Aufruf unbekannt: $*" >&2; exit 2;;
esac
`;
const REPO = 'ghcr.io/frankfurth/packbinder';
const sha = (raw: string) => `sha256:${createHash('sha256').update(raw).digest('hex')}`;
const key = (ref: string) => ref.replace(/[/:@]/g, '_');
const manifest = (config: string, mediaType = 'application/vnd.oci.image.manifest.v1+json') =>
  JSON.stringify({ schemaVersion: 2, mediaType, config: { mediaType: 'application/vnd.oci.image.config.v1+json', digest: config, size: 7 }, layers: [] });
type Entry = { digest: string; architecture: string; os?: string; attestation?: boolean };
const index = (entries: Entry[]) => JSON.stringify({
  schemaVersion: 2, mediaType: 'application/vnd.oci.image.index.v1+json',
  manifests: entries.map(e => ({
    mediaType: 'application/vnd.oci.image.manifest.v1+json', digest: e.digest, size: 9,
    platform: { os: e.os ?? (e.attestation ? 'unknown' : 'linux'), architecture: e.attestation ? 'unknown' : e.architecture },
    ...(e.attestation ? { annotations: { 'vnd.docker.reference.type': 'attestation-manifest', 'vnd.docker.reference.digest': e.digest } } : {}),
  })),
});

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function docker() {
  const root = mkdtempSync(join(tmpdir(), 'release-image-'));
  dirs.push(root);
  const state = join(root, 'state');
  for (const sub of ['tags', 'images', 'registry', 'blobs', 'inspect', 'remote']) mkdirSync(join(state, sub), { recursive: true });
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin', 'docker'), MOCK);
  chmodSync(join(root, 'bin', 'docker'), 0o755);
  writeFileSync(join(state, 'log'), '');
  const file = (path: string, content: string) => writeFileSync(join(state, path), content);
  return {
    /** Lokales Image: was ein Push in die Registry legt und was `image inspect --platform` je Architektur liefert. */
    local(id: string, upload: string, platforms: Record<string, string>) {
      file(`images/${id.slice(7)}`, upload);
      for (const [arch, digest] of Object.entries(platforms)) file(`inspect/${key(id)}__${arch}`, digest);
    },
    blob(raw: string, digest = sha(raw)) { file(`blobs/${digest.slice(7)}`, raw); return digest; },
    registry(ref: string, raw: string) { file(`registry/${key(ref)}`, raw); },
    /** Was `image inspect --platform` nach einem `pull` des Verweises liefert. */
    remote(ref: string, arch: string, id: string) { file(`remote/${key(ref)}__${arch}`, id); },
    /** Ein anderer Job setzt den Tag zwischen `docker tag` und `docker push` auf ein anderes Image. */
    swapTo(id: string) { file('swap', id); },
    log: () => readFileSync(join(state, 'log'), 'utf8'),
    pushed: (ref: string) => existsSync(join(state, 'registry', key(ref))),
    run(...args: string[]) {
      return spawnSync('bash', ['scripts/release-image.sh', ...args], {
        encoding: 'utf8', env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, MOCK_STATE: state },
      });
    },
  };
}

// Klassischer Speicher: Image-ID = Config-Digest, der Push erzeugt ein einzelnes Manifest.
function classic(d: ReturnType<typeof docker>, name: string) {
  const id = sha(`config-${name}`);
  const upload = manifest(id, 'application/vnd.docker.distribution.manifest.v2+json');
  d.local(id, upload, { amd64: id });
  return { id, digest: sha(upload) };
}
// containerd: Image-ID = Index mit Plattformmanifest und Attestierung; der Push lädt genau diesen Index hoch.
function containerd(d: ReturnType<typeof docker>, name: string, arch = 'amd64') {
  const platform = d.blob(manifest(sha(`config-${name}`)));
  const attestation = d.blob(manifest(sha(`attestation-${name}`)));
  const upload = index([{ digest: platform, architecture: arch }, { digest: attestation, architecture: arch, attestation: true }]);
  const id = sha(upload);
  d.local(id, upload, { [arch]: platform });
  return { id, platform };
}

test('classic store: the pushed manifest carries the tested image ID as config and its digest is returned', () => {
  const d = docker();
  const tested = classic(d, 'a');
  const result = d.run('push', tested.id, `${REPO}:0.1.0-amd64`, 'amd64');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe(tested.digest);
});
test('containerd: the index with attestation is pushed, only the tested platform manifest is returned', () => {
  const d = docker();
  const tested = containerd(d, 'a');
  const result = d.run('push', tested.id, `${REPO}:0.1.0-amd64`, 'amd64');
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe(tested.platform);
  expect(result.stdout.trim()).not.toBe(tested.id);
  expect(d.log()).toContain(`tag ${tested.id} ${REPO}:0.1.0-amd64`);
});
test('containerd: a tag swapped between check and push turns red', () => {
  const d = docker();
  const tested = containerd(d, 'a');
  d.swapTo(containerd(d, 'other').id);
  const result = d.run('push', tested.id, `${REPO}:0.1.0-amd64`, 'amd64');
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('nicht das geprüfte Image');
});
test('classic store: a tag swapped between check and push turns red', () => {
  const d = docker();
  const tested = classic(d, 'a');
  d.swapTo(classic(d, 'other').id);
  const result = d.run('push', tested.id, `${REPO}:0.1.0-amd64`, 'amd64');
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('nicht das geprüfte Image');
});
test('an index without exactly one manifest for the architecture turns red', () => {
  const d = docker();
  const first = d.blob(manifest(sha('config-a')));
  const second = d.blob(manifest(sha('config-b')));
  for (const entries of [[{ digest: first, architecture: 'amd64' }, { digest: second, architecture: 'amd64' }], [{ digest: first, architecture: 'arm64' }]]) {
    const upload = index(entries);
    d.local(sha(upload), upload, { amd64: first });
    const result = d.run('push', sha(upload), `${REPO}:0.1.0-amd64`, 'amd64');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('linux/amd64');
  }
});
test('a registry answer that does not match its digest turns red', () => {
  const d = docker();
  const tested = containerd(d, 'a');
  d.blob(manifest(sha('config-forged')), tested.platform);
  const result = d.run('push', tested.id, `${REPO}:0.1.0-amd64`, 'amd64');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('passt nicht zu seinem Digest');
});
test('a missing tested image or a bad ID pushes nothing', () => {
  const d = docker();
  for (const id of [sha('missing'), 'packbinder:ci-1-1-amd64']) {
    const result = d.run('push', id, `${REPO}:0.1.0-amd64`, 'amd64');
    expect(result.status).toBe(1);
    expect(d.pushed(`${REPO}:0.1.0-amd64`)).toBe(false);
  }
  expect(d.log()).not.toMatch(/^(?:tag|push) /m);
});

function candidate(d: ReturnType<typeof docker>, entries?: Entry[]) {
  const amd64 = d.blob(manifest(sha('config-amd64')));
  const arm64 = d.blob(manifest(sha('config-arm64')));
  const raw = index(entries ?? [{ digest: amd64, architecture: 'amd64' }, { digest: arm64, architecture: 'arm64' }]);
  const ref = `${REPO}:0.1.0-candidate.42`;
  d.registry(ref, raw);
  d.remote(`${REPO}@${sha(raw)}`, 'amd64', amd64);
  d.remote(`${REPO}@${sha(raw)}`, 'arm64', arm64);
  return { ref, amd64, arm64, digest: sha(raw) };
}
test('pull: the candidate holds exactly the confirmed digests, both platforms are pulled by its digest', () => {
  const d = docker();
  const c = candidate(d);
  const result = d.run('pull', c.ref, c.amd64, c.arm64);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe(c.digest);
  expect(d.log()).toContain(`pull --platform linux/amd64 ${REPO}@${c.digest}`);
  expect(d.log()).toContain(`pull --platform linux/arm64 ${REPO}@${c.digest}`);
});
test('pull: a candidate with another digest, a missing platform or an extra entry turns red before pulling', () => {
  for (const variant of ['other', 'missing', 'extra'] as const) {
    const d = docker();
    const amd64 = sha('config-amd64'); const arm64 = d.blob(manifest(sha('config-arm64')));
    const other = d.blob(manifest(sha('config-other')));
    const entries: Entry[] = variant === 'other' ? [{ digest: other, architecture: 'amd64' }, { digest: arm64, architecture: 'arm64' }]
      : variant === 'missing' ? [{ digest: amd64, architecture: 'amd64' }]
        : [{ digest: amd64, architecture: 'amd64' }, { digest: arm64, architecture: 'arm64' }, { digest: other, architecture: 'arm64', attestation: true }];
    const c = candidate(d, entries);
    const result = d.run('pull', c.ref, amd64, arm64);
    expect(result.status, variant).toBe(1);
    expect(result.stderr, variant).toContain('nicht genau die geprüften Plattformen');
    expect(d.log(), variant).not.toContain('pull ');
  }
});
test('pull: a pulled platform that is not the confirmed manifest turns red; the classic config ID is accepted', () => {
  const wrong = docker();
  const c = candidate(wrong);
  wrong.remote(`${REPO}@${c.digest}`, 'arm64', sha('config-forged'));
  const result = wrong.run('pull', c.ref, c.amd64, c.arm64);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('linux/arm64');

  const classicStore = docker();
  const k = candidate(classicStore);
  classicStore.remote(`${REPO}@${k.digest}`, 'amd64', sha('config-amd64'));
  classicStore.remote(`${REPO}@${k.digest}`, 'arm64', sha('config-arm64'));
  expect(classicStore.run('pull', k.ref, k.amd64, k.arm64).status).toBe(0);
});
test('list checks a final tag like the candidate, without pulling', () => {
  const d = docker();
  const c = candidate(d);
  const ok = d.run('list', c.ref, c.amd64, c.arm64);
  expect(ok.status, ok.stderr).toBe(0);
  expect(ok.stdout.trim()).toBe(c.digest);
  expect(d.run('list', c.ref, c.arm64, c.amd64).status).toBe(1);
  expect(d.log()).not.toContain('pull ');
});
