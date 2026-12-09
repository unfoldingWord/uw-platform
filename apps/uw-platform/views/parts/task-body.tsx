import { raw } from 'hono/html';
import { MAX_CHECKLIST_ITEMS } from '@uw/contracts';
import { formatInstant } from '@uw/core/dates';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { CommentItem, CommentList } from '@uw/ui/components/comment-list.tsx';
import { TextAreaField } from '@uw/ui/components/field.tsx';
import { ProgressMeter } from '@uw/ui/components/progress-meter.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { FormActions } from '@uw/ui/shapes/form.tsx';
import { cellLink } from './collection-cells.tsx';
import { COLLECTIONS_ENDPOINT, EditInPlace, PropertyEditor } from './collection-edit.tsx';
import { collectionRowPath } from './paths.ts';
import type { Reading } from './person.tsx';
import { Who } from './person.tsx';
import { mayChange, propertyNamed, type TaskScene } from './task-scene.ts';

const EMPTY = 'Nothing written yet.';
const EMPTY_WRITER =
  'Nothing written yet. Use the pencil to add a description, or a checklist with lines like “- [ ] Book the venue”.';

const UNTICKABLE = `This checklist cannot be ticked here: it is longer than ${String(MAX_CHECKLIST_ITEMS)} items or uses a form the page cannot match to its lines. Edit the description to change it.`;

function Written(props: { readonly scene: TaskScene; readonly tickable: boolean }) {
  const { scene } = props;
  if (scene.description.trim() === '') {
    return <p class="m-0 text-sm text-text-3">{props.tickable ? EMPTY_WRITER : EMPTY}</p>;
  }
  const body = <div data-page-body="">{raw(scene.descriptionHtml)}</div>;
  if (!props.tickable || scene.checklist.total === 0) return body;
  if (!scene.tickable) {
    return (
      <div class="flex min-w-0 flex-col gap-2">
        {body}
        <p class="m-0 text-sm text-text-3">{UNTICKABLE}</p>
      </div>
    );
  }
  return (
    <div
      data-task-checklist={scene.row.id}
      data-task-revision={scene.revision}
      class="flex min-w-0 flex-col gap-2"
    >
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
          shown={scene.description.trim() === ''}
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

function Composer(props: { readonly scene: TaskScene; readonly quiet: boolean }) {
  const { row } = props.scene;
  return (
    <PlatformCommandForm
      endpoint={COLLECTIONS_ENDPOINT}
      command="comment_task"
      scope={row.id}
      done="Comment added"
      stacked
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
      <FormActions>
        <Button type="submit" variant={props.quiet ? 'secondary' : 'primary'}>
          Comment
        </Button>
      </FormActions>
    </PlatformCommandForm>
  );
}

function Paging(props: { readonly scene: TaskScene }) {
  const { scene } = props;
  const page = collectionRowPath(scene.stored.definition.key, scene.row.id);
  const earlier =
    scene.earlierComments === null
      ? null
      : `${page}?comments_before=${encodeURIComponent(scene.earlierComments)}#comments`;
  if (earlier === null && scene.commentsBefore === null) return null;
  return (
    <p class="m-0 flex flex-wrap gap-x-4 text-sm text-text-3">
      {earlier === null ? null : (
        <a href={earlier} class={cellLink}>
          Earlier comments
        </a>
      )}
      {scene.commentsBefore === null ? null : (
        <a href={`${page}#comments`} class={cellLink}>
          Latest comments
        </a>
      )}
    </p>
  );
}

function shownCount(scene: TaskScene): string {
  const paged = scene.earlierComments !== null || scene.commentsBefore !== null;
  return paged ? `${String(scene.comments.length)} shown` : countOf(scene.comments.length);
}

export function Comments(props: {
  readonly scene: TaskScene;
  readonly reading: Reading;
  readonly quiet?: boolean | undefined;
}) {
  const { comments } = props.scene;
  return (
    <Section title="Comments" sub={shownCount(props.scene)} headingId="comments" tight>
      <Paging scene={props.scene} />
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
      <Composer scene={props.scene} quiet={props.quiet === true} />
    </Section>
  );
}
