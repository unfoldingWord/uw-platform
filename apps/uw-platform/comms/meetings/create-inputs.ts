import type { CommsCommandOf } from '@uw/contracts';

type CreateMeeting = CommsCommandOf<'create_meeting'>;

function sortedUnique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

function canonicalOf(command: CreateMeeting): string {
  return JSON.stringify([
    command.jdArea,
    command.title,
    command.slug,
    command.entityPageId,
    new Date(command.startsAt).toISOString(),
    new Date(command.endsAt).toISOString(),
    command.timeZone,
    sortedUnique(command.attendeePersonIds),
    sortedUnique(command.guestEmails.map((guest) => guest.toLowerCase())),
    command.calendarSourceId,
  ]);
}

export async function createDigestOf(command: CreateMeeting): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalOf(command));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
