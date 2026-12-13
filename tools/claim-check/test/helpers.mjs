import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { htmlToText } from '../src/source.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const PAGE_HTML = readFileSync(join(here, 'fixtures', 'page.html'), 'utf8');
export const PAGE_TEXT = htmlToText(PAGE_HTML);

export const EVENT = {
  id: 999,
  slug: 'example-evacuation',
  title: 'Example Evacuation',
  date: '1776-03-17',
  type: 'military',
  description: 'Gen. Howe evacuated some 8,900 troops and 1,100 Loyalists. The fleet numbered 120 ships.',
  significance: 'It ended the siege.',
  source: { label: 'Example page', url: 'https://example.org/evacuation' },
};

export function reply(claims) {
  return JSON.stringify({ claims });
}
