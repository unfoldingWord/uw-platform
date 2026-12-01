import type { VerbName } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { ProviderMismatchError, ToolOutsideToolsetError } from '../port-errors.ts';
import type { StepCall, ToolCall, TurnRequest, TurnResult } from '../ports.ts';
import { runToolLoop, TURN_LIMIT, type ToolCaller, type ToolReply } from './tool-loop.ts';

type Scripted = {
  readonly turn: (request: TurnRequest) => Promise<TurnResult>;
  readonly requests: TurnRequest[];
};

const request = {
  engine: 'openrouter-messages' as const,
  model: 'z-ai/glm-5.3-flash',
  pinnedProvider: 'z-ai',
  persona: 'agent:builder',
  instructions: 'Build the item.',
  tools: ['read_page', 'get_health'] as VerbName[],
  traceId: 'trace-1',
  prompt: 'Work the item.',
};

function call(callId: string, verb: VerbName): ToolCall {
  return { callId, verb, input: { callId } };
}

function result(change: Partial<TurnResult> = {}): TurnResult {
  return {
    toolCalls: [],
    text: 'done',
    stopReason: 'end_turn',
    usage: { inputTokens: 10, outputTokens: 5, costMicros: 100, costBasis: 'metered' },
    resolvedProvider: 'z-ai',
    resolvedModel: 'z-ai/glm-5.3-flash',
    ...change,
  };
}

function scripted(replies: readonly (TurnResult | Error)[]): Scripted {
  const requests: TurnRequest[] = [];
  let index = 0;
  const turn = async (next: TurnRequest): Promise<TurnResult> => {
    requests.push(next);
    const reply = replies[Math.min(index, replies.length - 1)];
    index += 1;
    if (reply === undefined) throw new Error('no reply scripted');
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { turn, requests };
}

function recording(answer: (verb: VerbName) => ToolReply | Error): ToolCaller & {
  readonly calls: VerbName[];
} {
  const calls: VerbName[] = [];
  return {
    calls,
    call: async (verb) => {
      calls.push(verb);
      const reply = answer(verb);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

function fine(): ToolCaller & { readonly calls: VerbName[] } {
  return recording(() => ({ output: { fine: true }, isError: false }));
}

const noop = async (): Promise<void> => undefined;

async function answersEachCall(): Promise<void> {
  const { turn, requests } = scripted([
    result({ toolCalls: [call('a', 'read_page'), call('b', 'get_health')], text: null }),
    result({ text: 'all done' }),
  ]);
  const tools = recording((verb) => ({ output: { verb }, isError: false }));
  const loop = await runToolLoop(turn, tools, request, noop);
  expect(loop).toMatchObject({ outcome: 'ended', text: 'all done', turns: 2 });
  expect(tools.calls).toEqual(['read_page', 'get_health']);
  expect(requests[0]?.messages).toEqual([{ role: 'user', text: 'Work the item.' }]);
  expect(requests[0]).not.toHaveProperty('prompt');
  expect(requests[1]?.messages).toEqual([
    { role: 'user', text: 'Work the item.' },
    {
      role: 'assistant',
      text: null,
      toolCalls: [call('a', 'read_page'), call('b', 'get_health')],
    },
    { role: 'tool', callId: 'a', verb: 'read_page', output: { verb: 'read_page' }, isError: false },
    {
      role: 'tool',
      callId: 'b',
      verb: 'get_health',
      output: { verb: 'get_health' },
      isError: false,
    },
  ]);
}

async function toolErrorReturned(): Promise<void> {
  const { turn, requests } = scripted([
    result({ toolCalls: [call('a', 'read_page')], text: null }),
    result(),
  ]);
  const tools = recording(() => ({ output: { reason: 'page_not_found' }, isError: true }));
  expect((await runToolLoop(turn, tools, request, noop)).outcome).toBe('ended');
  expect(requests[1]?.messages.at(-1)).toEqual({
    role: 'tool',
    callId: 'a',
    verb: 'read_page',
    output: { reason: 'page_not_found' },
    isError: true,
  });
}

async function toolThrowAnswered(): Promise<void> {
  const { turn, requests } = scripted([
    result({ toolCalls: [call('a', 'read_page')], text: null }),
    result(),
  ]);
  const tools = recording(() => new TypeError('the socket closed with a secret in it'));
  expect((await runToolLoop(turn, tools, request, noop)).outcome).toBe('ended');
  expect(requests[1]?.messages.at(-1)).toEqual({
    role: 'tool',
    callId: 'a',
    verb: 'read_page',
    output: { error: 'TypeError' },
    isError: true,
  });
}

async function stopsAtTurnLimit(): Promise<void> {
  const reading = result({ toolCalls: [call('a', 'read_page')] });
  const last = result({ toolCalls: [call('z', 'get_health')] });
  const { turn, requests } = scripted([...Array.from({ length: 39 }, () => reading), last]);
  const tools = fine();
  let turns = 0;
  const loop = await runToolLoop(turn, tools, request, async () => {
    turns += 1;
  });
  expect(TURN_LIMIT).toBe(40);
  expect(loop).toMatchObject({ outcome: 'turn_limit', text: null, turns: 40 });
  expect(requests).toHaveLength(40);
  expect(turns).toBe(40);
  expect(tools.calls).toEqual(Array.from({ length: 39 }, () => 'read_page'));
  expect(loop.toolsCalled).toEqual(['read_page']);
}

async function providerChangeFails(): Promise<void> {
  const { turn } = scripted([
    result({ toolCalls: [call('a', 'read_page')] }),
    result({ resolvedProvider: 'deepinfra' }),
  ]);
  const failed = runToolLoop(turn, fine(), request, noop);
  await expect(failed).rejects.toBeInstanceOf(ProviderMismatchError);
  await expect(failed).rejects.toMatchObject({ pinned: 'z-ai', resolved: 'deepinfra' });
}

async function usageSummed(): Promise<void> {
  const { turn } = scripted([
    result({ toolCalls: [call('a', 'read_page'), call('b', 'read_page')] }),
    result({ toolCalls: [call('c', 'get_health')] }),
    result({ resolvedModel: 'z-ai/glm-5.3-flash-0930' }),
  ]);
  const loop = await runToolLoop(turn, fine(), request, noop);
  expect(loop.usage).toEqual({ inputTokens: 30, outputTokens: 15, costMicros: 300 });
  expect(loop.toolsCalled).toEqual(['read_page', 'get_health']);
  expect(loop.resolvedProvider).toBe('z-ai');
  expect(loop.resolvedModel).toBe('z-ai/glm-5.3-flash-0930');
}

async function unknownCostIsNull(): Promise<void> {
  const unknown = { inputTokens: 1, outputTokens: 1, costMicros: null, costBasis: 'metered' };
  const { turn } = scripted([
    result({ toolCalls: [call('a', 'read_page')] }),
    result({ usage: { ...unknown, costBasis: 'metered' } }),
  ]);
  expect((await runToolLoop(turn, fine(), request, noop)).usage.costMicros).toBeNull();
}

async function refusalsEndTheLoop(): Promise<void> {
  const outside = scripted([new ToolOutsideToolsetError('merge')]);
  await expect(runToolLoop(outside.turn, fine(), request, noop)).rejects.toBeInstanceOf(
    ToolOutsideToolsetError,
  );
  const tools = recording(() => ({ output: null, isError: false }));
  const stopped = scripted([result({ toolCalls: [call('a', 'read_page')] })]);
  const halt = async () => {
    throw new Error('run_stopped');
  };
  await expect(runToolLoop(stopped.turn, tools, request, halt)).rejects.toThrow('run_stopped');
  expect(tools.calls).toEqual([]);
}

async function engineRefusalEnds(): Promise<void> {
  const tools = fine();
  const refusing = result({
    toolCalls: [call('a', 'read_page')],
    stopReason: 'refused',
    text: 'I cannot help with that.',
  });
  const { turn } = scripted([refusing]);
  const loop = await runToolLoop(turn, tools, request, noop);
  expect(loop.outcome).toBe('refused');
  expect(loop.turns).toBe(1);
  expect(loop.text).toBe('I cannot help with that.');
  expect(tools.calls).toEqual([]);
}

const history = [
  { role: 'user' as const, text: 'What is on today?' },
  { role: 'assistant' as const, text: 'Nothing is booked.', toolCalls: [] },
];

async function historyPrepended(): Promise<void> {
  const { turn, requests } = scripted([result()]);
  await runToolLoop(turn, fine(), { ...request, history }, noop);
  expect(requests[0]?.messages).toEqual([...history, { role: 'user', text: 'Work the item.' }]);
  expect(requests[0]).not.toHaveProperty('history');
  expect(requests[0]).not.toHaveProperty('turnLimit');
}

async function noHistoryUnchanged(): Promise<void> {
  const { turn, requests } = scripted([result()]);
  await runToolLoop(turn, fine(), request, noop);
  const { prompt, ...rest } = request;
  expect(requests[0]).toStrictEqual({ ...rest, messages: [{ role: 'user', text: prompt }] });
}

async function turnsUntil(turnLimit: number): Promise<number> {
  const { turn } = scripted([result({ toolCalls: [call('a', 'read_page')] })]);
  return (await runToolLoop(turn, fine(), { ...request, turnLimit }, noop)).turns;
}

async function turnLimitClamped(): Promise<void> {
  expect(await turnsUntil(3)).toBe(3);
  expect(await turnsUntil(1000)).toBe(TURN_LIMIT);
}

async function invalidTurnLimitHeld(): Promise<void> {
  for (const limit of [Number.NaN, 0, -3, 2.5, Number.POSITIVE_INFINITY, 2 ** 53]) {
    expect(await turnsUntil(limit)).toBe(TURN_LIMIT);
  }
  expect(await turnsUntil(TURN_LIMIT + 1)).toBe(TURN_LIMIT);
  expect(await turnsUntil(1)).toBe(1);
}

describe('PA-2 the tool loop for an assistant turn', () => {
  it('prepends the thread history in order before the prompt', historyPrepended);

  it('sends exactly the request it sent before when no history is given', noHistoryUnchanged);

  it('stops at a lower turn limit and clamps a higher one to 40', turnLimitClamped);

  it(
    'holds the hard cap of 40 for a turn limit that is not a positive safe integer',
    invalidTurnLimitHeld,
  );
});

describe('the tool loop', () => {
  it(
    'GD-3 ends refused on a turn the engine refused, and calls no tool after it',
    engineRefusalEnds,
  );

  it(
    'HE-3 the loop answers each tool call with its result and ends on a turn without one',
    answersEachCall,
  );

  it('HE-3 a tool error is returned to the model as the tool result', toolErrorReturned);

  it('HE-3 a tool that throws is answered as an error, not thrown', toolThrowAnswered);

  it('HE-3 the loop stops at 40 turns with turn_limit', stopsAtTurnLimit);

  it(
    'HE-4 a provider that changes between turns fails the loop with ProviderMismatchError',
    providerChangeFails,
  );

  it('HE-3 usage and the tools called are summed across turns', usageSummed);

  it('a turn without a reported cost makes the summed cost unknown', unknownCostIsNull);

  it('a toolset refusal from the turn and a throw from onTurn end the loop', refusalsEndTheLoop);
});

const premiseTool = {
  name: 'report_premise',
  description: 'Report the premise.',
  inputSchema: { type: 'object' as const },
};
const step = {
  tool: premiseTool,
  problems: (input: unknown): readonly string[] =>
    typeof input === 'object' && input !== null && 'premise' in input ? [] : ['premise: missing'],
};

function stepCall(callId: string, input: unknown): StepCall {
  return { callId, name: 'report_premise', input };
}

async function stepCallEnds(): Promise<void> {
  const reported = { premise: 'held', reason: 'stale' };
  const { turn, requests } = scripted([
    result({ toolCalls: [call('a', 'read_page')], text: null }),
    result({ stepCalls: [stepCall('s', reported)], text: null }),
    result({ text: 'never asked' }),
  ]);
  const tools = fine();
  const loop = await runToolLoop(turn, tools, { ...request, step }, noop);
  expect(loop).toMatchObject({ outcome: 'ended', turns: 2, reported: { input: reported } });
  expect(requests).toHaveLength(2);
  expect(requests[0]?.stepTool).toEqual(premiseTool);
  expect(tools.calls).toEqual(['read_page']);
}

async function badStepCallAnswered(): Promise<void> {
  const { turn, requests } = scripted([
    result({ stepCalls: [stepCall('s1', { reason: 'no premise' })], text: null }),
    result({ stepCalls: [stepCall('s2', { premise: 'holds', reason: 'fine' })], text: null }),
  ]);
  const loop = await runToolLoop(turn, fine(), { ...request, step }, noop);
  expect(loop.reported).toEqual({ input: { premise: 'holds', reason: 'fine' } });
  expect(requests[1]?.messages.slice(-2)).toEqual([
    {
      role: 'assistant',
      text: null,
      toolCalls: [],
      stepCalls: [stepCall('s1', { reason: 'no premise' })],
    },
    { role: 'step', callId: 's1', output: { problems: ['premise: missing'] }, isError: true },
  ]);
}

async function noStepCallReportsNothing(): Promise<void> {
  const { turn, requests } = scripted([result({ text: 'premise holds, I think' })]);
  const loop = await runToolLoop(turn, fine(), { ...request, step }, noop);
  expect(loop).toMatchObject({ outcome: 'ended', reported: null });
  expect(loop.messages).toEqual([
    { role: 'user', text: 'Work the item.' },
    { role: 'assistant', text: 'premise holds, I think', toolCalls: [] },
  ]);
  const plain = await runToolLoop(scripted([result()]).turn, fine(), request, noop);
  expect(plain.reported).toBeNull();
  expect(requests[0]).toHaveProperty('stepTool');
}

async function reportWithReadsDeferred(): Promise<void> {
  const early = stepCall('s1', { premise: 'held', reason: 'guessing' });
  const later = { premise: 'holds', reason: 'the page shows it is still needed' };
  const { turn, requests } = scripted([
    result({ toolCalls: [call('a', 'read_page')], stepCalls: [early], text: null }),
    result({ stepCalls: [stepCall('s2', later)], text: null }),
  ]);
  const tools = fine();
  const loop = await runToolLoop(turn, tools, { ...request, step }, noop);
  expect(tools.calls).toEqual(['read_page']);
  expect(loop).toMatchObject({ outcome: 'ended', turns: 2, reported: { input: later } });
  expect(requests[1]?.messages.slice(-2)).toEqual([
    { role: 'tool', callId: 'a', verb: 'read_page', output: { fine: true }, isError: false },
    {
      role: 'step',
      callId: 's1',
      output: { problems: ['report again after reading the results of your other tool calls'] },
      isError: true,
    },
  ]);
}

describe('PE-5 a step tool the run answers itself', () => {
  it(
    'PE-5 a report sent with other tool calls waits until their results are read',
    reportWithReadsDeferred,
  );

  it('PE-5 a valid step call ends the loop and reports its input', stepCallEnds);

  it(
    'PE-5 an invalid step call is answered with its problems and can be corrected',
    badStepCallAnswered,
  );

  it(
    'PE-5 an answer with no step call reports nothing and keeps the conversation',
    noStepCallReportsNothing,
  );
});
