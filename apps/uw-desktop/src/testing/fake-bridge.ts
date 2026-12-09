import type { Bridge, PlatformRequest, SignInState } from '../bridge.ts';
import { fakeFolder, type FakeFolder } from './fake-folder.ts';

export type FakeAnswer = { readonly status: number; readonly json: unknown } | 'network';

export type FakeBridge = Omit<Bridge, 'signIn' | 'signOut' | 'folder'> & {
  readonly folder: FakeFolder;
  signIn: Bridge['signIn'];
  signOut: Bridge['signOut'];
  readonly requests: PlatformRequest[];
  readonly calls: string[];
  readonly opened: string[];
  state: SignInState;
  answer: (request: PlatformRequest) => FakeAnswer;
};

export function fakeBridge(
  answer: (request: PlatformRequest) => FakeAnswer,
  state: SignInState = 'signed_in',
  folder: FakeFolder = fakeFolder(),
): FakeBridge {
  const bridge: FakeBridge = {
    requests: [],
    calls: [],
    opened: [],
    state,
    answer,
    platformFetch: async (request) => {
      bridge.requests.push(request);
      const given = bridge.answer(request);
      if (given === 'network') throw 'network';
      return { status: given.status, body: given.json === null ? '' : JSON.stringify(given.json) };
    },
    signIn: async () => {
      bridge.calls.push('sign_in');
      bridge.state = bridge.state === 'dev' ? 'dev' : 'signed_in';
      return bridge.state === 'dev' ? 'dev' : 'signed_in';
    },
    signOut: async () => {
      bridge.calls.push('sign_out');
      if (bridge.state !== 'dev') bridge.state = 'signed_out';
    },
    signInState: async () => bridge.state,
    openInBrowser: async (path) => {
      bridge.opened.push(path);
    },
    deviceName: async () => 'studio-laptop',
    platformOrigin: async () => 'https://uw.example',
    folder,
  };
  return bridge;
}
