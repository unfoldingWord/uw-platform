import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { harnessCommandSchemas } from '@uw/contracts';
import { reasonText } from '@uw/ui/components/text.ts';
import { commandBody } from './command-body.ts';
import {
  answerOf,
  NEEDS_CONNECTION_TEXT,
  OUTCOME_TEXT,
  QUEUED_TEXT,
  wireCommandForms,
} from './command-form.ts';
import { morphMain } from './morph.ts';

const harnessId = 'c7000000-0000-4000-8000-000000000001';
const itemId = 'c7000000-0000-4000-8000-000000000002';
const requestId = 'c7000000-0000-4000-8000-000000000003';
const head = 'a'.repeat(40);

type Sent = { readonly url: string; readonly body: unknown; readonly busy: string | null };

function page(markup: string): JSDOM {
  return new JSDOM(`<!DOCTYPE html><body>${markup}</body>`, { url: 'https://uw.example/' });
}

function claimForm(): string {
  return `<form data-command="claim" data-harness="${harnessId}" method="post" action="#"><input type="hidden" name="itemId" value="${itemId}"><input name="note"><button type="submit">Claim</button><p data-outcome role="status"></p></form>`;
}

function gateForm(): string {
  return `<form data-command="decide" data-harness="${harnessId}" method="post" action="#"><input type="hidden" name="itemId" value="${itemId}"><input type="hidden" name="head" value="${head}"><button type="submit" name="decision" value="approve" aria-disabled="true">Approve</button><button type="submit" name="decision" value="take_over">Take over</button><p data-outcome role="status"></p></form>`;
}

function wired(dom: JSDOM, answer: () => Promise<Response>) {
  const sent: Sent[] = [];
  let accepted = 0;
  const document = dom.window.document;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const form = document.querySelector('form');
    sent.push({
      url: String(input),
      body: JSON.parse(String(init?.body)),
      busy: form?.getAttribute('aria-busy') ?? null,
    });
    return answer();
  }) as typeof fetch;
  wireCommandForms(document, {
    fetch: fetcher,
    uuid: () => requestId,
    afterAccepted: () => (accepted += 1),
  });
  return { sent, document, accepted: () => accepted };
}

function submit(document: Document, submitter?: Element | null): void {
  const form = document.querySelector('form');
  const event = new document.defaultView!.SubmitEvent('submit', {
    bubbles: true,
    cancelable: true,
    submitter: (submitter ?? null) as HTMLElement | null,
  });
  form?.dispatchEvent(event);
}

async function settled(): Promise<void> {
  for (let n = 0; n < 5; n += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function outcomeOf(document: Document): string {
  return document.querySelector('[data-outcome]')?.textContent ?? '';
}

async function busyThenAccepted(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  submit(run.document, run.document.querySelector('button'));
  expect(run.document.querySelector('form')?.getAttribute('aria-busy')).toBe('true');
  expect(run.document.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
  await settled();
  expect(run.sent).toEqual([
    {
      url: `/api/harness/${harnessId}/commands/claim`,
      body: { command: 'claim', requestId, itemId },
      busy: 'true',
    },
  ]);
  expect(outcomeOf(run.document)).toBe(OUTCOME_TEXT['claim']);
  expect(run.document.querySelector('form')?.hasAttribute('aria-busy')).toBe(false);
  expect(run.document.querySelector('button')?.hasAttribute('aria-disabled')).toBe(false);
  expect(run.accepted()).toBe(1);
}

async function refusalInPlace(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () =>
    Response.json({ status: 'error', requestId, reason: 'lease_held' }, { status: 409 }),
  );
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(outcomeOf(run.document)).toBe('Lease held');
  expect(run.accepted()).toBe(0);
  const broken = wired(page(claimForm()), async () => new Response('<html>', { status: 502 }));
  submit(broken.document, broken.document.querySelector('button'));
  await settled();
  expect(outcomeOf(broken.document)).toBe('Internal error');
}

async function submitterNamesCommand(): Promise<void> {
  const dom = page(gateForm());
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  const [approve, takeOver] = [...run.document.querySelectorAll('button')];
  submit(run.document, approve);
  await settled();
  expect(run.sent).toEqual([]);
  expect(approve?.getAttribute('aria-disabled')).toBe('true');
  submit(run.document, takeOver);
  await settled();
  expect(run.sent.map((sent) => [sent.url, sent.body])).toEqual([
    [`/api/harness/${harnessId}/commands/take_over`, { command: 'take_over', requestId, itemId }],
  ]);
  expect(approve?.getAttribute('aria-disabled')).toBe('true');
}

async function dirtyCleared(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  const input = run.document.querySelector('input[name="note"]');
  input?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(true);
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(false);
}

async function dirtyKeptOnRefusal(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () =>
    Response.json({ status: 'error', requestId, reason: 'stale_head' }, { status: 409 }),
  );
  const input = run.document.querySelector('input[name="note"]');
  input?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(true);
  expect(run.document.querySelector('form')?.hasAttribute('aria-busy')).toBe(false);
}

async function harnessEncoded(): Promise<void> {
  const dom = page(claimForm().replace(`data-harness="${harnessId}"`, 'data-harness="a/../b?c"'));
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(run.sent.map((sent) => sent.url)).toEqual(['/api/harness/a%2F..%2Fb%3Fc/commands/claim']);
}

async function linkedControls(): Promise<void> {
  const dom = page(
    `<form id="rules" data-command="set_shadow" data-harness="${harnessId}" method="post" action="#"><button type="submit">Save</button><p data-outcome role="status"></p></form><table><tr><td><select name="shadow" form="rules"><option value="false">Off</option><option value="true" selected>On</option></select></td></tr></table>`,
  );
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  run.document
    .querySelector('select')
    ?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(true);
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(run.sent[0]?.body).toMatchObject({ command: 'set_shadow', shadow: true });
}

function sendForm(): string {
  return `<form data-command="submit_to_gate" data-harness="${harnessId}" method="post" action="#"><input type="hidden" name="itemId" value="${itemId}"><button type="submit">Send to next stage</button><p data-outcome role="status"></p></form>`;
}

async function sendConfirmed(): Promise<void> {
  const run = wired(page(sendForm()), async () => Response.json({ status: 'accepted', requestId }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(run.sent).toEqual([
    {
      url: `/api/harness/${harnessId}/commands/submit_to_gate`,
      body: {
        command: 'submit_to_gate',
        requestId,
        itemId,
        to: null,
        pullRequest: null,
        head: null,
      },
      busy: 'true',
    },
  ]);
  expect(outcomeOf(run.document)).toBe('Sent');
}

describe('the command form island', () => {
  it(
    '#108 sends and marks dirty a control linked to the form by its form attribute',
    linkedControls,
  );

  it(
    'the form goes busy before the request and shows the accepted outcome in place',
    busyThenAccepted,
  );
  it('a refusal shows its closed-set reason on the form that refused', refusalInPlace);
  it(
    'a gate form sends the command its submitter names, and a refused submitter sends nothing',
    submitterNamesCommand,
  );
  it('an edited form is marked dirty and cleared after an accepted outcome', dirtyCleared);
  it(
    'an edited form stays dirty after a refusal, so a refresh keeps what the person typed',
    dirtyKeptOnRefusal,
  );
  it('the harness id is encoded into the command path', harnessEncoded);
  it('#232 an accepted send to the next stage confirms on its form', sendConfirmed);
});

describe('the Activate form', () => {
  it('builds the activate_persona body and shows a stale version beside the button', async () => {
    const pageId = itemId;
    expect(commandBody('activate_persona', { pageId, expectedVersion: '3' }, requestId)).toEqual({
      command: 'activate_persona',
      requestId,
      pageId,
      expectedVersion: 3,
    });
    expect(commandBody('activate_persona', { pageId, expectedVersion: '' }, requestId)).toBeNull();
    const markup = `<form data-command="activate_persona" data-harness="${harnessId}" method="post" action="#"><input type="hidden" name="pageId" value="${pageId}"><input type="hidden" name="expectedVersion" value="1"><button type="submit">Activate</button><p data-outcome role="status"></p></form>`;
    const stale = wired(page(markup), async () =>
      Response.json({ status: 'error', reason: 'stale_version' }, { status: 409 }),
    );
    submit(stale.document);
    await settled();
    expect(stale.sent[0]?.url).toBe(`/api/harness/${harnessId}/commands/activate_persona`);
    expect(stale.document.querySelector('[data-outcome]')?.textContent).toBe(
      reasonText('stale_version'),
    );
    const done = wired(page(markup), async () => Response.json({ status: 'accepted' }));
    submit(done.document);
    await settled();
    expect(done.document.querySelector('[data-outcome]')?.textContent).toBe('Done.');
  });
});

describe('the command bodies', () => {
  it('commandBody builds each of the eight bodies and refuses a malformed one', () => {
    const bodies = {
      enqueue: commandBody('enqueue', { title: 'Draw the icon' }, requestId),
      reorder: commandBody('reorder', { itemId, beforeItemId: '' }, requestId),
      claim: commandBody('claim', { itemId }, requestId),
      release: commandBody('release', { itemId }, requestId),
      approve: commandBody('approve', { itemId, head }, requestId),
      reject: commandBody(
        'reject',
        { itemId, findings: ' Fix the copy \n\n  Add a test  \n ' },
        requestId,
      ),
      take_over: commandBody('take_over', { itemId }, requestId),
      override: commandBody(
        'override',
        { itemId, head: '', reason: 'The reviewer is away' },
        requestId,
      ),
    };
    for (const [name, body] of Object.entries(bodies)) {
      const schema = new Map(Object.entries(harnessCommandSchemas)).get(name);
      expect(schema?.safeParse(body).success, name).toBe(true);
    }
    expect(bodies.reorder).toMatchObject({ beforeItemId: null });
    expect(bodies.reject).toMatchObject({ findings: ['Fix the copy', 'Add a test'] });
    expect(bodies.override).toMatchObject({ head: null });
    expect(bodies.enqueue).toEqual({
      command: 'enqueue',
      requestId,
      title: 'Draw the icon',
      pageId: null,
      due: null,
    });
    expect(commandBody('enqueue', { title: '' }, requestId)).toBeNull();
    expect(commandBody('claim', { itemId: 'not-an-id' }, requestId)).toBeNull();
  });

  it('GD-1 the approve-all form sends decide_gates with each shown item and its head', () => {
    const shown = '00000000-0000-4000-8000-0000000000b1';
    const pinned = 'a'.repeat(40);
    const body = commandBody('decide_gates', { entries: `${shown}:${pinned}` }, requestId);
    expect(body).toMatchObject({
      command: 'decide_gates',
      entries: [{ itemId: shown, head: pinned, decision: 'approve' }],
    });
    expect(commandBody('decide_gates', { entries: '' }, requestId)).toBeNull();
  });
});

describe('the Stop run form', () => {
  it('sends stop_run with the item', () => {
    expect(commandBody('stop_run', { itemId }, requestId)).toEqual({
      command: 'stop_run',
      requestId,
      itemId,
    });
  });
});

const personId = 'a1540000-0000-4000-8000-000000000001';

function decideForm(): string {
  return `<form data-command="decide" data-endpoint="/api/acl/commands" method="post" action="#"><input type="hidden" name="personId" value="${personId}"><button type="submit" name="decision" value="approve_person">Approve</button><button type="submit" name="decision" value="decline_person">Decline</button><p data-outcome role="status"></p></form>`;
}

async function platformFormPosts(): Promise<void> {
  const dom = page(decideForm());
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  submit(run.document, run.document.querySelector('button[value="decline_person"]'));
  await settled();
  expect(run.sent).toEqual([
    {
      url: '/api/acl/commands/decline_person',
      body: { command: 'decline_person', requestId, personId },
      busy: 'true',
    },
  ]);
  expect(outcomeOf(run.document)).toBe('Declined');
  expect(run.accepted()).toBe(1);
}

async function platformRefusalInPlace(): Promise<void> {
  const dom = page(decideForm());
  const refusal = { status: 'error', requestId, reason: 'last_org_admin' };
  const run = wired(dom, async () => Response.json(refusal, { status: 409 }));
  submit(run.document, run.document.querySelector('button[value="approve_person"]'));
  await settled();
  expect(outcomeOf(run.document)).toBe('Last org admin');
  expect(run.accepted()).toBe(0);
}

const grantId = 'a1540000-0000-4000-8000-000000000002';

function revokePage(row: string): string {
  return `<main id="main"><p data-outcome-keep role="status"></p>${row}</main>`;
}

function revokeRow(): string {
  return `<form data-command="revoke_role" data-endpoint="/api/acl/commands" data-done="Revoked viewer for kim." method="post" action="#"><input type="hidden" name="grantId" value="${grantId}"><button type="submit">Confirm revoke</button><p data-outcome role="status"></p></form>`;
}

async function confirmationOutlivesTheRefresh(): Promise<void> {
  const dom = page(revokePage(revokeRow()));
  const run = wired(dom, async () => Response.json({ status: 'accepted', requestId }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  const main = run.document.getElementById('main');
  if (main === null) throw new Error('no main');
  const { window } = dom;
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('DOMParser', window.DOMParser);
  vi.stubGlobal('Node', window.Node);
  vi.stubGlobal('Element', window.Element);
  vi.stubGlobal('Document', window.Document);
  morphMain(main, '<p data-outcome-keep role="status"></p><p>No grants to show.</p>');
  expect(run.document.querySelector('form')).toBeNull();
  expect(run.document.querySelector('[data-outcome-keep]')?.textContent).toBe(
    'Revoked viewer for kim.',
  );
  expect(main.textContent).toContain('No grants to show.');
}

async function nextCommandClearsTheConfirmation(): Promise<void> {
  const dom = page(revokePage(revokeRow()));
  const kept = dom.window.document.querySelector('[data-outcome-keep]');
  if (kept === null) throw new Error('no kept region');
  kept.textContent = 'Granted.';
  const refusal = { status: 'error', requestId, reason: 'not_permitted' };
  const run = wired(dom, async () => Response.json(refusal, { status: 403 }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(kept.textContent).toBe('');
  expect(outcomeOf(run.document)).toBe('Not permitted');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('#154 an accepted platform command keeps its confirmation', () => {
  it('through the refresh that removes the form it came from', confirmationOutlivesTheRefresh);
  it('until the next command starts, so a refusal never sits under a stale success', () =>
    nextCommandClearsTheConfirmation());
});

describe('#154 a platform command form', () => {
  it('posts to its own endpoint, with the command its button names', platformFormPosts);
  it(
    'shows a refusal such as the last org admin in place and does not refresh',
    platformRefusalInPlace,
  );
});

describe('#159 a form that carries a value forgets it once the command is accepted', () => {
  const credentialId = 'c1590000-0000-4000-8000-000000000001';
  const typed = 'uw-planted-typed-value-159';
  const rotateForm = `<form data-command="rotate_credential" data-endpoint="/api/credentials/commands" method="post" action="#"><input type="hidden" name="credentialId" value="${credentialId}"><textarea name="value" data-forget></textarea><input name="rotateBy" value=""><input name="expiresOn" value=""><button type="submit">Rotate</button><p data-outcome role="status"></p></form>`;

  function typing(answer: () => Promise<Response>) {
    const run = wired(page(rotateForm), answer);
    const field = run.document.querySelector('textarea');
    if (field === null) throw new Error('no value field');
    field.value = typed;
    return { ...run, field };
  }

  it('clears the field after an accepted rotate, and posts the value only in the body', async () => {
    const run = typing(async () => Response.json({ status: 'accepted', requestId }));
    submit(run.document);
    await settled();
    expect(run.sent[0]?.url).toBe('/api/credentials/commands/rotate_credential');
    expect(run.sent[0]?.body).toMatchObject({ credentialId, value: typed });
    expect(run.field.value).toBe('');
    expect(run.document.documentElement.outerHTML).not.toContain(typed);
  });

  it('keeps what you typed when the command is refused, and says why in place', async () => {
    const refusal = { status: 'error', requestId, reason: 'key_service_not_configured' };
    const run = typing(async () => Response.json(refusal, { status: 422 }));
    submit(run.document);
    await settled();
    expect(run.field.value).toBe(typed);
    expect(run.document.querySelector('[data-outcome]')?.textContent).toBe(
      'Key service not configured',
    );
  });
});

async function queuedSettlesWithoutRefresh(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () =>
    Response.json({ status: 'queued', requestId }, { status: 202 }),
  );
  const input = run.document.querySelector('input[name="note"]');
  input?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(outcomeOf(run.document)).toBe(QUEUED_TEXT);
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(false);
  expect(run.document.querySelector('form')?.hasAttribute('aria-busy')).toBe(false);
  expect(run.accepted()).toBe(0);
}

async function needsConnectionKeepsTheForm(): Promise<void> {
  const dom = page(claimForm());
  const run = wired(dom, async () =>
    Response.json({ status: 'needs_connection' }, { status: 503 }),
  );
  const input = run.document.querySelector('input[name="note"]');
  input?.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  submit(run.document, run.document.querySelector('button'));
  await settled();
  expect(outcomeOf(run.document)).toBe(NEEDS_CONNECTION_TEXT);
  expect(run.document.querySelector('form')?.hasAttribute('data-dirty')).toBe(true);
  expect(run.accepted()).toBe(0);
}

describe('OF a command the service worker saved on this device', () => {
  it(
    'says it is saved and sent later, and settles without refreshing',
    queuedSettlesWithoutRefresh,
  );

  it(
    'says a connection is needed and keeps what was typed when the worker could not keep it',
    needsConnectionKeepsTheForm,
  );
});

describe('OF an online control reads an answer the service worker could not keep', () => {
  it('reads it as refused, in the same plain words the forms use', async () => {
    const answer = await answerOf(Response.json({ status: 'needs_connection' }, { status: 503 }));
    expect(answer.status).toBe('error');
    expect(reasonText(answer.reason)).toBe(NEEDS_CONNECTION_TEXT);
  });
});
