import { Button, type ButtonVariant } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { DESKTOP_ENDPOINT } from './paths.ts';

export function DesktopForm(props: {
  readonly command: string;
  readonly label: string;
  readonly scope: string;
  readonly variant?: ButtonVariant;
}) {
  return (
    <PlatformCommandForm endpoint={DESKTOP_ENDPOINT} command={props.command} scope={props.scope}>
      <Button type="submit" variant={props.variant}>
        {props.label}
      </Button>
    </PlatformCommandForm>
  );
}
