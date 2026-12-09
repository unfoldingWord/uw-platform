import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { TextField } from '@uw/ui/components/field.tsx';
import { ListRow, RowList } from '@uw/ui/components/list-row.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { FormActions } from '@uw/ui/shapes/form.tsx';
import { DESKTOP_ENDPOINT } from './paths.ts';

export type FolderFacts = { readonly path: string | null; readonly notes: readonly string[] };

const SCOPE = 'desktop-folder';
const PATH_LIMIT = 1000;

function Notes(props: { readonly notes: readonly string[] }) {
  if (props.notes.length === 0) return null;
  return (
    <RowList label="Recent changes in the folder">
      {props.notes.map((note) => (
        <ListRow title={note} />
      ))}
    </RowList>
  );
}

function Choose() {
  return (
    <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command="choose_folder" scope={SCOPE} stacked>
      <TextField
        name="path"
        label="Folder"
        scope={SCOPE}
        maxLength={PATH_LIMIT}
        required
        hint="The full path of an empty folder, for example /home/ana/uw-pages."
      />
      <FormActions>
        <Button type="submit" variant="primary">
          Use this folder
        </Button>
      </FormActions>
    </PlatformCommandForm>
  );
}

function InUse(props: { readonly path: string }) {
  return (
    <>
      <Note>Your pages are kept as markdown files in {props.path}.</Note>
      <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command="forget_folder" scope={SCOPE}>
        <Button type="submit">Stop using this folder</Button>
      </PlatformCommandForm>
    </>
  );
}

export function FolderSection(props: { readonly facts: FolderFacts }) {
  const { path, notes } = props.facts;
  return (
    <Section title="Markdown folder">
      <Note>
        The app can keep each page as a markdown file, so other tools on this computer can read and
        edit them. Each page is a file named after its area and slug, like 10-19/trip-report.md.
        Sensitive areas are never written there. Edits to the title or the text are sent like edits
        made here, under your name. A new file becomes a draft page.
      </Note>
      <Note tone="held">
        The app deletes these files when you sign out, when this copy is erased, or when an area
        leaves this computer.
      </Note>
      {path === null ? <Choose /> : <InUse path={path} />}
      <Notes notes={notes} />
    </Section>
  );
}
