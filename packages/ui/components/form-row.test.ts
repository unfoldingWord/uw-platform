import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { FormRow, TextField } from './field.tsx';
import { Note } from './note.tsx';
import { Table } from './table.tsx';

async function documentOf(element: Promise<string> | string): Promise<Document> {
  return new JSDOM(`<!DOCTYPE html><main>${(await element).toString()}</main>`).window.document;
}

async function hintBelowTheRow(): Promise<void> {
  const field = jsx(TextField, {
    name: 'monthly',
    label: 'Monthly',
    scope: 'a',
    maxLength: 12,
    hintBelowRow: true,
  });
  const hint = { name: 'monthly', scope: 'a', text: 'Leave it blank for none.' };
  const row = jsx(FormRow, { hint }, field, jsx('button', { type: 'submit' }, 'Set'));
  const document = await documentOf(row.toString());
  const input = document.querySelector('input');
  const described = document.getElementById(input?.getAttribute('aria-describedby') ?? '');
  expect(described?.textContent).toBe('Leave it blank for none.');
  const line = document.querySelector('[data-form-row]');
  expect(line?.contains(input)).toBe(true);
  expect(line?.contains(document.querySelector('button'))).toBe(true);
  expect(line?.contains(described)).toBe(false);
}

async function noteWraps(): Promise<void> {
  const document = await documentOf(jsx(Note, { tone: 'held' }, 'A long sentence.').toString());
  const note = document.querySelector('[role="note"]');
  expect(note?.className).toContain('break-words');
  expect(note?.className).not.toContain('whitespace-nowrap');
  expect(note?.className).toContain('border-dashed');
}

async function datesStayWhole(): Promise<void> {
  const columns = [
    { key: 'title', label: 'Title' },
    { key: 'due', label: 'Due', date: true },
  ];
  const rows = [{ title: 'A', due: '2026-04-10' }];
  const document = await documentOf(jsx(Table, { caption: 'T', columns, rows }).toString());
  const [title, due] = [...document.querySelectorAll('tbody td')];
  expect(due?.className).toContain('whitespace-nowrap');
  expect(title?.className).not.toContain('whitespace-nowrap');
  expect(document.querySelector('table')?.parentElement?.className).toContain('overflow-x-auto');
}

describe('the parts that keep long content inside a phone screen', () => {
  it(
    'a form row keeps its button in line with the field and puts the hint below the row',
    hintBelowTheRow,
  );
  it('a note wraps its sentence instead of running past the screen', noteWraps);
  it(
    'a date column never breaks a date across lines and the table scrolls in its own box',
    datesStayWhole,
  );
});
