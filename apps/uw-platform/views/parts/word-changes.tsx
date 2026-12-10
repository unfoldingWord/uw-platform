import { WordPieces } from '@uw/ui/components/word-changes.tsx';
import { wordChanges } from '../../pages/word-diff.ts';

export function WordChanges(props: {
  readonly before: string;
  readonly after: string;
  readonly same: string;
}) {
  const changes = wordChanges(props.before, props.after);
  if (changes === null) {
    return (
      <p class="m-0 text-sm text-text-2">
        These texts differ in too many places to compare word by word. Compare them line by line.
      </p>
    );
  }
  if (!changes.some((change) => change.kind !== 'same')) {
    return <p class="m-0 text-sm text-text-2">{props.same}</p>;
  }
  return <WordPieces pieces={changes} />;
}
