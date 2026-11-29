import { raw } from 'hono/html';
import { formatInstant } from '@uw/core/dates';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { CommentItem, CommentList } from '@uw/ui/components/comment-list.tsx';
import { TextAreaField } from '@uw/ui/components/field.tsx';
import { ProgressMeter } from '@uw/ui/components/progress-meter.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { COLLECTIONS_ENDPOINT, EditInPlace, PropertyEditor } from './collection-edit.tsx';
import type { Reading } from './person.tsx';
import { Who } from './person.tsx';
import { mayChange, propertyNamed, type TaskScene } from './task-scene.ts';

const EMPTY = 'Nothing written yet.';
const EMPTY_WRITER =
  'Nothing written yet. Use the pencil to add a description, or a checklist with lines like “- [ ] Book the venue”.';

function Written(props: { readonly scene: TaskScene; readonly tickable: boolean }) {
  const { scene } = props;
  if (scene.description.trim() === '') {
    return <p class="m-0 text-sm text-text-3">{props.tickable ? EMPTY_WRITER : EMPTY}</p>;
  }
  const body = <div data-page-body="">{raw(scene.descriptionHtml)}</div>;
  if (!props.tickable || scene.checklist.total === 0) return body;
  return (
    <div data-task-checklist={scene.row.id} class="flex min-w-0 flex-col gap-2">
      {body}
      <p
        data-task-checklist-outcome=""
        role="status"
        aria-live="polite"
        class="m-0 text-sm text-text-3"
      ></p>
    </div>
  );
}

export function Description(props: { readonly scene: TaskScene }) {
  const { scene } = props;
  const property = propertyNamed(scene, 'description');
  const tickable = mayChange(scene, property);
  const meter = (
    <ProgressMeter done={scene.checklist.done} total={scene.checklist.total} label="Checklist" />
  );
  const written = <Written scene={scene} tickable={tickable} />;
  return (
    <Section title="Description" sub={scene.checklist.total === 0 ? undefined : meter} tight>
      {property === undefined || !tickable ? (
        written
      ) : (
        <EditInPlace
          id="description"
          open={false}
          label="Edit description"
          editor={
            <PropertyEditor
              target={{
                collection: scene.stored.definition.key,
                rowId: scene.row.id,
                rowTitle: scene.row.title,
                property,
                value: scene.description,
                compact: false,
                people: [],
                rows: [],
              }}
            />
          }
        >
          {written}
        </EditInPlace>
      )}
    </Section>
  );
}

function countOf(count: number): string {
  if (count === 0) return 'None yet';
  return count === 1 ? '1 comment' : `${String(count)} comments`;
}

function Composer(props: { readonly scene: TaskScene }) {
  const { row } = props.scene;
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="comment_task"
      scope={row.id}
      done="Comment added"
    >
      <input type="hidden" name="taskId" value={row.id} />
      <input type="hidden" name="commentId" value={crypto.randomUUID()} />
      <div class="flex w-full min-w-0 flex-col">
        <TextAreaField
          name="bodyMd"
          label="Write a comment"
          scope={row.id}
          rows={3}
          maxLength={10_000}
          hint="Markdown works here."
        />
      </div>
      <Button type="submit" variant="primary" size="sm">
        Comment
      </Button>
    </PlatformCommandForm>
  );
}

export function Comments(props: { readonly scene: TaskScene; readonly reading: Reading }) {
  const { comments } = props.scene;
  return (
    <Section title="Comments" sub={countOf(comments.length)} tight>
      {comments.length === 0 ? null : (
        <CommentList label="Comments">
          {comments.map((comment) => (
            <CommentItem
              id={comment.id}
              who={<Who reading={props.reading} who={comment.who} />}
              when={formatInstant(comment.when)}
            >
              <div data-page-body="">{raw(comment.html)}</div>
            </CommentItem>
          ))}
        </CommentList>
      )}
      <Composer scene={props.scene} />
    </Section>
  );
}
