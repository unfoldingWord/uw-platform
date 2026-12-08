import type { Child } from 'hono/jsx';
import { IconButton } from './button.tsx';
import { domId } from './text.ts';

const heading = 'm-0 text-lg leading-snug font-heavy tracking-tight text-text';

function PanelTitle(props: {
  readonly id: string;
  readonly title: string;
  readonly lead: Child | undefined;
}) {
  if (props.lead === undefined) {
    return (
      <h2 id={props.id} class={heading}>
        {props.title}
      </h2>
    );
  }
  return (
    <div class="flex min-w-0 items-start gap-3">
      {props.lead}
      <h2 id={props.id} class={`min-w-0 flex-1 ${heading}`}>
        {props.title}
      </h2>
    </div>
  );
}

export function SidePanel(props: {
  readonly id: string;
  readonly title: string;
  readonly reference?: string | undefined;
  readonly closeHref: string;
  readonly openHref?: string | undefined;
  readonly actions?: Child | undefined;
  readonly lead?: Child | undefined;
  readonly children?: Child | undefined;
}) {
  const headingId = domId('peek', props.id);
  return (
    <aside
      id={props.id}
      tabindex={-1}
      aria-labelledby={headingId}
      data-peek={props.id}
      class="flex min-w-0 flex-col gap-4 rounded-lg bg-surface p-5 shadow-3 lg:sticky lg:top-0 lg:self-start"
    >
      <div class="flex items-center gap-2">
        {props.reference === undefined ? null : (
          <span class="font-mono text-xs text-text-3">{props.reference}</span>
        )}
        <span class="flex-1"></span>
        {props.openHref === undefined ? null : (
          <IconButton
            icon="arrow-up-right-from-square"
            label="Open full page"
            href={props.openHref}
          />
        )}
        <IconButton icon="xmark" label="Close panel" href={props.closeHref} />
      </div>
      <PanelTitle id={headingId} title={props.title} lead={props.lead} />
      {props.children}
      {props.actions === undefined ? null : (
        <div class="flex flex-wrap items-center gap-2">{props.actions}</div>
      )}
    </aside>
  );
}
