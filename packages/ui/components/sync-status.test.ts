import { jsx } from 'hono/jsx';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { testFrame } from '../testing/frame.ts';
import { OfflineCommandForm } from './command-form.tsx';
import { policyOf } from './csp.ts';
import { PhoneHeader } from './sidebar.tsx';
import { SyncStatus } from './sync-status.tsx';
import { TopBar } from './top-bar.tsx';

async function documentOf(element: ReturnType<typeof jsx>): Promise<Document> {
  return new JSDOM(`<!DOCTYPE html><body>${await element.toString()}</body>`).window.document;
}

function found<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not rendered');
  return value;
}

describe('OF the sync status line', () => {
  it('is hidden until an island fills it, and keeps its Kindle review link and sign-in link as templates the island shows', async () => {
    const document = await documentOf(jsx(SyncStatus, {}));
    const region = found(document.querySelector('[data-sync-status]'));
    expect(region.hasAttribute('hidden')).toBe(true);
    expect(region.getAttribute('role')).toBe('status');
    expect(region.querySelector('[data-sync-line]')).not.toBeNull();
    expect(region.querySelector('[data-sync-action]')).not.toBeNull();
    expect(region.querySelectorAll('a')).toHaveLength(0);
    const needs = found(region.querySelector<HTMLTemplateElement>('template[data-sync-needs]'));
    const review = found(needs.content.querySelector('a'));
    expect(review.getAttribute('href')).toBe('/offline/reconnect');
    expect(review.getAttribute('class')).toContain('bg-human');
    expect(review.getAttribute('aria-label')).toBe('Open the reconnect review');
    const signIn = found(region.querySelector<HTMLTemplateElement>('template[data-sync-sign-in]'));
    const again = found(signIn.content.querySelector('a'));
    expect(again.textContent).toBe('Sign in again');
    expect(again.getAttribute('href')).toBe('/?uw-sign-in=1');
    expect(again.getAttribute('class')).toContain('focus-visible:outline-2');
    const signOut = found(
      region.querySelector<HTMLTemplateElement>('template[data-sync-sign-out]'),
    );
    const out = found(signOut.content.querySelector('a'));
    expect(out.textContent).toBe('Sign out and sign in again');
    expect(out.getAttribute('href')).toBe('/cdn-cgi/access/logout');
    expect(out.getAttribute('class')).toContain('focus-visible:outline-2');
  });

  it('shows in the top bar and in the phone header', async () => {
    const frame = testFrame();
    const top = await documentOf(jsx(TopBar, { crumbs: [], status: frame.status }));
    expect(top.querySelectorAll('header [data-sync-status]')).toHaveLength(1);
    const phone = await documentOf(
      jsx(PhoneHeader, {
        title: 'Home',
        waiting: 0,
        sections: frame.sections,
        current: '/',
        person: frame.person,
        wordmarkPath: frame.wordmarkPath,
      }),
    );
    expect(phone.querySelectorAll('[data-sync-status]')).toHaveLength(1);
  });

  it('leaves the system status out of a top bar that has none, such as an offline screen', async () => {
    const top = await documentOf(jsx(TopBar, { crumbs: [], status: null }));
    expect(top.querySelector('[popovertarget="status-facts"]')).toBeNull();
    expect(top.querySelector('[data-sync-status]')).not.toBeNull();
  });
});

describe('OF the offline command form', () => {
  it('names its command and endpoint for the offline island, and has a status region', async () => {
    const document = await documentOf(
      jsx(OfflineCommandForm, {
        command: 'update_page',
        endpoint: '/api/pages/commands',
        scope: 'p1',
        go: '/offline/reconnect',
        children: '',
      }),
    );
    const form = found(document.querySelector('form'));
    expect(form.getAttribute('data-offline-command')).toBe('update_page');
    expect(form.getAttribute('data-endpoint')).toBe('/api/pages/commands');
    expect(form.getAttribute('data-go')).toBe('/offline/reconnect');
    expect(form.hasAttribute('data-command')).toBe(false);
    expect(form.getAttribute('method')).toBe('post');
    const outcome = found(form.querySelector('[data-outcome]'));
    expect(outcome.getAttribute('role')).toBe('status');
  });
});

describe('OF the content security policy is one pure function', () => {
  it('names the script hashes it is given, a host only when it is plain, and allows no eval', () => {
    const policy = policyOf('uw.example', ["'sha256-a'", "'sha256-b'"]);
    expect(policy.startsWith("default-src 'none'")).toBe(true);
    expect(policy).toContain("script-src 'self' 'sha256-a' 'sha256-b'");
    expect(policy).toContain("connect-src 'self' wss://uw.example");
    expect(policy).not.toContain('unsafe-eval');
    expect(policyOf('a b', [])).toContain("connect-src 'self';");
  });
});
