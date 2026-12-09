import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { LineChanges } from './line-changes.tsx';
import { WordChanges } from './word-changes.tsx';

async function documentOf(element: ReturnType<typeof jsx>): Promise<Document> {
  return new JSDOM(`<!DOCTYPE html><body>${await element.toString()}</body>`).window.document;
}

describe('a suggested change marks added text by more than colour', () => {
  it('underlines added words, as removed words are struck through', async () => {
    const document = await documentOf(
      jsx(WordChanges, { before: 'Build it.', after: 'Build it, then check it.', same: 'Same' }),
    );
    const added = document.querySelector('ins')?.getAttribute('class') ?? '';
    expect(added).toContain('underline');
    expect(added).not.toContain('no-underline');
  });

  it('underlines added lines', async () => {
    const document = await documentOf(
      jsx(LineChanges, { before: 'one', after: 'one\ntwo', same: 'Same' }),
    );
    const added = document.querySelector('ins')?.getAttribute('class') ?? '';
    expect(added).toContain('underline');
    expect(added).not.toContain('no-underline');
  });
});
