import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export interface ChangelogEntry {
  version: string | null;
  title: string;
  description: string | null;
  date: string;
  url: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseFrontmatter(
  text: string
): Record<string, string | boolean> | null {
  if (!text.startsWith('---')) return null;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return null;
  const block = text.slice(3, end).replace(/^\r?\n/, '');
  const data: Record<string, string | boolean> = {};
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

function isoDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

function candidatePaths(): { json: string[]; mdx: string[] } {
  const roots = [
    path.resolve(__dirname, '../../..'),
    path.resolve(__dirname, '../../../..'),
    process.cwd(),
  ];
  const json: string[] = [];
  const mdx: string[] = [];
  if (process.env.CHANGELOG_JSON) json.push(process.env.CHANGELOG_JSON);
  if (process.env.CHANGELOG_DIR) mdx.push(process.env.CHANGELOG_DIR);
  for (const root of roots) {
    json.push(path.join(root, 'resources', 'changelog.json'));
    mdx.push(path.join(root, 'packages/docs/content/changelog'));
  }
  return { json, mdx };
}

function readJson(file: string): ChangelogEntry[] | null {
  try {
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? (data as ChangelogEntry[]) : null;
  } catch {
    return null;
  }
}

export function loadChangelogFromDir(
  dir: string,
  includeDrafts = process.env.NODE_ENV === 'development'
): ChangelogEntry[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.mdx'))
    .map((name) => {
      const slug = name.replace(/\.mdx$/, '');
      const data = parseFrontmatter(
        fs.readFileSync(path.join(dir, name), 'utf8')
      );
      if (
        !data ||
        typeof data.title !== 'string' ||
        typeof data.date !== 'string'
      ) {
        return null;
      }
      if (data.draft && !includeDrafts) return null;
      return {
        version: typeof data.version === 'string' ? data.version : null,
        title: data.title,
        description:
          typeof data.description === 'string' ? data.description : null,
        date: isoDate(data.date),
        url: `/changelog/${slug}`,
      } satisfies ChangelogEntry;
    })
    .filter((entry): entry is ChangelogEntry => entry !== null)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Written changelog entries, newest first. */
export function loadChangelogEntries(): ChangelogEntry[] {
  const { json, mdx } = candidatePaths();
  for (const dir of mdx) {
    const entries = loadChangelogFromDir(dir);
    if (entries.length > 0) return entries;
  }
  for (const file of json) {
    const entries = readJson(file);
    if (entries && entries.length > 0) return entries;
  }
  return [];
}
