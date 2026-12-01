import { z } from 'zod';
import { MAX_RECORDING_BYTES, zoomRecordingFileSchema } from '@uw/contracts';
import {
  boundedCall,
  refusal,
  success,
  type OutboundDeps,
  type Outcome,
} from '../outbound/bounded.ts';
import type { ZoomConfig } from './config.ts';
import { statusRefusal, zoomAccessToken, type ZoomRefusal } from './oauth.ts';

const ZOOM_API = 'https://api.zoom.us/v2';
const VTT_LIMIT_BYTES = 10_485_760;

export type ZoomOutcome<T> = Outcome<T, ZoomRefusal>;
type ZoomFileKind = 'video' | 'audio' | 'transcript' | 'other';

export type ZoomFile = {
  readonly fileId: string;
  readonly kind: ZoomFileKind;
  readonly contentType: string;
  readonly bytes: number | null;
  readonly recordingType: string | null;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
};

export type ZoomRecordingSet = {
  readonly uuid: string;
  readonly meetingId: string;
  readonly hostEmail: string | null;
  readonly topic: string | null;
  readonly startedAt: Date | null;
  readonly files: readonly ZoomFile[];
};

type ZoomDownload = {
  readonly stream: ReadableStream<Uint8Array>;
  readonly length: number;
  readonly contentType: string;
};

export type ZoomRecordings = {
  recordingsOf(uuid: string): Promise<ZoomOutcome<ZoomRecordingSet>>;
  transcriptVtt(uuid: string): Promise<ZoomOutcome<string | null>>;
  open(uuid: string, fileId: string): Promise<ZoomOutcome<ZoomDownload>>;
};

const listingSchema = z.object({
  uuid: z.string().min(1).max(200),
  id: z.union([z.number().int().min(0), z.string().min(1).max(40)]),
  host_email: z.string().max(254).optional(),
  topic: z.string().max(500).optional(),
  start_time: z.string().max(40).optional(),
  recording_files: z.array(zoomRecordingFileSchema).max(100).default([]),
});

type Listing = { readonly set: ZoomRecordingSet; readonly urls: ReadonlyMap<string, string> };

const kinds: Readonly<Record<string, readonly [ZoomFileKind, string]>> = {
  MP4: ['video', 'video/mp4'],
  M4A: ['audio', 'audio/mp4'],
  TRANSCRIPT: ['transcript', 'text/vtt'],
};
const instant = z.iso.datetime({ offset: true });

function instantOf(text: string | undefined): Date | null {
  return instant.safeParse(text).success ? new Date(text ?? '') : null;
}

function fileOf(file: z.infer<typeof zoomRecordingFileSchema>, fileId: string): ZoomFile {
  const [kind, contentType] = kinds[file.file_type.toUpperCase()] ?? [
    'other',
    'application/octet-stream',
  ];
  return {
    fileId,
    kind,
    contentType,
    bytes: file.file_size ?? null,
    recordingType: file.recording_type ?? null,
    startedAt: instantOf(file.recording_start),
    endedAt: instantOf(file.recording_end),
  };
}

function listingOf(json: unknown): Listing | null {
  const parsed = listingSchema.safeParse(json);
  if (!parsed.success) return null;
  const urls = new Map<string, string>();
  const files = parsed.data.recording_files.flatMap((file) => {
    if (file.id === undefined) return [];
    if (file.download_url !== undefined) urls.set(file.id, file.download_url);
    return [fileOf(file, file.id)];
  });
  const { uuid, id, host_email, topic, start_time } = parsed.data;
  const set = {
    uuid,
    meetingId: String(id),
    hostEmail: host_email ?? null,
    topic: topic ?? null,
    startedAt: instantOf(start_time),
    files,
  };
  return { set, urls };
}

export function recordingSetOf(json: unknown): ZoomRecordingSet | null {
  return listingOf(json)?.set ?? null;
}

function uuidSegment(uuid: string): string {
  const once = encodeURIComponent(uuid);
  return uuid.startsWith('/') || uuid.includes('//') ? encodeURIComponent(once) : once;
}

function zoomDownloadHost(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  const host = parsed.hostname;
  return parsed.protocol === 'https:' && (host === 'zoom.us' || host.endsWith('.zoom.us'));
}

function lengthOf(answer: Response, listed: number | null): number | null {
  const header = answer.headers.get('content-length');
  const length = header !== null && /^\d{1,13}$/.test(header) ? Number(header) : listed;
  return length !== null && length <= MAX_RECORDING_BYTES ? length : null;
}

type Fetched = { readonly answer: Response; readonly file: ZoomFile };

function zoomCalls(config: ZoomConfig, deps: OutboundDeps) {
  let token: Promise<ZoomOutcome<string>> | null = null;
  const bearer = async (): Promise<ZoomOutcome<string>> => {
    token ??= zoomAccessToken(config, deps);
    const outcome = await token;
    if (!outcome.ok) token = null;
    return outcome;
  };
  const listing = async (uuid: string, signal: AbortSignal): Promise<ZoomOutcome<Listing>> => {
    const issued = await bearer();
    if (!issued.ok) return issued;
    const answer = await deps.fetcher(`${ZOOM_API}/meetings/${uuidSegment(uuid)}/recordings`, {
      headers: { authorization: `Bearer ${issued.value}` },
      signal,
    });
    if (answer.status !== 200) return refusal(statusRefusal(answer.status));
    const found = listingOf(await answer.json().catch(() => null));
    return found === null ? refusal('refused') : success(found);
  };
  const fetchFile = async (
    uuid: string,
    pick: (files: readonly ZoomFile[]) => ZoomFile | undefined,
    signal: AbortSignal,
  ): Promise<ZoomOutcome<Fetched | null>> => {
    const found = await listing(uuid, signal);
    if (!found.ok) return found;
    const file = pick(found.value.set.files);
    if (file === undefined) return success(null);
    const url = found.value.urls.get(file.fileId) ?? '';
    const issued = await bearer();
    if (!issued.ok) return issued;
    if (!zoomDownloadHost(url)) return refusal('refused');
    const answer = await deps.fetcher(url, {
      headers: { authorization: `Bearer ${issued.value}` },
      redirect: 'follow',
      signal,
    });
    if (answer.status !== 200) return refusal(statusRefusal(answer.status));
    return success({ answer, file });
  };
  return { listing, fetchFile };
}

async function transcriptText(fetched: Fetched | null): Promise<ZoomOutcome<string | null>> {
  if (fetched === null) return success(null);
  if ((lengthOf(fetched.answer, fetched.file.bytes) ?? Infinity) > VTT_LIMIT_BYTES) {
    return refusal('refused');
  }
  const text = await fetched.answer.text();
  return text.length > VTT_LIMIT_BYTES ? refusal('refused') : success(text);
}

function downloadOf(fetched: Fetched | null): ZoomOutcome<ZoomDownload> {
  if (fetched === null) return refusal('not_found');
  const length = lengthOf(fetched.answer, fetched.file.bytes);
  const stream = fetched.answer.body;
  if (length === null || stream === null) return refusal('refused');
  return success({ stream, length, contentType: fetched.file.contentType });
}

export function zoomRecordings(config: ZoomConfig, deps: OutboundDeps): ZoomRecordings {
  const calls = zoomCalls(config, deps);
  const bounded = <T>(work: (signal: AbortSignal) => Promise<ZoomOutcome<T>>) =>
    boundedCall(work, deps.timers, 'unreachable');
  return {
    recordingsOf: (uuid) =>
      bounded(async (signal) => {
        const found = await calls.listing(uuid, signal);
        return found.ok ? success(found.value.set) : found;
      }),
    transcriptVtt: (uuid) =>
      bounded(async (signal) => {
        const pick = (files: readonly ZoomFile[]) =>
          files.find((file) => file.kind === 'transcript');
        const fetched = await calls.fetchFile(uuid, pick, signal);
        return fetched.ok ? transcriptText(fetched.value) : fetched;
      }),
    open: (uuid, fileId) =>
      bounded(async (signal) => {
        const pick = (files: readonly ZoomFile[]) => files.find((file) => file.fileId === fileId);
        const fetched = await calls.fetchFile(uuid, pick, signal);
        return fetched.ok ? downloadOf(fetched.value) : fetched;
      }),
  };
}
