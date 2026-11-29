// K1 (bugfix.md): Firebase Hosting serves pages at clean URLs (/join, /play,
// /host, /), which the old `**/*.html` no-cache rule never matched, so they got
// the default 1-hour cache and phones kept an old client after a deploy. The
// Next.js export's .txt route payloads (fetched on in-app navigation) had the
// same gap. This pins the header rules that fix it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

const config = JSON.parse(readFileSync(join(__dirname, '../../../firebase.json'), 'utf8')) as {
  hosting: { headers: HeaderRule[]; cleanUrls: boolean };
};
const rules = config.hosting.headers;

function cacheControlFor(source: string): string | undefined {
  return rules.find((r) => r.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value;
}

describe('firebase.json hosting cache headers (K1)', () => {
  it('serves pages at clean URLs', () => {
    expect(config.hosting.cleanUrls).toBe(true);
  });

  it.each(['/', '/join', '/play', '/host'])('marks the clean page URL %s no-cache', (source) => {
    expect(cacheControlFor(source)).toBe('no-cache');
  });

  it('marks .html files and the .txt route payloads no-cache', () => {
    expect(cacheControlFor('**/*.html')).toBe('no-cache');
    expect(cacheControlFor('**/*.txt')).toBe('no-cache');
  });

  it('keeps the hashed static bundles cached for a year', () => {
    expect(cacheControlFor('/_next/static/**')).toBe('public, max-age=31536000, immutable');
  });
});
