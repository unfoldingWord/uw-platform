import { describe, expect, it } from 'vitest';
import { parseDeclaration } from './declaration.ts';
import {
  declarationFormat,
  declarationInstructions,
  restatedFormatMessage,
  restatedFormats,
  scoutFormat,
  scoutInstructions,
  verdictFormat,
  verdictInstructions,
} from './formats.ts';
import { parseReviewVerdict, parseScoutVerdict } from './verdicts.ts';

function exampleOf(lines: readonly string[]): string {
  const start = lines.findIndex((line) => line.startsWith('```'));
  const end = lines.indexOf('```', start + 1);
  return lines.slice(start, end + 1).join('\n');
}

function filled(block: string): string {
  return block
    .replace('#<issue>', '#12')
    .replace(/<one line>|<what could break, in one line>/u, 'nothing much')
    .replace('<the areas you changed, comma-separated>', 'docs')
    .replace(/risk_tier: <[^>]+>/u, 'risk_tier: low')
    .replace(/risk_domains: <[^>]+>/u, 'risk_domains: none');
}

describe('PE-14 the formats the platform reads are defined once', () => {
  it('PE-14 the scout instructions show a block its parser reads', () => {
    expect(parseScoutVerdict(filled(exampleOf(scoutInstructions())))).toMatchObject({ ok: true });
    const text = scoutInstructions().join('\n');
    for (const word of scoutFormat.premises) expect(text).toContain(word);
  });

  it('PE-14 the review instructions show a block its parser reads and name every word', () => {
    expect(parseReviewVerdict(exampleOf(verdictInstructions()))).toMatchObject({ ok: true });
    const text = verdictInstructions().join('\n');
    for (const word of [...verdictFormat.verdicts, ...verdictFormat.weights]) {
      expect(text).toContain(word);
    }
  });

  it('PE-14 the declaration instructions show a block its parser reads and name every tier', () => {
    const parsed = parseDeclaration(filled(exampleOf(declarationInstructions())));
    expect(parsed).toMatchObject({ ok: true, declaration: { riskTier: 'low', closes: ['#12'] } });
    const text = declarationInstructions().join('\n');
    for (const word of [...declarationFormat.tiers, ...declarationFormat.domains]) {
      expect(text).toContain(word);
    }
  });
});

describe('PE-14 a page that restates a format is found', () => {
  it.each([
    ['the scout block label', 'End your answer with a fenced `harness-scout` block.'],
    ['the review block label', 'Open with a `harness-verdict` block.'],
    ['the review label in a bare instruction', 'End your answer with harness-verdict.'],
    ['the review label after open with', 'Open with harness-verdict'],
    ['the scout label in a bare instruction', 'Start your answer with harness-scout.'],
    ['the scout label after a verb', 'Write a `harness-scout` first.'],
    ['a fenced declaration after any verb', 'Its body has a fenced `harness` declaration.'],
    ['the declaration after open with', 'Open the body with the `harness` declaration.'],
    ['a declaration fence', '```harness\ncloses: #1\n```'],
    ['a risk tier line', 'Write this:\nrisk_tier: <low, medium or high>'],
    ['a fenced declaration', 'Its body opens with a fenced `harness` declaration.'],
    ['a premise pair', 'Write premise: held when it is stale.'],
    ['a verdict pair in backticks', 'Write `verdict: request_changes` when it must not ship.'],
    ['a declaration line in a list', '- `closes: #<issue>`'],
    ['a weighted finding line', 'Write each finding as\n- real: the defect'],
    ['a weighted finding in backticks', 'Start each with `- plausible: ...`.'],
  ])('%s is found', (_name, text) => {
    expect(restatedFormats(text).length).toBeGreaterThan(0);
    expect(restatedFormatMessage(restatedFormats(text))).toContain('Remove it');
  });

  it.each([
    ['the branch name', 'Work on the branch `harness/<item>` and nowhere else.'],
    ['judgement about weights', 'Give every finding a weight: real for a defect you are sure of.'],
    ['plain words', 'Approve only a change you would ship. The premise holds or it does not.'],
    ['a key named in judgement', 'Check that changes to `risk_tier` have tests.'],
    ['a verdict word named in judgement', 'Prefer request_changes over a silent approve.'],
    ['the declaration named in judgement', 'Read the `harness` declaration before you judge risk.'],
    ['a block named in judgement', 'The parser for harness-verdict lives in the github module.'],
    ['a parser named in judgement', 'Check that changes to the harness-verdict parser have tests.'],
    ['the scout parser named in judgement', 'A change to harness-scout parsing needs a test.'],
  ])('%s is not found', (_name, text) => {
    expect(restatedFormats(text)).toEqual([]);
    expect(restatedFormatMessage([])).toBeNull();
  });
});
