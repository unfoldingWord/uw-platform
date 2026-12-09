import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { Crumbs } from './top-bar.tsx';

async function crumbsOf(labels: readonly string[]): Promise<Document> {
  const crumbs = labels.map((label) => ({ label, href: `/${label}` }));
  const markup = await jsx(Crumbs, { code: '30', crumbs }).toString();
  return new JSDOM(`<!DOCTYPE html><body>${markup}</body>`).window.document;
}

describe('the breadcrumb', () => {
  it('shows only the last two crumbs on a phone so the top bar stays one row', async () => {
    const document = await crumbsOf(['Agent Queues', 'software', 'Builder', 'Comments']);
    const items = [...document.querySelectorAll('ol > li')].slice(1);
    const hidden = items.map((item) =>
      (item.getAttribute('class') ?? '').includes('hidden md:flex'),
    );
    expect(hidden).toEqual([true, true, false, false]);
    expect(document.querySelector('ol')?.getAttribute('class')).toContain('flex-nowrap');
  });

  it('keeps every crumb in the document for a screen reader and a wide screen', async () => {
    const document = await crumbsOf(['Agent Queues', 'software', 'Builder']);
    expect(document.querySelector('nav')?.textContent).toContain('Agent Queues');
  });
});
