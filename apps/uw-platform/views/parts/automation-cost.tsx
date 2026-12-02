import { formatDate } from '@uw/core/dates';
import { formatCount, formatMoney } from '@uw/core/money';
import type { AutomationCost } from '@uw/harness';
import { Button } from '@uw/ui/components/button.tsx';
import { CommandForm } from '@uw/ui/components/command-form.tsx';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { FormRow, TextField } from '@uw/ui/components/field.tsx';
import { Kpi } from '@uw/ui/components/kpi.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';

const BUDGET_COMMAND = 'set_workflow_budget';
const BUDGET_FIELD = 'monthlyDollars';
const BUDGET_HINT = 'Leave it blank for no workflow budget. Zero allows no hosted run.';

type MonthSpend = AutomationCost['month'];

function money(amountMinor: number): string {
  return formatMoney({ amountMinor, currency: 'USD' });
}

function meteredOf(spend: MonthSpend): number {
  return spend.meteredMinor + spend.computeMinor;
}

function tokensOf(spend: MonthSpend): string {
  return spend.subscriptionTokens === 0
    ? 'no subscription tokens'
    : `${formatCount(spend.subscriptionTokens)} subscription tokens`;
}

function budgetDetail(cost: AutomationCost): string {
  if (cost.budgetMinor === null) return 'No workflow budget: only the platform cap applies.';
  const left = Math.max(0, cost.budgetMinor - meteredOf(cost.month));
  return `${money(left)} left this month`;
}

function BudgetForm(props: { readonly harnessId: string }) {
  return (
    <Disclosure open={false} summary="Change the monthly budget">
      <CommandForm harnessId={props.harnessId} command={BUDGET_COMMAND}>
        <FormRow hint={{ name: BUDGET_FIELD, scope: props.harnessId, text: BUDGET_HINT }}>
          <TextField
            name={BUDGET_FIELD}
            label="Monthly budget in USD"
            scope={props.harnessId}
            maxLength={12}
            placeholder="500.00"
            hintBelowRow
          />
          <Button type="submit">Set budget</Button>
        </FormRow>
      </CommandForm>
    </Disclosure>
  );
}

export function AutomationCostSection(props: {
  readonly harnessId: string;
  readonly cost: AutomationCost;
  readonly admin: boolean;
}) {
  const { cost } = props;
  const month = meteredOf(cost.month);
  const spent = cost.budgetMinor !== null && month >= cost.budgetMinor;
  const budget = cost.budgetMinor === null ? 'None' : money(cost.budgetMinor);
  return (
    <Section
      title="Automation cost"
      sub="what every run of this workflow cost, metered and subscription apart"
    >
      <div data-automation-cost class="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Kpi
          label="This month"
          value={money(month)}
          detail={`Since ${formatDate(cost.monthStart)}, and ${tokensOf(cost.month)}`}
          plain
        />
        <Kpi
          label="Last month"
          value={money(meteredOf(cost.previous))}
          detail={`From ${formatDate(cost.previousStart)}, and ${tokensOf(cost.previous)}`}
          plain
        />
        <Kpi label="Monthly budget" value={budget} detail={budgetDetail(cost)} plain />
      </div>
      {spent ? (
        <div data-budget-spent>
          <Note tone="held">
            Budget spent: no hosted run starts on this workflow until next month
          </Note>
        </div>
      ) : null}
      {props.admin ? <BudgetForm harnessId={props.harnessId} /> : null}
    </Section>
  );
}
