import { HumanActionLink } from './human-action.tsx';

export const RECONNECT_REVIEW_PATH = '/offline/reconnect';
export const SIGN_IN_PATH = '/?uw-sign-in=1';
export const SIGN_OUT_PATH = '/cdn-cgi/access/logout';

const tones = {
  bar: {
    line: 'text-text-3',
    link: 'text-accent-text outline-accent-text',
  },
  phone: {
    line: 'px-4 pb-2 text-side-text-3',
    link: 'text-side-text outline-side-code',
  },
} as const;

const linkBase = 'font-semibold underline outline-offset-2 focus-visible:outline-2';

export function SyncStatus(props: { readonly phone?: boolean | undefined }) {
  const tone = props.phone === true ? tones.phone : tones.bar;
  return (
    <p
      data-sync-status=""
      role="status"
      aria-live="polite"
      hidden
      class={`m-0 flex flex-wrap items-center gap-2 text-xs ${tone.line}`}
    >
      <span data-sync-line=""></span>
      <span data-sync-action=""></span>
      <template data-sync-needs="">
        <HumanActionLink
          href={RECONNECT_REVIEW_PATH}
          label="Review them"
          name="Open the reconnect review"
          icon="user-check"
        />
      </template>
      <template data-sync-sign-in="">
        <a href={SIGN_IN_PATH} class={`${linkBase} ${tone.link}`}>
          Sign in again
        </a>
      </template>
      <template data-sync-sign-out="">
        <a href={SIGN_OUT_PATH} class={`${linkBase} ${tone.link}`}>
          Sign out and sign in again
        </a>
      </template>
    </p>
  );
}
