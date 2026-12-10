import { describe, expect, it } from 'vitest';
import { appCss } from '../generated/app-css.ts';

describe('the progress meter', () => {
  it('draws its fill in the done colour on a themed track, not the browser default', () => {
    expect(appCss).toMatch(/meter::-webkit-meter-optimum-value\s*\{[^}]*var\(--uw-ok\)/);
    expect(appCss).toMatch(/meter::-moz-meter-bar\s*\{[^}]*var\(--uw-ok\)/);
    expect(appCss).toMatch(/meter::-webkit-meter-bar\s*\{[^}]*var\(--uw-line\)/);
  });
});
