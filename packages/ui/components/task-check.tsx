import { Icon } from './icon.tsx';

const ring =
  'grid shrink-0 cursor-pointer place-items-center rounded-full border outline-offset-2 outline-accent-text transition-colors motion-reveal focus-visible:outline-2 aria-disabled:cursor-not-allowed';

const looks = {
  open: 'border-line-strong bg-surface text-transparent hover:border-accent hover:text-accent-text',
  done: 'border-ok bg-ok text-on-accent hover:brightness-95',
} as const;

export function TaskCheck(props: {
  readonly done: boolean;
  readonly label: string;
  readonly large?: boolean | undefined;
  readonly disabledReason?: string | null | undefined;
}) {
  const box = props.large === true ? 'size-size-5' : 'size-size-3';
  const refused = props.disabledReason !== undefined && props.disabledReason !== null;
  return (
    <button
      type={refused ? 'button' : 'submit'}
      aria-label={props.label}
      aria-disabled={refused ? 'true' : undefined}
      title={refused ? (props.disabledReason ?? undefined) : props.label}
      class={`${ring} ${box} ${props.done ? looks.done : looks.open}`}
    >
      <Icon name="check" size={1} />
    </button>
  );
}

export function TaskMark(props: {
  readonly done: boolean;
  readonly suggested?: boolean;
  readonly large?: boolean | undefined;
}) {
  const box = props.large === true ? 'size-size-5' : 'size-size-3';
  const edge = props.suggested === true ? 'border-dashed' : '';
  const fill = props.done
    ? 'border-ok bg-ok text-on-accent'
    : 'border-line-strong text-transparent';
  return (
    <span
      aria-hidden="true"
      class={`grid ${box} shrink-0 place-items-center rounded-full border ${edge} ${fill}`}
    >
      <Icon name="check" size={1} />
    </span>
  );
}
