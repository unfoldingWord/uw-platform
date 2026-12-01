import type { VerbName } from '@uw/contracts';
import { ProviderMismatchError } from '../port-errors.ts';
import type {
  ModelEngine,
  StepCall,
  StepTool,
  ToolCall,
  TurnMessage,
  TurnRequest,
  TurnResult,
} from '../ports.ts';

export const TURN_LIMIT = 40;

export type ToolReply = { readonly output: unknown; readonly isError: boolean };
export type ToolCaller = { call(verb: VerbName, input: unknown): Promise<ToolReply> };

export type LoopStep = {
  readonly tool: StepTool;
  problems(input: unknown): readonly string[];
};
type LoopRequest = Omit<TurnRequest, 'messages' | 'stepTool'> & {
  readonly prompt: string;
  readonly history?: readonly TurnMessage[];
  readonly turnLimit?: number;
  readonly step?: LoopStep;
};
type LoopUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number | null;
};
export type LoopResult = {
  readonly outcome: 'ended' | 'turn_limit' | 'refused';
  readonly text: string | null;
  readonly usage: LoopUsage;
  readonly resolvedProvider: string | null;
  readonly resolvedModel: string;
  readonly toolsCalled: readonly VerbName[];
  readonly turns: number;
};
export type SteppedLoop = LoopResult & {
  readonly reported: { readonly input: unknown } | null;
  readonly messages: readonly TurnMessage[];
};

type Tally = {
  usage: LoopUsage;
  provider: string | null;
  model: string;
  readonly tools: VerbName[];
  turns: number;
};

async function answer(tools: ToolCaller, call: ToolCall): Promise<TurnMessage> {
  const base = { role: 'tool' as const, callId: call.callId, verb: call.verb };
  try {
    const reply = await tools.call(call.verb, call.input);
    return { ...base, output: reply.output, isError: reply.isError };
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    return { ...base, output: { error: name }, isError: true };
  }
}

const REPORT_LAST = 'report again after reading the results of your other tool calls';

function stepAnswer(step: LoopStep | undefined, call: StepCall): TurnMessage {
  const base = { role: 'step' as const, callId: call.callId, isError: true };
  if (step === undefined || call.name !== step.tool.name) {
    return { ...base, output: { error: 'unknown tool' } };
  }
  const problems = step.problems(call.input);
  return { ...base, output: { problems: problems.length === 0 ? [REPORT_LAST] : problems } };
}

function reportOf(step: LoopStep | undefined, result: TurnResult): StepCall | undefined {
  const calls = result.stepCalls ?? [];
  if (step === undefined || result.toolCalls.length > 0) return undefined;
  return calls.find(
    (call) => call.name === step.tool.name && step.problems(call.input).length === 0,
  );
}

function said(result: TurnResult, calls: readonly StepCall[]): TurnMessage {
  const base = { role: 'assistant' as const, text: result.text, toolCalls: result.toolCalls };
  return calls.length === 0 ? base : { ...base, stepCalls: calls };
}

function summed(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a + b;
}

function counted(tally: Tally, result: TurnResult): void {
  if (tally.turns > 0 && result.resolvedProvider !== tally.provider) {
    throw new ProviderMismatchError(tally.provider, result.resolvedProvider);
  }
  if (tally.turns === 0) tally.provider = result.resolvedProvider;
  tally.turns += 1;
  tally.model = result.resolvedModel;
  const { usage } = tally;
  tally.usage = {
    inputTokens: usage.inputTokens + result.usage.inputTokens,
    outputTokens: usage.outputTokens + result.usage.outputTokens,
    costMicros: summed(usage.costMicros, result.usage.costMicros),
  };
}

function calling(tally: Tally, calls: readonly ToolCall[]): void {
  for (const call of calls) {
    if (!tally.tools.includes(call.verb)) tally.tools.push(call.verb);
  }
}

type Ending = {
  readonly messages: readonly TurnMessage[];
  readonly reported?: StepCall | undefined;
};

function finished(
  tally: Tally,
  outcome: LoopResult['outcome'],
  text: string | null,
  ending: Ending,
): SteppedLoop {
  return {
    outcome,
    text,
    usage: tally.usage,
    resolvedProvider: tally.provider,
    resolvedModel: tally.model,
    toolsCalled: [...tally.tools],
    turns: tally.turns,
    reported: ending.reported === undefined ? null : { input: ending.reported.input },
    messages: [...ending.messages],
  };
}

function limitOf(turnLimit: number | undefined): number {
  const valid = turnLimit !== undefined && Number.isSafeInteger(turnLimit) && turnLimit > 0;
  return valid ? Math.min(turnLimit, TURN_LIMIT) : TURN_LIMIT;
}

type Turned = {
  readonly tally: Tally;
  readonly result: TurnResult;
  readonly messages: TurnMessage[];
  readonly step: LoopStep | undefined;
  readonly limit: number;
};

function endingOf(turned: Turned): SteppedLoop | null {
  const { tally, result, messages, step, limit } = turned;
  const stepCalls = result.stepCalls ?? [];
  if (result.stopReason === 'refused') return finished(tally, 'refused', result.text, { messages });
  const reported = reportOf(step, result);
  if (reported !== undefined || (result.toolCalls.length === 0 && stepCalls.length === 0)) {
    messages.push(said(result, stepCalls));
    return finished(tally, 'ended', result.text, { messages, reported });
  }
  if (tally.turns >= limit) return finished(tally, 'turn_limit', null, { messages });
  return null;
}

export async function runToolLoop(
  turn: ModelEngine['turn'],
  tools: ToolCaller,
  request: LoopRequest,
  onTurn: () => Promise<void>,
): Promise<SteppedLoop> {
  const { prompt, history, turnLimit, step, ...rest } = request;
  const limit = limitOf(turnLimit);
  const messages: TurnMessage[] = [...(history ?? []), { role: 'user', text: prompt }];
  const usage = { inputTokens: 0, outputTokens: 0, costMicros: 0 };
  const tally: Tally = { usage, provider: null, model: request.model, tools: [], turns: 0 };
  const offered = step === undefined ? {} : { stepTool: step.tool };
  for (;;) {
    const result = await turn({ ...rest, ...offered, messages: [...messages] });
    counted(tally, result);
    await onTurn();
    const ending = endingOf({ tally, result, messages, step, limit });
    if (ending !== null) return ending;
    const stepCalls = result.stepCalls ?? [];
    calling(tally, result.toolCalls);
    messages.push(said(result, stepCalls));
    for (const call of result.toolCalls) messages.push(await answer(tools, call));
    for (const call of stepCalls) messages.push(stepAnswer(step, call));
  }
}
