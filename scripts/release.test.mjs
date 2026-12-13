import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {runRelease, validateChangelog} from './release.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const notes = (
  body = '### Naprawiono\n- Poprawiono formatowanie odpowiedzi asystenta',
  version = '1.0.19',
  date = '2026-12-12',
) =>
  `export const CHANGELOG = \`# Historia zmian\n\n## [${version}] - ${date}\n${body}\n\`;\n`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wiewiorka-release-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  mkdirSync(join(dir, 'constants'));
  writeFileSync(join(dir, 'package.json'), '{"version":"1.0.18"}\n');
  writeFileSync(join(dir, 'constants/changelog.ts'), notes());
  return dir;
}

function git(dir, ...args) {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function repository(t) {
  const dir = fixture(t);
  const remote = `${dir}/remote.git`;
  git(dir, 'init', '--initial-branch=main');
  git(dir, 'config', 'user.name', 'Release Test');
  git(dir, 'config', 'user.email', 'release@example.com');
  git(dir, 'config', 'tag.gpgSign', 'false');
  git(dir, 'config', 'commit.gpgSign', 'false');
  git(dir, 'init', '--bare', remote);
  git(dir, 'remote', 'add', 'origin', remote);
  // Keep the disposable bare remote out of the fixture's working tree.
  writeFileSync(join(dir, '.gitignore'), 'remote.git/\n');
  runRelease(['prepare', '1.0.19'], dir);
  git(dir, 'add', '.');
  git(dir, 'commit', '-m', 'Prepare release');
  git(dir, 'push', '-u', 'origin', 'main');
  return dir;
}

test('accepts release notes in each section supported by the app', () => {
  for (const section of ['Dodano', 'Naprawiono', 'Zmieniono', 'Usunięto']) {
    validateChangelog(
      notes(`### ${section}\n- Usprawniono obsługę wydatków`),
      '1.0.19',
    );
  }
});

test('accepts new release notes above the existing business changelog', () => {
  const existing = readFileSync(join(root, 'constants/changelog.ts'), 'utf8');
  const version = JSON.parse(
    readFileSync(join(root, 'package.json'), 'utf8'),
  ).version;
  const nextVersion = `${BigInt(version.split('.')[0]) + 1n}.0.0`;
  const updated = existing.replace(
    '# Historia zmian',
    `# Historia zmian\n\n## [${nextVersion}] - 2026-12-12\n### Naprawiono\n- Poprawiono obsługę wydatków\n`,
  );
  validateChangelog(updated, nextVersion);
});

test('rejects missing, duplicate, malformed and empty business release notes', () => {
  const invalid = [
    [notes(), '1.0.20', /at the top/],
    [notes(''), '1.0.19', /at least one business change/],
    [notes('### Dodano'), '1.0.19', /empty sections/],
    [notes('### Dodano\n- '), '1.0.19', /Invalid release note/],
    [notes('### Added\n- New feature'), '1.0.19', /Invalid release note/],
    [notes('- Brak sekcji'), '1.0.19', /Invalid release note/],
    [notes('### Dodano\nOpis bez punktora'), '1.0.19', /Invalid release note/],
    [notes('### Dodano\n- TODO: opis'), '1.0.19', /placeholder/],
    [notes('### Dodano\n- ...'), '1.0.19', /placeholder/],
    [
      notes('### Dodano\n- Usprawnienie\n### Dodano\n- Inne usprawnienie'),
      '1.0.19',
      /Duplicate changelog section/,
    ],
    [
      notes('### Dodano\n- Usprawnienie\n### Naprawiono'),
      '1.0.19',
      /empty sections/,
    ],
    [
      notes(undefined, '1.0.19', '2026-02-30'),
      '1.0.19',
      /Invalid changelog date/,
    ],
    [
      notes().replace('2026-12-12', '12-12-2026'),
      '1.0.19',
      /Invalid changelog heading/,
    ],
    [
      notes('### Dodano\n- Usprawnienie\n## [1.0.19] - 2026-12-11'),
      '1.0.19',
      /Duplicate changelog version/,
    ],
    [
      notes('### Dodano\n- Usprawnienie\n## [1.0.20] - 2026-12-11'),
      '1.0.19',
      /newest to oldest/,
    ],
    [
      notes().replace('asystenta', '${process.env.NOTES}'),
      '1.0.19',
      /static CHANGELOG/,
    ],
  ];
  for (const [source, version, expected] of invalid) {
    assert.throws(() => validateChangelog(source, version), expected);
  }
});

test('rejects an escaped newline that leaves an empty changelog bullet', () => {
  const source = notes('### Naprawiono\n- \\nPoprawiono wydatki');
  assert.throws(() => validateChangelog(source, '1.0.19'), /escape/i);
});

test('accepts literal escapes but rejects interpolation after a backslash pair', () => {
  validateChangelog(
    notes('### Dodano\n- Opis \\`\\\\n\\` i \\${kwota}'),
    '1.0.19',
  );
  assert.throws(
    () => validateChangelog(notes('### Dodano\n- \\\\${kwota}'), '1.0.19'),
    /static CHANGELOG/,
  );
});

test('rejects prereleases, leading zeros and malformed version names', () => {
  for (const version of [
    'v1.0.19',
    '1.0.19-rc.1',
    '01.0.19',
    '1.0',
    '1.0.19+build',
    '../x',
  ]) {
    assert.throws(
      () => validateChangelog(notes(), version),
      /Invalid release version/,
    );
  }
});

test('prepare updates only the version, without creating a commit or tag', t => {
  const dir = fixture(t);
  runRelease(['prepare', '1.0.19'], dir);
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')),
    {version: '1.0.19'},
  );
  assert.equal(
    readFileSync(join(dir, 'constants/changelog.ts'), 'utf8'),
    notes(),
  );
});

test('failed preparation leaves package.json unchanged', t => {
  const dir = fixture(t);
  const before = readFileSync(join(dir, 'package.json'), 'utf8');
  for (const version of [
    '1.0.18',
    '1.0.17',
    '1.0.20',
    '1.0.19-rc.1',
    undefined,
  ]) {
    assert.throws(() => runRelease(['prepare', version], dir));
    assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), before);
  }
});

test('check requires matching tag, package version and valid changelog', t => {
  const dir = fixture(t);
  assert.throws(() => runRelease(['check', 'v1.0.19'], dir), /does not match/);
  assert.throws(() => runRelease(['check'], dir), /at the top/);
  runRelease(['prepare', '1.0.19'], dir);
  runRelease(['check', 'v1.0.19'], dir);
  runRelease(['check'], dir);
  assert.throws(() => runRelease(['check', '1.0.19'], dir), /does not match/);
  assert.throws(() => runRelease(['check', 'v1.0.20'], dir), /does not match/);
  assert.throws(
    () => runRelease(['check', 'v1.0.19-rc.1'], dir),
    /does not match/,
  );
});

test('CLI reports invalid release metadata with a nonzero exit code', t => {
  const dir = fixture(t);
  // A subprocess exercises the real CLI and resolves fixture files as a copy
  // of the production script would in EAS.
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(
    join(dir, 'scripts/release.mjs'),
    readFileSync(join(root, 'scripts/release.mjs')),
  );
  const result = spawnSync(
    process.execPath,
    ['scripts/release.mjs', 'check', 'v1.0.18'],
    {cwd: dir, encoding: 'utf8'},
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Release blocked: Add ## \[1\.0\.18\]/);
});

test('tag creates an annotated local tag only after validation on published main', t => {
  const dir = repository(t);
  const head = git(dir, 'rev-parse', 'HEAD');
  runRelease(['tag'], dir);
  assert.equal(git(dir, 'cat-file', '-t', 'refs/tags/v1.0.19'), 'tag');
  assert.equal(git(dir, 'rev-parse', 'v1.0.19^{}'), head);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(git(dir, 'ls-remote', '--tags', 'origin'), '');
  assert.throws(() => runRelease(['tag'], dir), /newer than every existing/);
});

test('tag refuses a dirty tree, another branch, or unpushed main', t => {
  const dir = repository(t);
  writeFileSync(join(dir, 'untracked.txt'), 'unfinished');
  assert.throws(() => runRelease(['tag'], dir), /working tree changes/);
  rmSync(join(dir, 'untracked.txt'));
  git(dir, 'switch', '-c', 'feature');
  assert.throws(() => runRelease(['tag'], dir), /from main/);
  git(dir, 'switch', 'main');
  git(dir, 'commit', '--allow-empty', '-m', 'Not pushed');
  assert.throws(() => runRelease(['tag'], dir), /must match origin\/main/);
  assert.equal(git(dir, 'tag', '--list'), '');
});

test('tag refreshes stale origin/main even when fetch tracks only feature', t => {
  const dir = repository(t);
  const remote = join(dir, 'remote.git');
  git(remote, 'branch', 'feature', 'main');
  git(dir, 'remote', 'set-branches', 'origin', 'feature');
  git(dir, 'switch', '-c', 'advance-main');
  git(dir, 'commit', '--allow-empty', '-m', 'Advance remote main');
  git(remote, 'fetch', dir, 'advance-main:refs/heads/main');
  git(dir, 'switch', 'main');
  assert.equal(
    git(dir, 'rev-parse', 'origin/main'),
    git(dir, 'rev-parse', 'HEAD'),
  );

  assert.throws(() => runRelease(['tag'], dir), /must match origin\/main/);
  assert.equal(
    git(dir, 'rev-parse', 'origin/main'),
    git(remote, 'rev-parse', 'main'),
  );
  assert.equal(git(dir, 'tag', '--list'), '');
});

test('tag fetches remote tags and rejects an already published or newer version', t => {
  const dir = repository(t);
  git(dir, 'tag', 'v1.0.20');
  git(dir, 'push', 'origin', 'refs/tags/v1.0.20');
  git(dir, 'tag', '-d', 'v1.0.20');
  assert.throws(() => runRelease(['tag'], dir), /newer than every existing/);
  assert.equal(git(dir, 'tag', '--list'), 'v1.0.20');
});

test('EAS ancestry guard accepts a shallow main checkout and rejects a feature commit', t => {
  const dir = repository(t);
  git(dir, 'commit', '--allow-empty', '-m', 'Another main commit');
  git(dir, 'push', 'origin', 'main');
  const workflow = readFileSync(
    join(root, '.eas/workflows/create-production-builds.yml'),
    'utf8',
  );
  const guard = workflow
    .match(/run: \|\n((?:          .*(?:\n|$))+)/)[1]
    .replace(/^          /gm, '');
  const clone = join(dir, 'shallow');
  git(
    dir,
    'clone',
    '--depth=1',
    '--branch=main',
    `file://${dir}/remote.git`,
    clone,
  );
  assert.equal(git(clone, 'rev-parse', '--is-shallow-repository'), 'true');
  execFileSync('sh', ['-ec', guard], {cwd: clone, stdio: 'pipe'});
  git(clone, 'switch', '-c', 'feature');
  git(
    clone,
    '-c',
    'user.name=Release Test',
    '-c',
    'user.email=release@example.com',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '--allow-empty',
    '-m',
    'Feature only',
  );
  const rejected = spawnSync('sh', ['-ec', guard], {
    cwd: clone,
    encoding: 'utf8',
  });
  assert.equal(rejected.status, 1);
});
