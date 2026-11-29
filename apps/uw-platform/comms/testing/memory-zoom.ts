import { refusal, success } from '../outbound/bounded.ts';
import {
  recordingSetOf,
  type ZoomFile,
  type ZoomOutcome,
  type ZoomRecordings,
} from '../zoom/client.ts';
import type { ZoomFailure, ZoomSubject, ZoomWorld, ZoomWorldMeeting } from './zoom-contract.ts';

const extensions: Readonly<Record<string, string>> = {
  MP4: 'MP4',
  M4A: 'M4A',
  TRANSCRIPT: 'VTT',
};

function zoomDownloadUrl(fileId: string): string {
  return `https://zoom.us/rec/download/${encodeURIComponent(fileId)}`;
}

export function zoomApiJson(meeting: ZoomWorldMeeting): Record<string, unknown> {
  return {
    uuid: meeting.uuid,
    id: meeting.meetingId,
    ...(meeting.hostEmail === null ? {} : { host_email: meeting.hostEmail }),
    ...(meeting.topic === null ? {} : { topic: meeting.topic }),
    start_time: meeting.startTime,
    recording_files: meeting.files.map((file) => ({
      id: file.fileId,
      meeting_id: meeting.uuid,
      recording_start: meeting.startTime,
      recording_end: meeting.startTime,
      file_type: file.fileType,
      file_extension: extensions[file.fileType] ?? 'BIN',
      file_size: file.bytes.byteLength,
      download_url: zoomDownloadUrl(file.fileId),
      status: 'completed',
      recording_type: file.recordingType,
    })),
  };
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new Blob([Uint8Array.from(bytes)]).stream();
}

type Found = { readonly meeting: ZoomWorldMeeting; readonly files: readonly ZoomFile[] };

function memoryReads(world: ZoomWorld) {
  const find = (uuid: string): ZoomOutcome<Found> => {
    const meeting = world.meetings.find((candidate) => candidate.uuid === uuid);
    const set = meeting === undefined ? null : recordingSetOf(zoomApiJson(meeting));
    if (meeting === undefined || set === null) return refusal('not_found');
    return success({ meeting, files: set.files });
  };
  const bytesOf = (found: Found, fileId: string): Uint8Array | null =>
    found.meeting.files.find((file) => file.fileId === fileId)?.bytes ?? null;
  return { find, bytesOf };
}

export function memoryZoom(world: ZoomWorld): ZoomSubject {
  let failure: ZoomFailure | null = null;
  const failed = (): ZoomOutcome<never> | null => {
    const next = failure;
    failure = null;
    if (next === null) return null;
    return refusal(next === 'garbage' ? 'refused' : 'unreachable');
  };
  const { find, bytesOf } = memoryReads(world);
  const zoom: ZoomRecordings = {
    recordingsOf: async (uuid) => {
      const stop = failed();
      if (stop !== null) return stop;
      const meeting = world.meetings.find((candidate) => candidate.uuid === uuid);
      const set = meeting === undefined ? null : recordingSetOf(zoomApiJson(meeting));
      return set === null ? refusal('not_found') : success(set);
    },
    transcriptVtt: async (uuid) => {
      const stop = failed();
      if (stop !== null) return stop;
      const found = find(uuid);
      if (!found.ok) return found;
      const file = found.value.files.find((candidate) => candidate.kind === 'transcript');
      const bytes = file === undefined ? null : bytesOf(found.value, file.fileId);
      return success(bytes === null ? null : new TextDecoder().decode(bytes));
    },
    open: async (uuid, fileId) => {
      const stop = failed();
      if (stop !== null) return stop;
      const found = find(uuid);
      if (!found.ok) return found;
      const file = found.value.files.find((candidate) => candidate.fileId === fileId);
      const bytes = bytesOf(found.value, fileId);
      if (file === undefined || bytes === null) return refusal('not_found');
      return success({
        stream: streamOf(bytes),
        length: bytes.byteLength,
        contentType: file.contentType,
      });
    },
  };
  return {
    zoom,
    failNext: (next) => {
      failure = next;
    },
  };
}
