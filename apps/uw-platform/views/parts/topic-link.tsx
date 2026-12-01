import { jdAreaSchema } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import { Button } from '@uw/ui/components/button.tsx';
import { PlatformCommandForm } from '@uw/ui/components/command-form.tsx';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { fieldLabel, TextField } from '@uw/ui/components/field.tsx';
import { topicOfPage, type TopicLink } from '../../comms/chat/topics.ts';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import { zulipTopicUrl } from '../../notify/zulip/links.ts';
import { commsCommandsPath } from './paths.ts';
import { pageLink } from './page-shown.ts';

type Topical = {
  readonly pageId: string;
  readonly jdArea: string;
  readonly canEdit: boolean;
};

const MAX_TOPIC = 60;

function Linked(props: {
  readonly link: TopicLink;
  readonly config: ZulipConfig | null;
  readonly canEdit: boolean;
}) {
  const { link, config } = props;
  const words = `#${link.channel} › ${link.topic}`;
  return (
    <span class="flex flex-wrap items-center gap-2 text-sm">
      {config === null ? (
        <span>{words}</span>
      ) : (
        <a href={zulipTopicUrl(config.site, link.channel, link.topic)} class={pageLink}>
          {words}
        </a>
      )}
      {props.canEdit ? (
        <PlatformCommandForm
          endpoint={commsCommandsPath()}
          command="unlink_topic"
          scope={link.pageId}
          done="Unlinked."
          inline
        >
          <input type="hidden" name="pageId" value={link.pageId} />
          <Button type="submit" variant="ghost" size="sm" name="command" value="unlink_topic">
            Unlink
          </Button>
        </PlatformCommandForm>
      ) : null}
    </span>
  );
}

function LinkForm(props: { readonly pageId: string; readonly channel: string }) {
  return (
    <Disclosure open={false} summary={<span class="text-sm font-semibold">Link a topic</span>}>
      <PlatformCommandForm
        endpoint={commsCommandsPath()}
        command="link_topic"
        scope={props.pageId}
        done="Linked. Reload to see the topic."
      >
        <input type="hidden" name="pageId" value={props.pageId} />
        <TextField
          name="topic"
          label={`Topic in #${props.channel}`}
          scope={props.pageId}
          maxLength={MAX_TOPIC}
          hint="Linking posts one fixed sentence and a link to the topic. Nothing else from the page is posted."
          required
        />
        <Button type="submit" size="sm" name="command" value="link_topic">
          Link
        </Button>
      </PlatformCommandForm>
    </Disclosure>
  );
}

function Unlinked(props: { readonly page: Topical; readonly config: ZulipConfig | null }) {
  const area = jdAreaSchema.safeParse(props.page.jdArea);
  const channel = area.success ? props.config?.channels.get(area.data) : undefined;
  if (props.config === null) {
    return <span class="text-sm text-text-3">Zulip is not set up.</span>;
  }
  if (channel === undefined) {
    return <span class="text-sm text-text-3">This area has no Zulip channel.</span>;
  }
  if (!props.page.canEdit) return <span class="text-sm text-text-3">Not linked.</span>;
  return <LinkForm pageId={props.page.pageId} channel={channel} />;
}

export async function topicLinkPart(db: Executor, page: Topical, config: ZulipConfig | null) {
  const link = await topicOfPage(db, page.pageId);
  return (
    <div data-topic-link="" class="flex min-w-0 flex-col gap-1">
      <span class={fieldLabel}>Zulip topic</span>
      {link === null ? (
        <Unlinked page={page} config={config} />
      ) : (
        <Linked link={link} config={config} canEdit={page.canEdit} />
      )}
    </div>
  );
}
