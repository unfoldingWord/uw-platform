import type { Child } from 'hono/jsx';

export function CommentList(props: { readonly label: string; readonly children?: Child }) {
  return (
    <ul aria-label={props.label} class="m-0 flex list-none flex-col p-0">
      {props.children}
    </ul>
  );
}

export function CommentItem(props: {
  readonly id: string;
  readonly who: Child;
  readonly when: string;
  readonly children?: Child;
}) {
  return (
    <li
      data-comment={props.id}
      class="flex flex-col gap-2 border-b border-line-soft py-4 first:pt-0 last:border-b-0"
    >
      <p class="m-0 flex flex-wrap items-center gap-2 text-sm text-text-3">
        {props.who}
        <span>{props.when}</span>
      </p>
      {props.children}
    </li>
  );
}
