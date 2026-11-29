import type { TaskFile } from '@uw/contracts';
import { formatCount, formatFigure } from '@uw/core/money';
import { Button, buttonClass } from '@uw/ui/components/button.tsx';
import { Icon } from '@uw/ui/components/icon.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { mayChange, propertyNamed, type TaskScene } from './task-scene.ts';

const KIB = 1024;
const MIB = KIB * KIB;

function sizeWords(bytes: number): string {
  if (bytes < MIB) return `${formatCount(Math.max(1, Math.ceil(bytes / KIB)))} KB`;
  return `${formatFigure(bytes / MIB)} MB`;
}

function countOf(count: number): string {
  if (count === 0) return 'None yet';
  return count === 1 ? '1 file' : `${String(count)} files`;
}

function Listed(props: { readonly files: readonly TaskFile[]; readonly writable: boolean }) {
  if (props.files.length === 0) return null;
  return (
    <RowList label="Attachments">
      {props.files.map((file) => (
        <ListRow
          title={file.name}
          href={file.url}
          meta={sizeWords(file.size)}
          actions={
            props.writable ? (
              <Button
                size="sm"
                variant="ghost"
                label={`Remove ${file.name}`}
                attrs={{ 'data-task-file-remove': file.id, 'data-needs-script': '', hidden: true }}
              >
                Remove
              </Button>
            ) : undefined
          }
        />
      ))}
    </RowList>
  );
}

function Adder(props: { readonly taskId: string; readonly place: string }) {
  const id = `${props.place}task-file-${props.taskId}`;
  return (
    <div class="flex flex-wrap items-center gap-2">
      <label
        data-needs-script=""
        hidden
        class={`${buttonClass('secondary', 'sm')} has-focus-visible:outline-2`}
      >
        <Icon name="paperclip" size={1} />
        Add a file
        <input id={id} type="file" data-task-file-input="" class="sr-only" />
      </label>
      <noscript>
        <span class="text-sm text-text-3">Adding and removing files needs JavaScript.</span>
      </noscript>
      <p
        data-task-files-status=""
        role="status"
        aria-live="polite"
        class="m-0 text-sm text-text-3"
      ></p>
    </div>
  );
}

export function TaskFiles(props: { readonly scene: TaskScene; readonly place?: string }) {
  const { scene } = props;
  const writable = mayChange(scene, propertyNamed(scene, 'files'));
  return (
    <Section title="Attachments" sub={countOf(scene.files.length)} tight>
      <div data-task-files={scene.row.id} class="flex min-w-0 flex-col gap-3">
        <Listed files={scene.files} writable={writable} />
        {writable ? <Adder taskId={scene.row.id} place={props.place ?? ''} /> : null}
      </div>
    </Section>
  );
}
