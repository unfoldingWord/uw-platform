import {
  personaSteps,
  reportedBy,
  templates,
  stepInstructions,
  type PersonaDashboard,
  type StageWork,
} from '@uw/harness';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { Section } from '@uw/ui/components/section.tsx';

const stepWords: Readonly<Record<StageWork, { readonly name: string; readonly when: string }>> = {
  scout: { name: 'Scout', when: 'at Premise verified' },
  plan: { name: 'Plan', when: 'at Plan approved' },
  task: { name: 'Timed task', when: 'when a timer adds an item' },
  work: { name: 'Work', when: 'at Commits to PR' },
  review: { name: 'Review', when: 'at Check' },
  fix: { name: 'Fix', when: 'after a review asks for changes' },
};

const framing =
  "Before these lines, a run gives the agent the item's title and context, its premise and plan when it has them, and messages from the people who own the run. A review also gets the change as a diff.";

const promptBox =
  'm-0 rounded-md bg-raised px-3 py-2 font-mono text-sm whitespace-pre-wrap break-words text-text';

function StepPrompt(props: { readonly step: StageWork; readonly text: string }) {
  const words = stepWords[props.step];
  return (
    <div data-step-prompt={props.step}>
      <Disclosure
        open={false}
        summary={
          <>
            <span class="font-semibold">{words.name}</span>
            <span class="text-sm text-text-3">{words.when}</span>
          </>
        }
      >
        <pre class={promptBox}>{props.text}</pre>
      </Disclosure>
    </div>
  );
}

export function StepPrompts(props: { readonly dashboard: PersonaDashboard }) {
  const { capability, run_shape: runShape, engine } = props.dashboard.frontmatter;
  if (capability === 'none' || capability === 'assist') return null;
  const stageKeys = templates.get(props.dashboard.harness.template)?.stages.map((s) => s.key);
  const steps = personaSteps(capability, runShape, stageKeys);
  const by = reportedBy(engine);
  return (
    <Section
      title="Step prompts"
      sub="Set by the platform. They can't be edited here."
      attrs={{ 'data-step-prompts': '' }}
    >
      {steps.length === 0 ? (
        <p class="m-0 text-sm text-text-3">
          This agent runs outside the platform, so the platform sends it no step prompts.
        </p>
      ) : (
        <>
          <p class="m-0 text-sm text-text-3">{framing}</p>
          <div class="flex min-w-0 flex-col gap-2">
            {steps.map((step) => (
              <StepPrompt step={step} text={stepInstructions(step, by).join('\n')} />
            ))}
          </div>
        </>
      )}
    </Section>
  );
}
