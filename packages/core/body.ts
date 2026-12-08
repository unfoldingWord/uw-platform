type BodyChunk = { readonly done: boolean; readonly value?: Uint8Array | undefined };

type BodyReader = { read(): Promise<BodyChunk>; cancel(): Promise<void> };

export type BodySource = {
  readonly headers: { get(name: string): string | null };
  readonly body: { getReader(): BodyReader } | null;
};

export type BodyTextDecoder = {
  decode(bytes?: Uint8Array, options?: { readonly stream?: boolean }): string;
};

export async function boundedBodyText(
  source: BodySource,
  most: number,
  decoder: BodyTextDecoder,
): Promise<string | null> {
  if (Number(source.headers.get('content-length')) > most) return null;
  if (source.body === null) return '';
  const reader = source.body.getReader();
  let received = 0;
  let text = '';
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    const bytes = chunk.value ?? new Uint8Array(0);
    received += bytes.byteLength;
    if (received > most) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(bytes, { stream: true });
  }
  return text + decoder.decode();
}
