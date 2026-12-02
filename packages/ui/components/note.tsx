import type { Child } from 'hono/jsx';

export type NoteTone = 'info' | 'held';

const toneClasses: Readonly<Record<NoteTone, string>> = {
  info: 'bg-accent-soft font-semibold text-accent-text',
  held: 'border border-dashed border-line bg-surface text-text-2',
};

export function Note(props: { readonly children: Child; readonly tone?: NoteTone }) {
  return (
    <p
      role="note"
      class={`m-0 max-w-full min-w-0 rounded-md p-3 text-sm break-words ${toneClasses[props.tone ?? 'info']}`}
    >
      {props.children}
    </p>
  );
}
