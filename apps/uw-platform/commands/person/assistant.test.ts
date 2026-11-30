import { describe, expect, it } from 'vitest';
import { systemPrincipal } from '@uw/core/principal';
import type { Kernel } from '@uw/harness';
import { enableAssistant, type AssistantCommandDeps } from './assistant.ts';
import type { NameCheck } from '../../assistants/google/name-check.ts';

function depsChecking(answer: NameCheck): { deps: AssistantCommandDeps; enabled: string[] } {
  const enabled: string[] = [];
  const assistants = {
    enable: async (_caller: unknown, input: { name: string }) => {
      enabled.push(input.name);
      return { status: 'accepted', value: { harnessId: 'h' } } as const;
    },
  };
  const deps = {
    kernel: { assistants } as unknown as Kernel,
    caller: { actor: systemPrincipal(), traceId: 't', requestId: null },
    held: async () => null,
    nameCheck: async () => answer,
    drive: async () => undefined,
  };
  return { deps, enabled };
}

const command = { command: 'enable_assistant', requestId: 'r', name: 'barnabas' } as const;

describe('PA-14 turning an assistant on refuses a name Google cannot check', () => {
  it('refuses assistant_name_check_unavailable and makes nothing', async () => {
    const { deps, enabled } = depsChecking('unverifiable');
    expect(await enableAssistant(deps, command)).toEqual({
      ok: false,
      reason: 'assistant_name_check_unavailable',
    });
    expect(enabled).toEqual([]);
  });

  it('refuses a taken name and turns on a free one', async () => {
    const taken = depsChecking('taken');
    expect(await enableAssistant(taken.deps, command)).toEqual({
      ok: false,
      reason: 'assistant_name_taken',
    });
    const free = depsChecking('free');
    expect(await enableAssistant(free.deps, command)).toEqual({ ok: true });
    expect(free.enabled).toEqual(['barnabas']);
  });
});
