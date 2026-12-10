import { describe, expect, it } from 'vitest';
import { driftLines, skeletonDiff, type Skeleton } from './skeleton.ts';
import { skeletonOfHtml } from './skeleton-html.ts';

function drift(live: string, copy: string): string[] {
  return driftLines(skeletonDiff(skeletonOfHtml(live), skeletonOfHtml(copy)));
}

const page = (body: string): string =>
  `<!DOCTYPE html><html><body><main>${body}</main></body></html>`;

describe('the skeleton keeps the shape of a page and drops what may differ', () => {
  it.each([
    ['text', '<h1>Today</h1>', '<h1>Offline today</h1>'],
    [
      'href, action and value',
      '<a href="/a">x</a><form action="/b"><input value="1"></form>',
      '<a href="/c">x</a><form action="#"><input value="2"></form>',
    ],
    ['nonces', '<style nonce="a"></style>', '<style nonce="b"></style>'],
    ['scripts', '<script>live()</script><p>x</p>', '<p>x</p>'],
    ['live markers', '<div data-live-screen="flow"><p>x</p></div>', ''],
    ['the status popover', '<footer id="status-facts" popover="auto"><dl></dl></footer>', ''],
    [
      'the status line',
      '<p data-sync-status hidden>Up to date</p>',
      '<p data-sync-status>Offline · copy</p>',
    ],
    [
      'attribute order',
      '<p data-a="1" aria-label="x" class="a b"></p>',
      '<p class="b a" aria-label="y" data-a="2"></p>',
    ],
  ])('ignores %s', (_name, live, copy) => {
    expect(drift(page(live), page(copy))).toEqual([]);
  });
});

describe('the skeleton reports each kind of drift', () => {
  it('reports an element live has and the copy lacks', () => {
    expect(drift(page('<h1>x</h1><nav></nav>'), page('<h1>x</h1>'))).toEqual([
      'missing html>body>main>nav',
    ]);
  });

  it('reports an element only the copy has', () => {
    expect(drift(page('<h1>x</h1>'), page('<h1>x</h1><aside></aside>'))).toEqual([
      'extra html>body>main>aside',
    ]);
  });

  it('reports a changed class token', () => {
    expect(drift(page('<p class="a b"></p>'), page('<p class="a c"></p>'))).toEqual([
      'changed html>body>main>p class -b +c',
    ]);
  });

  it('reports a data or aria attribute present on one side only', () => {
    expect(drift(page('<p data-open aria-label="x"></p>'), page('<p></p>'))).toEqual([
      'changed html>body>main>p aria-label -present; data-open -present',
    ]);
  });

  it.each([
    ['role', '<div role="list"></div>', '<div role="group"></div>', 'role list→group'],
    [
      'type',
      '<button type="submit"></button>',
      '<button type="button"></button>',
      'type submit→button',
    ],
  ])('reports a changed %s value', (_name, live, copy, detail) => {
    const [line] = drift(page(live), page(copy));
    expect(line?.endsWith(detail)).toBe(true);
  });

  it('reports a changed part as a different element', () => {
    expect(
      drift(page('<div data-part="rail"></div>'), page('<div data-part="body"></div>')),
    ).toEqual(['missing html>body>main>div[rail]', 'extra html>body>main>div[body]']);
  });

  it('reports children in a different order', () => {
    expect(drift(page('<h1></h1><h2></h2>'), page('<h2></h2><h1></h1>')).length).toBeGreaterThan(0);
  });
});

describe('the parity markers narrow what is compared', () => {
  it('compares a slot by its wrapper only', () => {
    const live = '<section data-slot="comms"><ul><li>Zulip</li></ul></section>';
    const copy = '<section data-slot="comms"><p>Needs a connection</p></section>';
    expect(drift(page(live), page(copy))).toEqual([]);
    expect(drift(page(live), page('<section data-slot="typed"></section>'))).toEqual([
      'missing html>body>main>section[comms]',
      'extra html>body>main>section[typed]',
    ]);
  });

  it('compares a Known element by tag, part and state', () => {
    const live = '<span data-part="count" data-known="known" class="a">3</span>';
    const copy = '<span data-part="count" data-known="known" class="b"><i>3</i></span>';
    expect(drift(page(live), page(copy))).toEqual([]);
    const lacking = '<span data-part="count" data-known="needs_connection">·</span>';
    expect(drift(page(live), page(lacking))).toEqual([
      'changed html>body>main>span[count] data-known known→needs_connection',
    ]);
  });

  it('compares a reach control without disabled and its endpoint', () => {
    const live =
      '<form data-reach="live" data-command="comment_page" data-endpoint="/api"><button></button></form>';
    const copy =
      '<form data-reach="live" data-offline-command="comment_page"><button disabled aria-disabled="true"></button></form>';
    expect(drift(page(live), page(copy))).toEqual([]);
  });
});

describe('the reach relaxation is narrow', () => {
  it('reports a changed reach value', () => {
    const live = '<form data-reach="live"><button></button></form>';
    const copy = '<form data-reach="queued"><button></button></form>';
    expect(drift(page(live), page(copy))).toEqual([
      'changed html>body>main>form data-reach live→queued',
    ]);
  });

  it.each([
    ['aria-disabled', '<button aria-disabled="true"></button>'],
    ['data-command', '<button data-command="comment_page"></button>'],
    ['data-offline-command', '<button data-offline-command="comment_page"></button>'],
    ['data-endpoint', '<form data-endpoint="/api"></form>'],
  ])('reports %s outside a reach control', (name, live) => {
    const bare = live.replace(/ [a-z-]+="[^"]*"/, '');
    const [line] = drift(page(live), page(bare));
    expect(line?.endsWith(`${name} -present`)).toBe(true);
  });
});

describe('two different roots', () => {
  const root = (tag: string): Skeleton => ({ tag, classes: [], attributes: {}, children: [] });

  it('reports the live root as missing and the copy root as extra', () => {
    expect(driftLines(skeletonDiff(root('html'), root('body')))).toEqual([
      'missing html',
      'extra body',
    ]);
  });
});
