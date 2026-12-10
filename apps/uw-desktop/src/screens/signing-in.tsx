import { Note } from '@uw/ui/components/note.tsx';
import { FormActions, FormShape } from '@uw/ui/shapes/form.tsx';
import type { Shown } from '@uw/offline-ui/screens/context';
import { DesktopForm } from './desktop-form.tsx';
import { SIGNING_IN_PATH } from './paths.ts';
import type { DesktopFacts } from './settings.tsx';

const TITLE = 'Signing In';
const SCOPE = 'desktop-signing-in';

function Failed() {
  return (
    <>
      <Note tone="held">The sign-in did not finish. Try again, or go back.</Note>
      <FormActions>
        <DesktopForm command="back" label="Back" scope={SCOPE} />
        <DesktopForm command="sign_in" label="Sign in again" scope={SCOPE} variant="primary" />
      </FormActions>
    </>
  );
}

export function signingInScreen(facts: DesktopFacts): Promise<Shown> {
  const body = (
    <FormShape head={{ title: TITLE }}>
      {facts.signInFailed === true ? (
        <Failed />
      ) : (
        <Note>
          Finish signing in in your browser. This window goes on by itself when you are signed in.
        </Note>
      )}
    </FormShape>
  );
  return Promise.resolve({
    title: TITLE,
    current: SIGNING_IN_PATH,
    crumbs: [{ label: TITLE }],
    body,
  });
}
