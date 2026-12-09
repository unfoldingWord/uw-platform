import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { ListShape } from '@uw/ui/shapes/list.tsx';
import type { Shown } from './context.ts';
import { OfflineLinks } from './home.tsx';

export function needsConnectionScreen(): Promise<Shown> {
  const body = (
    <ListShape head={{ title: 'Needs A Connection' }}>
      <Note>This screen needs a connection. It opens again when you are back online.</Note>
      <Section title="Available offline">
        <OfflineLinks />
      </Section>
    </ListShape>
  );
  return Promise.resolve({
    title: 'Needs A Connection',
    current: '',
    crumbs: [{ label: 'Needs A Connection' }],
    body,
  });
}
