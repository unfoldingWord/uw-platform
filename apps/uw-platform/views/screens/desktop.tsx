import type { Context } from 'hono';
import { Section } from '@uw/ui/components/section.tsx';
import { TextLink } from '@uw/ui/components/text-link.tsx';
import { DocumentShape } from '@uw/ui/shapes/document.tsx';
import type { AppEnv } from '../../deps.ts';
import { renderScreen, screenKernel, screenRefusal } from '../parts/frame.tsx';
import { pageNames } from '../parts/names.ts';
import { accessPath } from '../parts/paths.ts';

const DESKTOP_PATH = '/desktop';
const title = pageNames.desktop;

const lede =
  'The desktop app shows this platform in its own window, and keeps a copy of your pages and tasks on your computer for when the platform cannot be reached.';

function DesktopBody() {
  return (
    <DocumentShape head={{ title, lede }}>
      <Section title="When the connection drops">
        <p>
          The app shows this computer's copy instead, and sends what you change there once the
          platform answers again. It goes back to the platform on its own unless you are in the
          middle of typing.
        </p>
      </Section>
      <Section title="Getting the app">
        <p>
          The app is in testing for Windows, macOS and Linux. Its builds are not signed and do not
          update themselves, so ask an org admin for the build for your computer.
        </p>
      </Section>
      <Section title="Sensitive areas">
        <p>
          To keep a sensitive area on your desktop, ask for it in the app's Settings. An admin of
          that area grants or declines it on the{' '}
          <TextLink href={accessPath()}>{pageNames.access}</TextLink> screen.
        </p>
      </Section>
    </DocumentShape>
  );
}

export function desktopScreen(c: Context<AppEnv>): Promise<Response> {
  if (screenKernel(c) === null) return Promise.resolve(screenRefusal(c));
  return renderScreen(
    c,
    { title, current: DESKTOP_PATH, crumbs: [{ label: title }] },
    <DesktopBody />,
  );
}
