import Anthropic from '@anthropic-ai/sdk';
import type { VerbName } from '@uw/contracts';
import {
  notWiredCall,
  ProviderMismatchError,
  ZeroRetentionUnavailableError,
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
import { costMicrosOf } from './prices.ts';

const PROVIDER = 'anthropic';
const MAX_TOKENS = 4096;

type ToolResultBlock = Anthropic.ToolResultBlockParam;

const stopReasons: ReadonlyMap<string, StopReason> = new Map([
  ['end_turn', 'end_turn'],
  ['stop_sequence', 'end_turn'],
  ['tool_use', 'tool_use'],
  ['max_tokens', 'max_tokens'],
  ['refusal', 'refused'],
]);

function clientOf(config: EngineConfig): Anthropic | null {
  const account = config.AI_GATEWAY_ACCOUNT_ID;
  const gateway = config.AI_GATEWAY_ID;
  const apiKey = config.ANTHROPIC_API_KEY;
  if (!account || !gateway || !apiKey) return null;
  const token = config.AI_GATEWAY_TOKEN;
  return new Anthropic({
    apiKey,
    authToken: null,
    baseURL: `https://gateway.ai.cloudflare.com/v1/${account}/${gateway}/anthropic`,
    fetch: config.fetch,
    defaultHeaders: token ? { 'cf-aig-authorization': `Bearer ${token}` } : {},
    maxRetries: 0,
  });
}

function assistantOf(message: Extract<TurnMessage, { role: 'assistant' }>): Anthropic.MessageParam {
  const text: Anthropic.ContentBlockParam[] =
    message.text === null ? [] : [{ type: 'text', text: message.text }];
  const named = [
    ...message.toolCalls.map((call) => ({ ...call, name: call.verb })),
    ...(message.stepCalls ?? []),
  ];
  const calls: Anthropic.ContentBlockParam[] = named.map((call) => ({
    type: 'tool_use',
    id: call.callId,
    name: call.name,
    input: call.input,
  }));
  return { role: 'assistant', content: [...text, ...calls] };
}

function resultOf(message: Extract<TurnMessage, { role: 'tool' | 'step' }>): ToolResultBlock {
  return {
    type: 'tool_result',
    tool_use_id: message.callId,
    content: JSON.stringify(message.output ?? null),
    is_error: message.isError,
  };
}

function historyOf(messages: readonly TurnMessage[]): Anthropic.MessageParam[] {
  const history: Anthropic.MessageParam[] = [];
  const called = new Set<string>();
  let results: ToolResultBlock[] = [];
  const flush = () => {
    if (results.length > 0) history.push({ role: 'user', content: results });
    results = [];
  };
  for (const message of messages) {
    if (message.role === 'tool' || message.role === 'step') {
      if (!called.has(message.callId)) {
        throw new Error(`tool result ${message.callId} answers no earlier tool call`);
      }
      results.push(resultOf(message));
      continue;
    }
    flush();
    if (message.role === 'user') history.push({ role: 'user', content: message.text });
    else {
      message.toolCalls.forEach((call) => called.add(call.callId));
      message.stepCalls?.forEach((call) => called.add(call.callId));
      history.push(assistantOf(message));
    }
  }
  flush();
  return history;
}

type Calls = { readonly toolCalls: ToolCall[]; readonly stepCalls: StepCall[] };

function callsOf(content: readonly Anthropic.ContentBlock[], request: TurnRequest): Calls {
  const found: Calls = { toolCalls: [], stepCalls: [] };
  const offered: readonly VerbName[] = request.tools;
  for (const block of content) {
    if (block.type !== 'tool_use') continue;
    const { id: callId, name, input } = block;
    const verb = offered.find((offeredName) => offeredName === name);
    if (verb !== undefined) found.toolCalls.push({ callId, verb, input });
    else if (name === request.stepTool?.name) found.stepCalls.push({ callId, name, input });
    else throw new ToolOutsideToolsetError(name);
  }
  return found;
}

function textOf(content: readonly Anthropic.ContentBlock[]): string | null {
  const parts = content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
  return parts.length === 0 ? null : parts.join('\n');
}

function resultFrom(reply: Anthropic.Message, request: TurnRequest): TurnResult {
  const { input_tokens: inputTokens, output_tokens: outputTokens } = reply.usage;
  return {
    ...callsOf(reply.content, request),
    text: textOf(reply.content),
    stopReason: stopReasons.get(reply.stop_reason ?? '') ?? 'refused',
    usage: {
      inputTokens,
      outputTokens,
      costMicros: costMicrosOf(reply.model, inputTokens, outputTokens),
      costBasis: 'metered',
    },
    resolvedProvider: PROVIDER,
    resolvedModel: reply.model,
  };
}

export function claudeMessagesTurn(config: EngineConfig): ModelEngine['turn'] {
  const client = clientOf(config);
  if (client === null) return () => notWiredCall('modelEngine', 'turn');
  return async (request) => {
    if (request.zeroRetention === true) throw new ZeroRetentionUnavailableError('claude-messages');
    const pinned = request.pinnedProvider;
    if (pinned !== null && pinned !== PROVIDER) throw new ProviderMismatchError(pinned, PROVIDER);
    const messages = historyOf(request.messages);
    const step = request.stepTool === undefined ? [] : [request.stepTool];
    const tools = [...request.tools.map(toolSchema), ...step].map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));
    const reply = await client.messages.create({
      model: request.model,
      system: request.instructions,
      max_tokens: MAX_TOKENS,
      tools,
      messages,
    });
    return resultFrom(reply, request);
  };
}
