import type { Child } from 'hono/jsx';
import { safeHref } from './href.ts';

export const textLink =
  'font-semibold text-accent-text underline outline-offset-2 outline-accent-text focus-visible:outline-2';

export function TextLink(props: { readonly href: string; readonly children: Child }) {
  const href = safeHref(props.href);
  if (href === undefined) return <span>{props.children}</span>;
  return (
    <a href={href} class={textLink}>
      {props.children}
    </a>
  );
}
