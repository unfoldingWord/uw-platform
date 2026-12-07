import type { PlanReport } from '@uw/contracts';
import { isSystemPrincipal } from '../access.ts';
import type { Caller } from '../caller.ts';
import { refused, type KernelOutcome } from '../outcome.ts';
import type { Ports, RunRow } from '../ports.ts';
import { beat, type BeatInput, type Beaten } from './beat.ts';
import { prompt, stop, type PromptInput, type StopInput } from './control.ts';
import { reviewComments, type ReviewComments } from './fix-comments.ts';
import {
  complete,
  fail,
  halt,
  hibernateAtGate,
  holdPremise,
  attachPlan,
  verifyPremise,
  type CompleteInput,
  type FailInput,
  type HaltReason,
} from './lifecycle.ts';
import { runProgress, type RunProgress } from './progress.ts';
import { postReview, reviewDiff, type PostReviewInput, type ReviewDiff } from './review.ts';
import { runScene } from './scene.ts';
import { startRun } from './start.ts';
import { takeOver, type TakenOver, type TakeOverInput } from './take-over.ts';
import type { RunScene, StartedRun, StartRunInput } from './types.ts';

type RunPorts = Pick<
  Ports,
  'clock' | 'connectors' | 'githubFacts' | 'grants' | 'ids' | 'store' | 'runs'
>;

type RunOutcome = Promise<KernelOutcome<RunRow>>;

export type RunCommands = {
  start(caller: Caller, input: StartRunInput): Promise<KernelOutcome<StartedRun>>;
  scene(caller: Caller, runId: string): Promise<KernelOutcome<RunScene>>;
  hibernateAtGate(caller: Caller, runId: string): RunOutcome;
  complete(caller: Caller, runId: string, input: CompleteInput): RunOutcome;
  fail(caller: Caller, runId: string, input: FailInput): RunOutcome;
  holdPremise(caller: Caller, runId: string, input: { readonly reason: string }): RunOutcome;
  verifyPremise(caller: Caller, runId: string, input: { readonly reason: string }): RunOutcome;
  attachPlan(caller: Caller, runId: string, input: { readonly report: PlanReport }): RunOutcome;
  halt(caller: Caller, runId: string, why: HaltReason): RunOutcome;
  stop(caller: Caller, input: StopInput): RunOutcome;
  prompt(caller: Caller, input: PromptInput): RunOutcome;
  takeOver(caller: Caller, input: TakeOverInput): Promise<KernelOutcome<TakenOver>>;
  beat(caller: Caller, input: BeatInput): Promise<KernelOutcome<Beaten>>;
  reviewDiff(caller: Caller, runId: string): Promise<KernelOutcome<ReviewDiff>>;
  postReview(caller: Caller, runId: string, input: PostReviewInput): RunOutcome;
  reviewComments(caller: Caller, runId: string): Promise<KernelOutcome<ReviewComments>>;
  progress(caller: Caller, runId: string): Promise<KernelOutcome<RunProgress>>;
};

type HostMember<A extends readonly unknown[], R> = (
  caller: Caller,
  ...args: A
) => Promise<KernelOutcome<R>>;

function hostOnly<A extends readonly unknown[], R>(member: HostMember<A, R>): HostMember<A, R> {
  return (caller, ...args) => {
    if (isSystemPrincipal(caller.actor)) return member(caller, ...args);
    return Promise.resolve(refused('not_permitted', { actor: caller.actor.identity }));
  };
}

export function createRunCommands(ports: RunPorts): RunCommands {
  return {
    start: (caller, input) => startRun(ports, caller, input),
    scene: hostOnly((caller, runId: string) => runScene(ports, caller, runId)),
    hibernateAtGate: hostOnly((caller, runId: string) => hibernateAtGate(ports, caller, runId)),
    complete: hostOnly((caller, runId: string, input: CompleteInput) =>
      complete(ports, caller, runId, input),
    ),
    fail: hostOnly((caller, runId: string, input: FailInput) => fail(ports, caller, runId, input)),
    holdPremise: hostOnly((caller, runId: string, input: { readonly reason: string }) =>
      holdPremise(ports, caller, runId, input),
    ),
    verifyPremise: hostOnly((caller, runId: string, input: { readonly reason: string }) =>
      verifyPremise(ports, caller, runId, input),
    ),
    attachPlan: hostOnly((caller, runId: string, input: { readonly report: PlanReport }) =>
      attachPlan(ports, caller, runId, input),
    ),
    halt: hostOnly((caller, runId: string, why: HaltReason) => halt(ports, caller, runId, why)),
    stop: (caller, input) => stop(ports, caller, input),
    prompt: (caller, input) => prompt(ports, caller, input),
    takeOver: (caller, input) => takeOver(ports, caller, input),
    beat: hostOnly((caller, input: BeatInput) => beat(ports, caller, input)),
    reviewDiff: hostOnly((caller, runId: string) => reviewDiff(ports, caller, runId)),
    postReview: hostOnly((caller, runId: string, input: PostReviewInput) =>
      postReview(ports, caller, runId, input),
    ),
    reviewComments: hostOnly((caller, runId: string) => reviewComments(ports, caller, runId)),
    progress: hostOnly((_caller, runId: string) => runProgress(ports, runId)),
  };
}
