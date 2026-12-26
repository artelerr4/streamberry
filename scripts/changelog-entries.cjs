const fs = require('fs');
const path = require('path');

const CHANGELOG_DIR = path.resolve(
  __dirname,
  '../packages/docs/content/changelog'
);

function unquote(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return null;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = text.slice(3, end).replace(/^\r?\n/, '');
  const data = {};
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const value = unquote(line.slice(colon + 1));
    if (value === 'true') data[key] = true;
    else if (value === 'false') data[key] = false;
    else data[key] = value;
  }
  return data;
}

function isoDate(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value).slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

/**
 * Hand-written changelog entries, newest first. Same payload the docs app
 * served at `/api/changelog.json`.
 */
function loadChangelogEntries({
  dir = CHANGELOG_DIR,
  includeDrafts = process.env.NODE_ENV === 'development',
} = {}) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => {
      const slug = name.replace(/\.mdx$/, '');
      const data = parseFrontmatter(
        fs.readFileSync(path.join(dir, name), 'utf8')
      );
      if (!data || !data.title || !data.date) return null;
      if (data.draft && !includeDrafts) return null;
      return {
        version: data.version ?? null,
        title: data.title,
        description: data.description ?? null,
        date: isoDate(data.date),
        url: `/changelog/${slug}`,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function writeChangelogJson(outputPath) {
  const entries = loadChangelogEntries({ includeDrafts: false });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(entries, null, 2) + '\n', 'utf8');
  return entries;
}

module.exports = {
  CHANGELOG_DIR,
  loadChangelogEntries,
  parseFrontmatter,
  writeChangelogJson,
};
