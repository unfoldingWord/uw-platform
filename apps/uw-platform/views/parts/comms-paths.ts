const segment = (value: string): string => encodeURIComponent(value);

export function meetingRecordingPath(meetingPageId: string, recordingId: string): string {
  return `/meetings/${segment(meetingPageId)}/recordings/${segment(recordingId)}`;
}

export function transcriptLinePath(transcriptPageId: string, line: number): string {
  return `/pages/${segment(transcriptPageId)}?line=${String(line)}#line-${String(line)}`;
}
