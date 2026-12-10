export type WordPiece = {
  readonly kind: 'same' | 'added' | 'removed';
  readonly text: string;
};

const piece = 'rounded-sm whitespace-pre-wrap';
const looks = {
  same: 'whitespace-pre-wrap text-text-2',
  added: `${piece} bg-ok-soft text-ok-text underline underline-offset-2`,
  removed: `${piece} bg-raised text-text-3 line-through`,
} as const;

function Piece(props: { readonly piece: WordPiece }) {
  const { piece: one } = props;
  if (one.kind === 'added') return <ins class={looks.added}>{one.text}</ins>;
  if (one.kind === 'removed') return <del class={looks.removed}>{one.text}</del>;
  return <span class={looks.same}>{one.text}</span>;
}

const text = 'm-0 rounded-md bg-raised p-3 text-sm whitespace-pre-wrap text-text';

export function WordPieces(props: { readonly pieces: readonly WordPiece[] }) {
  return (
    <p data-word-changes="" class={text}>
      {props.pieces.map((one) => (
        <Piece piece={one} />
      ))}
    </p>
  );
}
