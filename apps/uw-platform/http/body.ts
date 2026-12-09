import { boundedBodyText } from '@uw/core/body';

export const MAX_BODY_BYTES = 256 * 1024;

type Json = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

export function boundedText(
  request: Request,
  most: number = MAX_BODY_BYTES,
): Promise<string | null> {
  return boundedBodyText(request, most, new TextDecoder());
}

export async function boundedJson(request: Request): Promise<Json> {
  const text = await boundedText(request);
  if (text === null) return { ok: false };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}
