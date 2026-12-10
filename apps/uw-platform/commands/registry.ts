import type { CommandName } from '@uw/contracts';
import { isBuiltCommand, type CommandHandler } from './handler.ts';
import {
  claimCommand,
  enqueueCommand,
  kickstartCommand,
  releaseCommand,
  reorderCommand,
  submitCommand,
  tweakPackageCommand,
} from './handlers/items.ts';
import { importCommand } from './handlers/import.ts';
import { recordMeasurementCommand } from './handlers/measurements.ts';
import { promptRunCommand, stopRunCommand } from './handlers/runs.ts';
import { revokeDelegationCommand, scheduleRegularTweakCommand } from './person/delegations.ts';
import { enqueueEpicCommand } from './person/epics.ts';
import { activatePersonaCommand } from './person/personas.ts';
import {
  approveCommand,
  decideGatesCommand,
  refuteFindingCommand,
  overrideCommand,
  recoverConnectorsCommand,
  rejectCommand,
  takeOverCommand,
} from './person/gates.ts';
import {
  activateTemplateCommand,
  changeTemplateCommand,
  pauseCommand,
  resumeCommand,
  setHostedBuilderCommand,
  setDispatchAllowedCommand,
  setWorkflowBudgetCommand,
  setFixClaimCommand,
  setTitleCommand,
  setFreezeCommand,
  setShadowCommand,
  setStageRulesCommand,
  addStageInstructionsCommand,
} from './person/stages.ts';
import {
  discardDraftCommand,
  openDraftCommand,
  publishDraftCommand,
  saveDraftCommand,
  takeOverDraftCommand,
} from './person/drafts.ts';
import { clearTimerCommand, setTimerCommand } from './person/timers.ts';

export function commandRegistryOf(
  handlers: readonly CommandHandler[],
): ReadonlyMap<CommandName, CommandHandler> {
  const registry = new Map<CommandName, CommandHandler>();
  for (const handler of handlers) {
    if (!isBuiltCommand(handler)) {
      throw new TypeError(`the ${handler.name} command handler was not built by commandHandler`);
    }
    if (registry.has(handler.name)) {
      throw new TypeError(`the ${handler.name} command has two handlers`);
    }
    registry.set(handler.name, handler);
  }
  return registry;
}

export const commandRegistry = commandRegistryOf([
  kickstartCommand,
  enqueueCommand,
  importCommand,
  reorderCommand,
  claimCommand,
  releaseCommand,
  submitCommand,
  approveCommand,
  rejectCommand,
  takeOverCommand,
  overrideCommand,
  promptRunCommand,
  stopRunCommand,
  pauseCommand,
  resumeCommand,
  tweakPackageCommand,
  scheduleRegularTweakCommand,
  revokeDelegationCommand,
  recoverConnectorsCommand,
  activateTemplateCommand,
  openDraftCommand,
  saveDraftCommand,
  takeOverDraftCommand,
  discardDraftCommand,
  publishDraftCommand,
  setHostedBuilderCommand,
  setDispatchAllowedCommand,
  setWorkflowBudgetCommand,
  activatePersonaCommand,
  recordMeasurementCommand,
  setShadowCommand,
  setFreezeCommand,
  setStageRulesCommand,
  addStageInstructionsCommand,
  setFixClaimCommand,
  setTitleCommand,
  decideGatesCommand,
  refuteFindingCommand,
  enqueueEpicCommand,
  changeTemplateCommand,
  setTimerCommand,
  clearTimerCommand,
]);
