import { readFileSync } from 'node:fs';
import { propertyDefinitionSchema } from '@uw/contracts';
import { buttonClass } from '@uw/ui/components/button.tsx';
import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { EditInPlace, PropertyEditor } from './collection-edit.tsx';

const property = propertyDefinitionSchema.parse(
  JSON.parse(
    readFileSync('packages/contracts/fixtures/property-definition/valid/example-1.json', 'utf8'),
  ),
);

async function editor(compact: boolean): Promise<Document> {
  const target = {
    collection: 'projects',
    rowId: 'row-1',
    rowTitle: 'Ruth',
    property,
    value: 'idea',
    compact,
    people: [],
    rows: [],
  };
  const markup = await jsx(PropertyEditor, { target }).toString();
  return new JSDOM(`<!DOCTYPE html><html lang="en"><body><main>${markup}</main></body></html>`)
    .window.document;
}

describe('a property editor in a table cell', () => {
  it('keeps its Save off screen until a keyboard reaches it, then shows the Button part', async () => {
    const document = await editor(true);
    const save = document.querySelector('button[type="submit"]');
    expect(save?.getAttribute('aria-label')).toBe('Save Phase of Ruth');
    expect(save?.getAttribute('class')).toBe(buttonClass('human', 'sm'));
    const holder = save?.parentElement?.getAttribute('class') ?? '';
    expect(holder).toContain('sr-only');
    expect(holder).toContain('focus-within:not-sr-only');
  });
});

describe('editing in place', () => {
  async function pencilClass(shown: boolean | undefined): Promise<string> {
    const markup = await jsx(EditInPlace, {
      id: 'description',
      open: false,
      label: 'Edit description',
      editor: 'editor',
      children: 'Nothing written yet.',
      ...(shown === undefined ? {} : { shown }),
    }).toString();
    const document = new JSDOM(markup).window.document;
    return document.querySelector('summary')?.getAttribute('class') ?? '';
  }

  it('hides the pencil until the field is hovered or focused', async () => {
    expect(await pencilClass(undefined)).toContain('opacity-0');
  });

  it('shows the pencil when the text around it points to it', async () => {
    expect(await pencilClass(true)).not.toContain('opacity-0');
  });
});
