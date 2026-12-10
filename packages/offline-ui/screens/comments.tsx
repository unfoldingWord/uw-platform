import { formatLocalInstant } from '@uw/core/dates';
import { Button } from '@uw/ui/components/button.tsx';
import { OfflineCommandForm } from '@uw/ui/components/command-form.tsx';
import { CommentItem, CommentList } from '@uw/ui/components/comment-list.tsx';
import { TextAreaField } from '@uw/ui/components/field.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { authorName, type ScreenContext } from './context.ts';

export type ShownComment = {
  readonly id: string;
  readonly author: string;
  readonly bodyMd: string;
  readonly createdAt: string;
};

export function Comments(props: {
  readonly context: ScreenContext;
  readonly comments: readonly ShownComment[];
}) {
  const sorted = [...props.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return (
    <Section title="Comments">
      {sorted.length === 0 ? (
        <Note tone="held">No comments on this device.</Note>
      ) : (
        <CommentList label="Comments">
          {sorted.map((comment) => (
            <CommentItem
              id={comment.id}
              who={authorName(props.context, comment.author)}
              when={formatLocalInstant(new Date(comment.createdAt), props.context.clock)}
            >
              <p class="m-0 text-sm whitespace-pre-wrap text-text">{comment.bodyMd}</p>
            </CommentItem>
          ))}
        </CommentList>
      )}
    </Section>
  );
}

export function CommentForm(props: {
  readonly command: 'comment_page' | 'comment_task';
  readonly endpoint: string;
  readonly target: { readonly name: string; readonly id: string };
}) {
  return (
    <Section title="Add a comment">
      <OfflineCommandForm command={props.command} endpoint={props.endpoint} scope={props.target.id}>
        <input type="hidden" name={props.target.name} value={props.target.id} />
        <TextAreaField
          name="bodyMd"
          label="Comment"
          scope={props.target.id}
          maxLength={10_000}
          hint="Saved on this device and sent when you are back online."
        />
        <div>
          <Button type="submit" variant="primary">
            Add a comment
          </Button>
        </div>
      </OfflineCommandForm>
    </Section>
  );
}
