/** What search engines and link previews read from the marketing pages. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const file = (path: string) => resolve(import.meta.dirname, '..', path);
const read = (path: string) => readFileSync(file(path), 'utf8');
const pages = ['', 'scoring/', 'director/', 'qblive/', 'self-host/', 'faq/', 'privacy/'];
const parse = (page: string) => new DOMParser().parseFromString(read(`about/${page}index.html`), 'text/html');
const meta = (doc: Document, name: string) =>
  doc.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.getAttribute('content') ?? '';

describe.each(pages)('about/%s', (page) => {
  const doc = parse(page);
  const url = `https://qbsheet.com/about/${page}`;

  test('has its own title and description, short enough to be shown whole', () => {
    expect(doc.title.length).toBeGreaterThan(10);
    expect(doc.title.length).toBeLessThanOrEqual(60);
    expect(meta(doc, 'description').length).toBeGreaterThan(70);
    expect(meta(doc, 'description').length).toBeLessThanOrEqual(170);
    expect(meta(doc, 'og:title')).toBe(doc.title);
    expect(meta(doc, 'og:description')).toBe(meta(doc, 'description'));
  });

  test('names its own address, which is in the sitemap', () => {
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(url);
    expect(meta(doc, 'og:url')).toBe(url);
    expect(read('public/sitemap.xml')).toContain(`<loc>${url}</loc>`);
  });

  test('has a picture for link previews', () => {
    const image = meta(doc, 'og:image');
    expect(image).toMatch(/^https:\/\/qbsheet\.com\/share\/\w+\.jpg$/);
    expect(existsSync(file(`public${new URL(image).pathname}`))).toBe(true);
  });
});

test('no two pages share a title or a description', () => {
  const docs = pages.map(parse);
  expect(new Set(docs.map((doc) => doc.title)).size).toBe(pages.length);
  expect(new Set(docs.map((doc) => meta(doc, 'description'))).size).toBe(pages.length);
});

test.each(['', 'scoring/', 'director/', 'qblive/'])(
  'about/%s describes its program in structured data',
  (page) => {
    const doc = parse(page);
    const data = JSON.parse(doc.querySelector('script[type="application/ld+json"]')?.textContent ?? '') as {
      '@type': string;
      description: string;
      offers: { price: string };
    };
    expect(['SoftwareApplication', 'WebApplication']).toContain(data['@type']);
    expect(data.description).toBe(meta(doc, 'description'));
    expect(data.offers.price).toBe('0');
  },
);
