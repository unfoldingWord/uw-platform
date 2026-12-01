import OpenAI from 'openai';
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import { z } from 'zod';
import type { VerbName } from '@uw/contracts';
import {
  notWiredCall,
  ProviderMismatchError,
  ToolOutsideToolsetError,
  type ModelEngine,
  type StepCall,
  type StopReason,
  type ToolCall,
  type TurnMessage,
  type TurnRequest,
  type TurnResult,
} from '@uw/harness';
import type { EngineConfig } from '../config.ts';
import { toolSchema } from '../tool-schemas.ts';

type ProviderPreferences = {
  readonly order?: readonly string[];
  readonly allow_fallbacks?: false;
  readonly zdr?: true;
  readonly data_collection?: 'deny';
};

const zeroRetention = { zdr: true, data_collection: 'deny' } as const;

type OpenRouterBody = ChatCompletionCreateParamsNonStreaming & {
  readonly provider?: ProviderPreferences;
  readonly usage: { readonly include: true };
};

const MICROS_PER_UNIT = 1_000_000;
const nonAlphanumeric = /[^a-z0-9]/gu;

const finishReasons: ReadonlyMap<string, StopReason> = new Map([
  ['stop', 'end_turn'],
  ['tool_calls', 'tool_use'],
  ['length', 'max_tokens'],
  ['content_filter', 'refused'],
]);

const servedBy = z.string();
const reportedCost = z.number().nonnegative();

function clientOf(config: EngineConfig): OpenAI | null {
  const account = config.AI_GATEWAY_ACCOUNT_ID;
  const gateway = config.AI_GATEWAY_ID;
  const apiKey = config.OPENROUTER_API_KEY;
  if (!account || !gateway || !apiKey) return null;
  const token = config.AI_GATEWAY_TOKEN;
  return new OpenAI({
    apiKey,
    baseURL: `https://gateway.ai.cloudflare.com/v1/${account}/${gateway}/openrouter/v1`,
    organization: null,
    project: null,
    fetch: config.fetch,
    defaultHeaders: token ? { 'cf-aig-authorization': `Bearer ${token}` } : {},
    maxRetries: 0,
  });
}

function messageOf(message: TurnMessage): ChatCompletionMessageParam {
  if (message.role === 'user') return { role: 'user', content: message.text };
  if (message.role === 'tool' || message.role === 'step') {
    const output = message.isError ? { error: message.output ?? null } : (message.output ?? null);
    return { role: 'tool', tool_call_id: message.callId, content: JSON.stringify(output) };
  }
  const named = [
    ...message.toolCalls.map((call) => ({ ...call, name: call.verb })),
    ...(message.stepCalls ?? []),
  ];
  const calls = named.map((call) => ({
    id: call.callId,
    type: 'function' as const,
    function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
  }));
  return {
    role: 'assistant',
    content: message.text,
    ...(calls.length > 0 ? { tool_calls: calls } : {}),
  };
}

function historyOf(request: TurnRequest): ChatCompletionMessageParam[] {
  const called = new Set<string>();
  for (const message of request.messages) {
    if (message.role === 'assistant') {
      message.toolCalls.forEach((call) => called.add(call.callId));
      message.stepCalls?.forEach((call) => called.add(call.callId));
    }
    if ((message.role === 'tool' || message.role === 'step') && !called.has(message.callId)) {
      throw new Error(`tool result ${message.callId} answers no earlier tool call`);
    }
  }
  return [{ role: 'system', content: request.instructions }, ...request.messages.map(messageOf)];
}

function toolsOf(request: TurnRequest): ChatCompletionTool[] {
  const step = request.stepTool === undefined ? [] : [request.stepTool];
  return [...request.tools.map(toolSchema), ...step].map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
  }));
}

function providerOf(request: TurnRequest): ProviderPreferences | null {
  const pin = request.pinnedProvider;
  const pinned = pin === null ? {} : { order: [pin], allow_fallbacks: false as const };
  const retention = request.zeroRetention === true ? zeroRetention : {};
  const preferences = { ...pinned, ...retention };
  return Object.keys(preferences).length === 0 ? null : preferences;
}

function bodyOf(request: TurnRequest): OpenRouterBody {
  const provider = providerOf(request);
  return {
    model: request.model,
    messages: historyOf(request),
    tools: toolsOf(request),
    tool_choice: 'auto',
    ...(provider === null ? {} : { provider }),
    usage: { include: true },
  };
}

function argumentsOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

type Calls = { readonly toolCalls: ToolCall[]; readonly stepCalls: StepCall[] };

function callsOf(reply: ChatCompletion, request: TurnRequest): Calls {
  const found: Calls = { toolCalls: [], stepCalls: [] };
  const offered: readonly VerbName[] = request.tools;
  for (const call of reply.choices[0]?.message.tool_calls ?? []) {
    const name = call.type === 'function' ? call.function.name : call.custom.name;
    if (call.type !== 'function') throw new ToolOutsideToolsetError(name);
    const input = argumentsOf(call.function.arguments);
    const verb = offered.find((offeredName) => offeredName === name);
    if (verb !== undefined) found.toolCalls.push({ callId: call.id, verb, input });
    else if (name === request.stepTool?.name)
      found.stepCalls.push({ callId: call.id, name, input });
    else throw new ToolOutsideToolsetError(name);
  }
  return found;
}

function comparable(provider: string): string {
  return provider.normalize('NFKC').toLowerCase().replace(nonAlphanumeric, '');
}

function resolvedProvider(served: string | undefined, pin: string | null): string {
  const resolved = served?.normalize('NFKC').trim().toLowerCase() ?? '';
  if (resolved === '') throw new ProviderMismatchError(pin, null);
  if (pin === null) return resolved;
  if (comparable(resolved) !== comparable(pin)) throw new ProviderMismatchError(pin, resolved);
  return pin;
}

function usageOf(reply: ChatCompletion): TurnResult['usage'] {
  const cost = reportedCost.safeParse(Reflect.get(reply.usage ?? {}, 'cost')).data;
  return {
    inputTokens: reply.usage?.prompt_tokens ?? 0,
    outputTokens: reply.usage?.completion_tokens ?? 0,
    costMicros: cost === undefined ? null : Math.round(cost * MICROS_PER_UNIT),
    costBasis: 'metered',
  };
}

function stopOf(reply: ChatCompletion): StopReason {
  return finishReasons.get(reply.choices[0]?.finish_reason ?? '') ?? 'refused';
}

function resultFrom(reply: ChatCompletion, request: TurnRequest): TurnResult {
  const served = servedBy.safeParse(Reflect.get(reply, 'provider'));
  const provider = resolvedProvider(served.data, request.pinnedProvider);
  return {
    ...callsOf(reply, request),
    text: reply.choices[0]?.message.content ?? null,
    stopReason: stopOf(reply),
    usage: usageOf(reply),
    resolvedProvider: provider,
    resolvedModel: reply.model,
  };
}

export function openrouterMessagesTurn(config: EngineConfig): ModelEngine['turn'] {
  const client = clientOf(config);
  if (client === null) return () => notWiredCall('modelEngine', 'turn');
  return async (request) => {
    const reply = await client.chat.completions.create(bodyOf(request));
    return resultFrom(reply, request);
  };
}
