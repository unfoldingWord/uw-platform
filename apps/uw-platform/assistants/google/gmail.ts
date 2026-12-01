import { z } from 'zod';
import { googleCall, type GoogleAnswer, type GoogleCall } from './rest.ts';
import { GOOGLE_SCOPES, type TokenDeps } from './token.ts';

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const PROCESSED_LABEL = 'uw/processed';
const mailScope = [GOOGLE_SCOPES.gmail];
const LIST_MOST = 25;
const PAGES_MOST = 8;
const RECENT_QUERY = `in:inbox -in:sent -label:${PROCESSED_LABEL.replace('/', '-')} newer_than:2d`;

type GmailFailure = 'refused' | 'unavailable';
export type Gmail<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: GmailFailure };
export type Listed = {
  readonly id: string;
  readonly labelIds: readonly string[];
  readonly record?: string;
};
export type MailPage = {
  readonly messages: readonly Listed[];
  readonly historyId: string;
  readonly expired: boolean;
  readonly more: boolean;
};
export type RawMail = {
  readonly id: string;
  readonly threadId: string;
  readonly labelIds: readonly string[];
  readonly internalDate: Date | null;
  readonly raw: Uint8Array;
};
export type ReplyHeaders = {
  readonly threadId: string;
  readonly subject: string;
  readonly messageId: string | null;
  readonly references: string | null;
};

const historyId = z.string().regex(/^[0-9]{1,20}$/);
const listedSchema = z.object({ id: z.string(), labelIds: z.array(z.string()).default([]) });
const more = { nextPageToken: z.string().optional() };
const historySchema = z.object({
  ...more,
  historyId,
  history: z
    .array(
      z.object({
        id: historyId,
        messagesAdded: z.array(z.object({ message: listedSchema })).default([]),
      }),
    )
    .default([]),
});
const messagesSchema = z.object({ ...more, messages: z.array(listedSchema).default([]) });
const profileSchema = z.object({ historyId });
const rawSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  labelIds: z.array(z.string()).default([]),
  internalDate: z
    .string()
    .regex(/^[0-9]{1,16}$/)
    .optional(),
  raw: z.string(),
});
const labelsSchema = z.object({
  labels: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
});
const labelSchema = z.object({ id: z.string() });
const sentSchema = z.object({ id: z.string(), threadId: z.string() });
const metadataSchema = z.object({
  threadId: z.string(),
  payload: z.object({
    headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
  }),
});

type MailCall = Omit<GoogleCall, 'subject' | 'scopes'>;

function call(tokens: TokenDeps, mailbox: string, request: MailCall) {
  return googleCall(tokens, { ...request, subject: mailbox, scopes: mailScope });
}

function get(tokens: TokenDeps, mailbox: string, url: string) {
  return call(tokens, mailbox, { method: 'GET', url });
}

function parsed<T>(answer: GoogleAnswer, schema: z.ZodType<T>): Gmail<T> {
  if (!answer.ok)
    return { ok: false, failure: answer.failure === 'unavailable' ? 'unavailable' : 'refused' };
  const value = schema.safeParse(answer.body);
  return value.success ? { ok: true, value: value.data } : { ok: false, failure: 'unavailable' };
}

function base64UrlToBytes(text: string): Uint8Array {
  const padded = text.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

type Paged<P, T> = {
  readonly found: readonly T[];
  readonly last: P | null;
  readonly more: boolean;
};

async function pages<P extends { readonly nextPageToken?: string | undefined }, T>(
  fetchPage: (pageToken: string | undefined) => Promise<Gmail<P>>,
  itemsOf: (page: P) => readonly T[],
  most: number,
): Promise<Gmail<Paged<P, T>>> {
  const found: T[] = [];
  let pageToken: string | undefined;
  let last: P | null = null;
  for (let page = 0; page < PAGES_MOST; page += 1) {
    const got = await fetchPage(pageToken);
    if (!got.ok) return got;
    last = got.value;
    found.push(...itemsOf(got.value));
    pageToken = got.value.nextPageToken;
    if (pageToken === undefined || found.length >= most) break;
  }
  return { ok: true, value: { found, last, more: pageToken !== undefined } };
}

export async function searchMail(
  tokens: TokenDeps,
  mailbox: string,
  q: string,
  pageToken?: string,
) {
  const query = new URLSearchParams({ q, maxResults: String(LIST_MOST) });
  if (pageToken !== undefined) query.set('pageToken', pageToken);
  return parsed(await get(tokens, mailbox, `${GMAIL}/messages?${query}`), messagesSchema);
}

export function historyAnswer(
  tokens: TokenDeps,
  mailbox: string,
  since: string,
  pageToken?: string,
) {
  const query = new URLSearchParams({
    startHistoryId: since,
    historyTypes: 'messageAdded',
    labelId: 'INBOX',
    maxResults: String(LIST_MOST),
  });
  if (pageToken !== undefined) query.set('pageToken', pageToken);
  return get(tokens, mailbox, `${GMAIL}/history?${query}`);
}

async function recent(tokens: TokenDeps, mailbox: string, most: number): Promise<Gmail<MailPage>> {
  const profile = parsed(await get(tokens, mailbox, `${GMAIL}/profile`), profileSchema);
  if (!profile.ok) return profile;
  const listed = await pages(
    (pageToken) => searchMail(tokens, mailbox, RECENT_QUERY, pageToken),
    (page) => page.messages,
    most,
  );
  if (!listed.ok) return listed;
  return {
    ok: true,
    value: {
      messages: listed.value.found,
      historyId: profile.value.historyId,
      expired: true,
      more: listed.value.more,
    },
  };
}

export async function mailSince(
  tokens: TokenDeps,
  mailbox: string,
  since: string | null,
  most: number,
): Promise<Gmail<MailPage>> {
  if (since === null) return recent(tokens, mailbox, most);
  let expired = false;
  const listed = await pages(
    async (pageToken) => {
      const answer = await historyAnswer(tokens, mailbox, since, pageToken);
      if (!answer.ok && answer.failure === 'not_found' && pageToken === undefined) expired = true;
      return parsed(answer, historySchema);
    },
    (page) =>
      page.history.flatMap((entry) =>
        entry.messagesAdded.map((added) => ({ ...added.message, record: entry.id })),
      ),
    most,
  );
  if (expired) return recent(tokens, mailbox, most);
  if (!listed.ok) return listed;
  const historyId = listed.value.last?.historyId ?? since;
  const messages = listed.value.found;
  return { ok: true, value: { messages, historyId, expired: false, more: listed.value.more } };
}

export async function rawMail(
  tokens: TokenDeps,
  mailbox: string,
  id: string,
): Promise<Gmail<RawMail>> {
  const url = `${GMAIL}/messages/${encodeURIComponent(id)}?format=raw`;
  const got = parsed(await get(tokens, mailbox, url), rawSchema);
  if (!got.ok) return got;
  const { internalDate, raw, ...rest } = got.value;
  const at = internalDate === undefined ? null : new Date(Number(internalDate));
  return { ok: true, value: { ...rest, internalDate: at, raw: base64UrlToBytes(raw) } };
}

export async function processedLabel(tokens: TokenDeps, mailbox: string): Promise<Gmail<string>> {
  const labels = parsed(await get(tokens, mailbox, `${GMAIL}/labels`), labelsSchema);
  if (!labels.ok) return labels;
  const found = labels.value.labels.find((label) => label.name === PROCESSED_LABEL);
  if (found !== undefined) return { ok: true, value: found.id };
  const body = {
    name: PROCESSED_LABEL,
    labelListVisibility: 'labelHide',
    messageListVisibility: 'hide',
  };
  const made = parsed(
    await call(tokens, mailbox, { method: 'POST', url: `${GMAIL}/labels`, body }),
    labelSchema,
  );
  return made.ok ? { ok: true, value: made.value.id } : made;
}

export async function markProcessed(
  tokens: TokenDeps,
  mailbox: string,
  id: string,
  labelId: string,
): Promise<boolean> {
  const url = `${GMAIL}/messages/${encodeURIComponent(id)}/modify`;
  return (await call(tokens, mailbox, { method: 'POST', url, body: { addLabelIds: [labelId] } }))
    .ok;
}

export async function replyHeaders(
  tokens: TokenDeps,
  mailbox: string,
  id: string,
): Promise<ReplyHeaders | null> {
  const query = new URLSearchParams({ format: 'metadata' });
  for (const name of ['Subject', 'Message-ID', 'References']) query.append('metadataHeaders', name);
  const url = `${GMAIL}/messages/${encodeURIComponent(id)}?${query}`;
  const got = parsed(await get(tokens, mailbox, url), metadataSchema);
  if (!got.ok) return null;
  const header = (name: string) =>
    got.value.payload.headers.find((each) => each.name.toLowerCase() === name.toLowerCase())
      ?.value ?? null;
  return {
    threadId: got.value.threadId,
    subject: header('Subject') ?? '',
    messageId: header('Message-ID'),
    references: header('References'),
  };
}

export async function sendRaw(
  tokens: TokenDeps,
  mailbox: string,
  raw: Uint8Array,
  threadId: string | null,
  timeoutMs: number,
): Promise<Gmail<{ readonly id: string }> | { readonly ok: false; readonly failure: 'unknown' }> {
  const body =
    threadId === null ? { raw: bytesToBase64Url(raw) } : { raw: bytesToBase64Url(raw), threadId };
  const url = `${GMAIL}/messages/send`;
  const answer = await call(tokens, mailbox, { method: 'POST', url, body, timeoutMs });
  if (!answer.ok) {
    return { ok: false, failure: answer.failure === 'unavailable' ? 'unknown' : 'refused' };
  }
  const sent = sentSchema.safeParse(answer.body);
  return sent.success
    ? { ok: true, value: { id: sent.data.id } }
    : { ok: false, failure: 'unknown' };
}
