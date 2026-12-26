import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { setupI18n } from '@lingui/core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = join(root, 'src/locales');
const require = createRequire(join(root, 'package.json'));

function packageRoot(resolve, specifier) {
  let dir = dirname(resolve(specifier));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      const name = JSON.parse(readFileSync(manifest, 'utf8')).name;
      if (name === specifier) return dir;
    }
    dir = dirname(dir);
  }
  throw new Error(`Could not find package root for ${specifier}`);
}

const linguiCliRoot = packageRoot(require.resolve, '@lingui/cli');
const requireCli = createRequire(join(linguiCliRoot, 'package.json'));
const requireCore = createRequire(
  join(packageRoot(require.resolve, '@lingui/core'), 'package.json')
);
const linguiBin = join(linguiCliRoot, 'dist/lingui.js');

function snapshotLocales(from, to) {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

function localeFiles(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.po') || name.endsWith('.pot'))
    .sort();
}

function catalogsDiffer(a, b) {
  const left = localeFiles(a);
  const right = localeFiles(b);
  if (left.join() !== right.join()) return true;
  return left.some(
    (name) =>
      readFileSync(join(a, name), 'utf8') !== readFileSync(join(b, name), 'utf8')
  );
}

function runLingui(args, failure) {
  // Invoke the CLI through Node so Windows does not need to spawn pnpm.cmd.
  const result = spawnSync(process.execPath, [linguiBin, ...args], {
    cwd: root,
    encoding: 'utf8',
  });
  if (result.error || result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    if (result.error) process.stderr.write(`${result.error.message}\n`);
    throw new Error(failure);
  }
}

function extractCatalogs() {
  runLingui(['extract', '--clean'], 'lingui extract failed');
  runLingui(['extract-template'], 'lingui extract-template failed');
}

async function unresolvedMessages() {
  const { compileMessage } = await import(
    pathToFileURL(requireCore.resolve('@lingui/message-utils/compileMessage'))
      .href
  );
  const { getConfig } = await import(
    pathToFileURL(requireCli.resolve('@lingui/conf')).href
  );
  const { getCatalogs } = await import(
    pathToFileURL(require.resolve('@lingui/cli/api')).href
  );
  const config = getConfig({
    cwd: root,
    configPath: join(root, 'lingui.config.ts'),
  });
  const catalogs = await getCatalogs(config);
  const catalog = catalogs[0];
  const source = await catalog.getTranslations(config.sourceLocale, {
    fallbackLocales: config.fallbackLocales,
    sourceLocale: config.sourceLocale,
  });
  const ids = Object.keys(source.messages);
  const unresolved = [];
  for (const locale of config.locales) {
    const { messages } = await catalog.getTranslations(locale, {
      fallbackLocales: config.fallbackLocales,
      sourceLocale: config.sourceLocale,
    });
    const i18n = setupI18n();
    i18n.setMessagesCompiler(compileMessage);
    i18n.loadAndActivate({ locale, messages });
    for (const id of ids) {
      const text = i18n._(id);
      if (!text || text === id) unresolved.push({ locale, id, text });
    }
  }
  return unresolved;
}

const backup = mkdtempSync(join(tmpdir(), 'web-i18n-'));
snapshotLocales(localesDir, backup);
let stale = false;
try {
  extractCatalogs();
  stale = catalogsDiffer(backup, localesDir);
} finally {
  snapshotLocales(backup, localesDir);
  rmSync(backup, { recursive: true, force: true });
}

if (stale) {
  console.error(
    'Web locale catalogs are out of date with the source strings.\n' +
      'Production builds keep only Lingui message IDs, so missing catalog entries show as hashes such as Ri2H0Q.\n' +
      'Run `pnpm -F @aiostreams/web i18n:extract` and commit the updated catalogs.'
  );
  process.exit(1);
}

const unresolved = await unresolvedMessages();
if (unresolved.length) {
  console.error(
    'Some messages still resolve to raw Lingui IDs after compiling catalogs with the source-locale fallback:'
  );
  for (const item of unresolved.slice(0, 20)) {
    console.error(`  ${item.locale} ${item.id} -> ${JSON.stringify(item.text)}`);
  }
  if (unresolved.length > 20) {
    console.error(`  … ${unresolved.length - 20} more`);
  }
  process.exit(1);
}

console.log('Web locale catalogs match the source strings.');
