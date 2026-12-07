import type { Engine, VerbName } from '@uw/contracts';
import {
  runToolLoop,
  type LoopStep,
  type ModelEngine,
  type ToolCaller,
  type TurnMessage,
} from '@uw/harness';

export type Checkout = {
  readonly repository: string;
  readonly branch: string;
  readonly defaultBranch: string;
  readonly expectedHead: string | null;
  readonly fix: boolean;
};

type GitHubAccess = {
  readonly token: () => Promise<string | null>;
  readonly unwired: (host: string, path: string) => void;
};

type EngineEgress = {
  readonly mcp: (request: Request) => Promise<Response>;
  readonly github: GitHubAccess | null;
  refused(host: string, path: string): void;
};

export type EngineWork = {
  readonly runId: string;
  readonly itemId: string;
  readonly traceId: string;
  readonly persona: string;
  readonly model: string;
  readonly pinnedProvider: string;
  readonly instructions: string;
  readonly prompt: string;
  readonly toolset: readonly VerbName[];
  readonly checkout: Checkout | null;
  readonly tools: ToolCaller;
  readonly onTurn: () => Promise<void>;
  readonly egress: EngineEgress;
  readonly step?: LoopStep;
  readonly history?: readonly TurnMessage[];
  readonly turnLimit?: number;
};

export type EngineWorkResult = {
  readonly outcome: 'ended' | 'turn_limit' | 'refused' | 'checks_not_run_locally';
  readonly text: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costMicros: number | null;
  readonly computeMinor: number | null;
  readonly resolvedProvider: string | null;
  readonly resolvedModel: string;
  readonly toolsCalled: readonly VerbName[];
  readonly reported?: { readonly input: unknown } | null;
  readonly history?: readonly TurnMessage[];
};

export type EngineAdapter = {
  readonly key: Engine;
  readonly turn: ModelEngine['turn'] | null;
  work(input: EngineWork): Promise<EngineWorkResult>;
};

export function messageWork(
  engine: Engine,
  turn: ModelEngine['turn'],
): (input: EngineWork) => Promise<EngineWorkResult> {
  return async (input) => {
    const { model, pinnedProvider, persona, instructions, traceId, prompt } = input;
    const request = { engine, model, pinnedProvider, persona, instructions, traceId, prompt };
    const { step, history, turnLimit } = input;
    const extra = {
      ...(step === undefined ? {} : { step }),
      ...(history === undefined ? {} : { history }),
      ...(turnLimit === undefined ? {} : { turnLimit }),
    };
    const loop = await runToolLoop(
      turn,
      input.tools,
      { ...request, ...extra, tools: input.toolset },
      input.onTurn,
    );
    return {
      outcome: loop.outcome,
      text: loop.text,
      inputTokens: loop.usage.inputTokens,
      outputTokens: loop.usage.outputTokens,
      costMicros: loop.usage.costMicros,
      computeMinor: null,
      resolvedProvider: loop.resolvedProvider,
      resolvedModel: loop.resolvedModel,
      toolsCalled: loop.toolsCalled,
      reported: loop.reported,
      history: loop.messages,
    };
  };
}
