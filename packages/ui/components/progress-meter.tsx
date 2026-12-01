export function ProgressMeter(props: {
  readonly done: number;
  readonly total: number;
  readonly label: string;
}) {
  if (props.total === 0) return null;
  const words = `${String(props.done)} of ${String(props.total)}`;
  return (
    <span class="inline-flex min-w-0 items-center gap-2 text-sm text-text-3">
      <meter
        min={0}
        max={props.total}
        value={props.done}
        aria-label={`${props.label}: ${words} done`}
        class="h-2 w-col-min max-w-full"
      >
        {words}
      </meter>
      <span>{words}</span>
    </span>
  );
}
