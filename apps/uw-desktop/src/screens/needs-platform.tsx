import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import type { Shown } from '@uw/offline-ui/screens/context';
import { OfflineLinks } from '@uw/offline-ui/screens/home';
import { DESKTOP_ENDPOINT } from './paths.ts';

const TITLE = 'Needs The Full Platform';

export function needsPlatformScreen(url: URL): Shown {
  const path = `${url.pathname}${url.search}`;
  const body = (
    <ListShape head={{ title: TITLE }}>
      <Note>
        This screen needs the full platform. Open it in your browser, or use what this computer
        keeps.
      </Note>
      <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command="open_in_browser" scope="platform">
        <input type="hidden" name="path" value={path} />
        <Button type="submit" variant="primary" icon="arrow-up-right-from-square">
          Open in your browser
        </Button>
      </PlatformCommandForm>
      <Section title="Available offline">
        <OfflineLinks />
      </Section>
    </ListShape>
  );
  return { title: TITLE, current: '', crumbs: [{ label: TITLE }], body };
}
