import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { DrawnChart } from '../../charts/render.ts';
import { ChartData, ChartPicture } from './chart-parts.tsx';

const empty = {
  spec: { title: 'Staff allocation', format: {}, encodings: { y: [] } },
  table: { columns: [{ key: 'person', label: 'Person' }], rows: [] },
  lineage: { asOf: '2026-10-02T09:00:00Z' },
  drawing: { notes: [] },
} as unknown as DrawnChart;

async function documentOf(element: ReturnType<typeof jsx>): Promise<Document> {
  return new JSDOM(`<!DOCTYPE html><body>${await element.toString()}</body>`).window.document;
}

describe('a chart with no rows', () => {
  it('says there is nothing to draw instead of drawing empty axes', async () => {
    const document = await documentOf(
      jsx(ChartPicture, { drawn: empty, chartKey: 'staff_allocation', harnessId: null }),
    );
    expect(document.querySelector('[data-empty-state]')?.textContent).toContain(
      'Nothing to draw yet',
    );
    expect(document.querySelector('svg[role="img"]')).toBeNull();
  });

  it('says no rows were drawn instead of an empty table', async () => {
    const document = await documentOf(jsx(ChartData, { drawn: empty }));
    expect(document.querySelector('table')).toBeNull();
    expect(document.body.textContent).toContain('No rows were drawn.');
  });
});
