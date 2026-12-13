import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function assertVersion(version) {
  if (!stableVersion.test(version)) {
    throw new Error(
      `Invalid release version "${version}". Use X.Y.Z, e.g. 1.0.19.`,
    );
  }
}

function compareVersions(left, right) {
  const a = left.split('.').map(BigInt);
  const b = right.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

export function validateChangelog(source, version) {
  assertVersion(version);
  // Read the same static Markdown string used by app/changelog.tsx, without
  // executing TypeScript or requiring dependencies in the pre-build job.
  const match = source.match(/^export const CHANGELOG = `([\s\S]*)`;\s*$/);
  if (!match) {
    throw new Error(
      'Keep constants/changelog.ts as one static CHANGELOG template literal.',
    );
  }
  // Decode only literal punctuation, without evaluating the template.
  const markdown = match[1].replace(/\\[\\`$]|\\|`|\$\{/g, token => {
    if (token === '\\') throw new Error('Unsupported changelog escape.');
    if (token.startsWith('\\')) return token.slice(1);
    throw new Error('Use a static CHANGELOG template literal.');
  });

  const entries = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('## ')) {
      if (entries.length) entries.at(-1).lines.push(line);
      continue;
    }
    const header = line.match(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/);
    if (!header) throw new Error(`Invalid changelog heading: ${line}`);
    const [, entryVersion, date] = header;
    assertVersion(entryVersion);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date
    ) {
      throw new Error(`Invalid changelog date: ${date}`);
    }
    if (entries.some(entry => entry.version === entryVersion)) {
      throw new Error(`Duplicate changelog version: ${entryVersion}`);
    }
    if (
      entries.length &&
      compareVersions(entries.at(-1).version, entryVersion) <= 0
    ) {
      throw new Error(
        'Changelog versions must be ordered from newest to oldest.',
      );
    }
    entries.push({version: entryVersion, lines: []});
  }

  if (entries[0]?.version !== version) {
    throw new Error(
      `Add ## [${version}] - YYYY-MM-DD at the top of constants/changelog.ts, with business release notes.`,
    );
  }

  const sections = new Map();
  let section;
  for (const line of entries[0].lines) {
    if (!line.trim()) continue;
    if (/^### (Dodano|Naprawiono|Zmieniono|Usunięto)$/.test(line)) {
      if (sections.has(line))
        throw new Error(`Duplicate changelog section: ${line}`);
      section = [];
      sections.set(line, section);
      continue;
    }
    const bullet = line.match(/^-\s+(\S.*)$/);
    if (!section || !bullet) {
      throw new Error(
        `Invalid release note: "${line}". Use a supported section and "- Description" bullets.`,
      );
    }
    const text = bullet[1].trim();
    if (
      /^(?:todo\b|tbd\b|do uzupełnienia\b|uzupełnij\b|opis zmian$|[.\s…-]+$)/iu.test(
        text,
      )
    ) {
      throw new Error(
        `Replace the changelog placeholder with a business description: ${text}`,
      );
    }
    section.push(text);
  }
  if (!sections.size || [...sections.values()].some(items => !items.length)) {
    throw new Error(
      'Each release needs at least one business change; remove empty sections.',
    );
  }
}

function git(root, ...args) {
  return execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
}

export function runRelease(args, root = projectRoot) {
  const [command, requestedVersion, ...extra] = args;
  if (
    !['prepare', 'check', 'tag'].includes(command) ||
    extra.length ||
    (command === 'tag' && requestedVersion)
  ) {
    throw new Error('Usage: release.mjs prepare X.Y.Z | check [vX.Y.Z] | tag');
  }
  const packagePath = resolve(root, 'package.json');
  const packageSource = readFileSync(packagePath, 'utf8');
  const packageJson = JSON.parse(packageSource);
  const changelog = readFileSync(
    resolve(root, 'constants/changelog.ts'),
    'utf8',
  );

  if (command === 'prepare') {
    assertVersion(requestedVersion);
    assertVersion(packageJson.version);
    if (compareVersions(requestedVersion, packageJson.version) <= 0) {
      throw new Error(`Choose a version newer than ${packageJson.version}.`);
    }
    validateChangelog(changelog, requestedVersion);
    packageJson.version = requestedVersion;
    writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
    console.log(
      `Prepared ${requestedVersion}. Commit package.json and constants/changelog.ts, merge into main, then run pnpm release:tag.`,
    );
    return;
  }

  const tag = requestedVersion ?? `v${packageJson.version}`;
  if (tag !== `v${packageJson.version}`) {
    throw new Error(
      `Tag ${tag} does not match package.json version v${packageJson.version}.`,
    );
  }
  validateChangelog(changelog, packageJson.version);
  if (command === 'check') {
    console.log(`Validated ${tag}: version and business changelog match.`);
    return;
  }

  if (git(root, 'branch', '--show-current') !== 'main') {
    throw new Error(
      'Create release tags from main after merging the release preparation.',
    );
  }
  if (git(root, 'status', '--porcelain')) {
    throw new Error(
      'Commit or stash working tree changes before creating a release tag.',
    );
  }
  git(
    root,
    'fetch',
    '--tags',
    'origin',
    '+refs/heads/main:refs/remotes/origin/main',
  );
  if (
    git(root, 'rev-parse', 'HEAD') !== git(root, 'rev-parse', 'origin/main')
  ) {
    throw new Error(
      'Local main must match origin/main. Push or pull main before tagging.',
    );
  }
  const versions = git(root, 'tag', '--list')
    .split('\n')
    .filter(name => stableVersion.test(name.slice(1)) && name.startsWith('v'));
  if (
    versions.some(
      name => compareVersions(packageJson.version, name.slice(1)) <= 0,
    )
  ) {
    throw new Error(
      `Release ${tag} must be newer than every existing version tag.`,
    );
  }
  git(root, 'tag', '-a', tag, '-m', `Release ${tag}`);
  console.log(
    `Created ${tag}. Publish the release with: git push origin refs/tags/${tag}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    runRelease(process.argv.slice(2));
  } catch (error) {
    console.error(`Release blocked: ${error.message}`);
    process.exitCode = 1;
  }
}
