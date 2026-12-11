import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflows = '.github/workflows';
const pinned = 'ubuntu-24.04';
const allowedElsewhere: Record<string, string[]> = {
  'desktop.yml': ['ubuntu-24.04', 'macos-15', 'windows-2025'],
  'desktop-release.yml': [
    'ubuntu-24.04',
    'ubuntu-24.04',
    'macos-15',
    'windows-2025',
    'ubuntu-24.04',
  ],
};

type Images = Record<string, string[]>;

function imagesIn(text: string): string[] {
  return [...text.matchAll(/runs-on:\s*(\S+)/g)].map((match) => match[1] ?? '');
}

function runnerImages(): Images {
  return Object.fromEntries(
    readdirSync(workflows)
      .filter((file) => file.endsWith('.yml'))
      .sort()
      .map((file) => [file, imagesIn(readFileSync(join(workflows, file), 'utf8'))]),
  );
}

function strays(images: Images): string[] {
  return Object.entries(images).flatMap(([file, found]) => {
    const exact = allowedElsewhere[file];
    if (exact === undefined) {
      return found.filter((image) => image !== pinned).map((image) => `${file} ${image}`);
    }
    return found.join(' ') === exact.join(' ') ? [] : [`${file} ${found.join(' ')}`];
  });
}

describe('every job runs on a pinned runner image', () => {
  it(`pins ${pinned}, never ubuntu-latest, so a GitHub image change cannot move a run`, () => {
    const images = runnerImages();
    expect(Object.values(images).flat().length).toBeGreaterThan(0);
    expect(strays(images)).toEqual([]);
  });

  it.each(['desktop.yml', 'desktop-release.yml'])(
    'lets only the desktop workflows leave Linux: %s, on exactly the images it names, in order',
    (file) => {
      expect(runnerImages()[file]).toEqual(allowedElsewhere[file]);
    },
  );

  it('refuses a moving label, an expression, another file on macOS, and an extra desktop job', () => {
    expect(
      strays({
        'ci.yml': ['ubuntu-24.04', 'ubuntu-latest', 'macos-15', '${{'],
        'desktop.yml': ['ubuntu-24.04', 'macos-latest', 'windows-2025'],
        'other.yml': ['ubuntu-24.04'],
      }),
    ).toEqual([
      'ci.yml ubuntu-latest',
      'ci.yml macos-15',
      'ci.yml ${{',
      'desktop.yml ubuntu-24.04 macos-latest windows-2025',
    ]);
    expect(
      strays({ 'desktop.yml': ['ubuntu-24.04', 'macos-15', 'windows-2025', 'macos-15'] }),
    ).toEqual(['desktop.yml ubuntu-24.04 macos-15 windows-2025 macos-15']);
  });
});
