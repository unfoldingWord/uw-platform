import type { SecretSources } from '@uw/core/platform-secrets';
import type { RunStart } from '@uw/harness';
type HyperdriveBinding = { readonly connectionString: string };
export type QueueProducer<Body> = { send(body: Body): Promise<void> };
type HubStub = { fetch(input: string, init?: RequestInit): Promise<Response> };
export type HubNamespace = { idFromName(name: string): unknown; get(id: unknown): HubStub };
export type WorkflowInstance = {
  readonly id: string;
  status(): Promise<{ readonly status: string }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  terminate(): Promise<void>;
  sendEvent(event: { readonly type: string; readonly payload: unknown }): Promise<void>;
};
export type WorkflowBinding = {
  create(options: { readonly id: string; readonly params: RunStart }): Promise<WorkflowInstance>;
  get(id: string): Promise<WorkflowInstance>;
};

type SandboxExec = { readonly exitCode: number; readonly stdout: string; readonly stderr: string };
export type SandboxStub = {
  bindEgress(egress: (request: Request) => Promise<Response>): Promise<void>;
  egressFetch(request: Request): Promise<Response>;
  writeFile(path: string, content: string): Promise<void>;
  exec(command: string[], env: Record<string, string>, timeoutMs: number): Promise<SandboxExec>;
  destroy(): Promise<void>;
};
export type SandboxNamespace = {
  idFromName(name: string): unknown;
  idFromString(id: string): unknown;
  get(id: unknown): SandboxStub;
};

type BucketMetadata = { readonly contentType?: string };
type BucketObject = {
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly httpMetadata?: BucketMetadata;
  readonly body?: ReadableStream<Uint8Array>;
  readonly size?: number;
};
type BucketRange = { readonly offset: number; readonly length?: number };
export type FilesBucket = {
  put(
    key: string,
    value: Uint8Array | ReadableStream<Uint8Array>,
    options?: { readonly httpMetadata?: BucketMetadata },
  ): Promise<unknown>;
  get(key: string, options?: { readonly range?: BucketRange }): Promise<BucketObject | null>;
  delete(key: string): Promise<unknown>;
};

export type PdfQuickAction = {
  readonly html: string;
  readonly pdfOptions: {
    readonly format: 'letter' | 'a4';
    readonly printBackground: boolean;
    readonly preferCSSPageSize: boolean;
    readonly displayHeaderFooter: boolean;
    readonly headerTemplate: string;
    readonly footerTemplate: string;
    readonly margin: {
      readonly top: string;
      readonly bottom: string;
      readonly left: string;
      readonly right: string;
    };
    readonly outline: boolean;
    readonly tagged: boolean;
  };
  readonly emulateMediaType: 'print';
  readonly setJavaScriptEnabled: false;
  readonly allowRequestPattern: readonly string[];
  readonly cacheTTL: 0;
};
export type MarkdownQuickAction = {
  readonly url: string;
  readonly allowRequestPattern: readonly string[];
  readonly rejectResourceTypes: readonly string[];
  readonly gotoOptions: { readonly waitUntil: 'networkidle2'; readonly timeout: number };
  readonly cacheTTL: 0;
};
export type ScreenshotQuickAction = {
  readonly html: string;
  readonly screenshotOptions: { readonly type: 'png'; readonly omitBackground: boolean };
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  };
  readonly setJavaScriptEnabled: false;
  readonly allowRequestPattern: readonly string[];
  readonly cacheTTL: 0;
};
export type BrowserBinding = {
  quickAction(action: 'pdf', options: PdfQuickAction): Promise<Response>;
  quickAction(action: 'markdown', options: MarkdownQuickAction): Promise<Response>;
  quickAction(action: 'screenshot', options: ScreenshotQuickAction): Promise<Response>;
};
export type PdfExportStart = { readonly exportId: string; readonly traceId: string };
export type PdfExportBinding = {
  create(options: { readonly id: string; readonly params: PdfExportStart }): Promise<unknown>;
};
type MeasureRunStart = { readonly runId: string; readonly traceId: string };
type MeetingArtifactsStart = {
  readonly zoomMeetingUuid: string;
  readonly meetingPageId: string | null;
  readonly traceId: string;
};
type MeetingAssistStart = {
  readonly meetingPageId: string;
  readonly requesterId: string;
  readonly want: 'links' | 'tasks' | 'both';
  readonly requestId: string;
  readonly traceId: string;
};
type StartBinding<Params> = {
  create(options: { readonly id: string; readonly params: Params }): Promise<unknown>;
};
type MeasureRunBinding = {
  create(options: { readonly id: string; readonly params: MeasureRunStart }): Promise<unknown>;
};
type MeasureContainerJob = {
  readonly runId: string;
  readonly runtime: 'uvx';
  readonly packageSpec: string;
  readonly lock: string | null;
  readonly command: readonly string[];
  readonly address: string;
  readonly timeoutMs: number;
  readonly outputLimitBytes: number;
};
type MeasureContainerResult = {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderrTail: string;
  readonly refusedHosts: readonly string[];
  readonly lock: string;
  readonly toolVersion: string | null;
};
type MeasureContainerInstall = Pick<
  MeasureContainerJob,
  'runId' | 'runtime' | 'packageSpec' | 'lock'
>;
type MeasureContainerStub = {
  egressFetch(request: Request): Promise<Response>;
  install(job: MeasureContainerInstall): Promise<MeasureContainerResult>;
  measure(job: MeasureContainerJob): Promise<MeasureContainerResult>;
  release(): Promise<void>;
};
export type MeasureContainerNamespace = {
  idFromName(name: string): unknown;
  idFromString(id: string): unknown;
  get(id: unknown): MeasureContainerStub;
};

export type AssistantTurnStart = { readonly requestId: string; readonly traceId: string };
export type AssistantTurnBinding = {
  create(options: { readonly id: string; readonly params: AssistantTurnStart }): Promise<unknown>;
};

type DraftStub = { fetch(input: string, init?: RequestInit): Promise<Response> };
export type DraftNamespace = { idFromName(name: string): unknown; get(id: unknown): DraftStub };

export type Bindings = {
  AI_GATEWAY_ACCOUNT_ID?: string;
  AI_GATEWAY_ANALYTICS_TOKEN?: string;
  AI_GATEWAY_ID?: string;
  AI_GATEWAY_TOKEN?: string;
  AI_SPEND_CAP_MINOR?: string;
  BRAVE_SEARCH_API_KEY?: string;
  BROWSER?: BrowserBinding;
  BUILDER_GITHUB_APP_ID?: string;
  BUILDER_GITHUB_APP_INSTALLATION_ID?: string;
  BUILDER_GITHUB_APP_PRIVATE_KEY?: string;
  CLAUDE_CODE_SANDBOX?: SandboxNamespace;
  CODEX_SANDBOX?: SandboxNamespace;
  ALWAYS_ON_MODEL?: string;
  ALWAYS_ON_PROVIDER?: string;
  ANTHROPIC_API_KEY?: string;
  APP_ORIGIN?: string;
  ASSISTANT_EMAIL_INSTRUCTIONS?: string;
  ASSISTANT_SPEND_CAP_MINOR?: string;
  ASSISTANT_TURN?: AssistantTurnBinding;
  ASSISTANT_WEBHOOK_BASE?: string;
  COMMIT_SHA?: string;
  ENVIRONMENT?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_ACCOUNT_ID?: string;
  ACCESS_SERVICE_TOKENS_API_TOKEN?: string;
  ACCESS_AUD?: string;
  ACCESS_MCP_AUD?: string;
  CREDENTIALS_KMS_ACCESS_KEY_ID?: string;
  CREDENTIALS_KMS_KEY_ID?: string;
  CREDENTIALS_KMS_REGION?: string;
  CREDENTIALS_KMS_SECRET_ACCESS_KEY?: string;
  DEV_PRINCIPAL_EMAIL?: string;
  DUFFEL_ACCESS_TOKEN?: string;
  FILES?: FilesBucket;
  GITHUB_APP_ID?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GOOGLE_ASSISTANT_OU?: string;
  GOOGLE_CALENDAR_PUSH_URL?: string;
  GOOGLE_CALENDAR_WATCH_TOKEN?: string;
  GOOGLE_SERVICE_ACCOUNT_KEY?: string;
  GOOGLE_WORKSPACE_ADMIN_SUBJECT?: string;
  GOOGLE_WORKSPACE_DOMAIN?: string;
  GOOGLE_WORKSPACE_KEY?: string;
  HARNESS_HUB?: HubNamespace;
  HARNESS_RUN?: WorkflowBinding;
  HYPERDRIVE?: HyperdriveBinding;
  INGEST_DLQ?: QueueProducer<unknown>;
  MEASURE_RUN?: MeasureRunBinding;
  MEASURE_SANDBOX?: MeasureContainerNamespace;
  MEETING_ARTIFACTS?: StartBinding<MeetingArtifactsStart>;
  MEETING_ASSIST?: StartBinding<MeetingAssistStart>;
  OPENAI_API_KEY?: string;
  PAGE_DRAFT?: DraftNamespace;
  PDF_EXPORT?: PdfExportBinding;
  OPENROUTER_API_KEY?: string;
  OFFLINE_SYNC?: string;
  REVIEWER_CODEX_GITHUB_APP_ID?: string;
  REVIEWER_CODEX_GITHUB_APP_INSTALLATION_ID?: string;
  REVIEWER_CODEX_GITHUB_APP_PRIVATE_KEY?: string;
  REVIEWER_GITHUB_APP_ID?: string;
  REVIEWER_GITHUB_APP_INSTALLATION_ID?: string;
  REVIEWER_GITHUB_APP_PRIVATE_KEY?: string;
  SANDBOX_MINOR_PER_HOUR?: string;
  SECRET_SOURCES?: SecretSources;
  VAPID_PRIVATE_JWK?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_SUBJECT?: string;
  ZULIP_ADMIN_API_KEY?: string;
  ZULIP_ADMIN_EMAIL?: string;
  ZULIP_BOT_API_KEY?: string;
  ZULIP_BOT_EMAIL?: string;
  ZULIP_BOT_USER_ID?: string;
  ZULIP_CHANNELS?: string;
  ZULIP_SITE?: string;
  ZOOM_ACCOUNT_ID?: string;
  ZOOM_CLIENT_ID?: string;
  ZOOM_CLIENT_SECRET?: string;
};

const UNKNOWN_COMMIT = 'unknown';

export function commitOf(env: Bindings): string {
  return env.COMMIT_SHA ?? UNKNOWN_COMMIT;
}

export function environmentOf(env: Bindings): string {
  return env.ENVIRONMENT ?? 'local';
}

export function offlineSyncOn(env: Bindings): boolean {
  return env.OFFLINE_SYNC === 'on';
}
