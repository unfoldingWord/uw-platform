import type { StatusView } from '@uw/offline-ui/status-words';
import type { Bridge, PlatformRequest, SurfaceBridge, SurfaceMessage } from '../bridge.ts';
import { fakeFolder, type FakeFolder } from './fake-folder.ts';

export type FakeAnswer = { readonly status: number; readonly json: unknown } | 'network';

type SurfaceCall = readonly unknown[];

type Heard = {
  readonly calls: SurfaceCall[];
  readonly views: StatusView[];
  readonly reports: string[];
  handle: ((message: SurfaceMessage) => void) | null;
};

export type FakeBridge = Omit<Bridge, 'folder'> & {
  readonly folder: FakeFolder;
  readonly requests: PlatformRequest[];
  readonly calls: SurfaceCall[];
  readonly views: StatusView[];
  readonly reports: string[];
  answer: (request: PlatformRequest) => FakeAnswer;
  readonly emit: (message: SurfaceMessage) => void;
};

function fakeSurface(heard: Heard): SurfaceBridge {
  const call =
    (command: string) =>
    async (...given: readonly unknown[]): Promise<void> => {
      heard.calls.push([command, ...given]);
    };
  return {
    listen: async (handle) => {
      heard.handle = handle;
      heard.calls.push(['surface_listening']);
    },
    drawn: call('surface_drawn'),
    showLive: call('surface_show_live'),
    back: call('surface_back'),
    dirty: call('surface_dirty'),
    probeNow: call('surface_probe_now'),
    signOutFinish: call('sign_out_finish'),
    report: async (outcome) => {
      heard.reports.push(outcome);
    },
    publish: async (view) => {
      heard.views.push(view);
    },
  };
}

export function fakeBridge(
  answer: (request: PlatformRequest) => FakeAnswer,
  folder: FakeFolder = fakeFolder(),
): FakeBridge {
  const heard: Heard = { calls: [], views: [], reports: [], handle: null };
  const bridge: FakeBridge = {
    requests: [],
    calls: heard.calls,
    views: heard.views,
    reports: heard.reports,
    answer,
    platformFetch: async (request) => {
      bridge.requests.push(request);
      const given = bridge.answer(request);
      if (given === 'network') throw 'network';
      return { status: given.status, body: given.json === null ? '' : JSON.stringify(given.json) };
    },
    deviceName: async () => 'studio-laptop',
    platformOrigin: async () => 'https://uw.example',
    folder,
    surface: fakeSurface(heard),
    emit: (message) => heard.handle?.(message),
  };
  return bridge;
}
