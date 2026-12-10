import { describe, expect, it } from 'vitest';
import { policyOf } from '@uw/ui/components/csp.ts';
import { inlineScripts } from '@uw/ui/components/inline-scripts.ts';
import { htmlResponse, jsonResponse } from './respond.ts';

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}'`;
}

describe('OF a screen the service worker builds carries the same headers as the server', () => {
  it('sets the content security policy the server sets, and is never cached', async () => {
    const response = await htmlResponse('<!DOCTYPE html><p>x</p>', 'uw.example');
    const hashes = await Promise.all(inlineScripts.map(sha256));
    expect(response.headers.get('content-security-policy')).toBe(policyOf('uw.example', hashes));
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('same-origin');
    expect(await response.text()).toBe('<!DOCTYPE html><p>x</p>');
  });

  it('answers JSON with its status', async () => {
    const response = jsonResponse(202, { status: 'queued' });
    expect(response.status).toBe(202);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ status: 'queued' });
  });
});
