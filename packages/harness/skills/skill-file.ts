import { parse, stringify } from 'yaml';
import { skillFrontmatterSchema, type ErrorReason } from '@uw/contracts';

export type SkillFrontmatter = ReturnType<typeof skillFrontmatterSchema.parse>;
export type SplitSkillFile = { readonly frontmatter: unknown; readonly bodyMd: string };
export type SkillFileRead =
  | { readonly ok: true; readonly frontmatter: SkillFrontmatter; readonly bodyMd: string }
  | {
      readonly ok: false;
      readonly reason: Extract<ErrorReason, 'skill_file_unreadable' | 'invalid_frontmatter'>;
    }
  | {
      readonly ok: false;
      readonly reason: Extract<ErrorReason, 'skill_field_unsupported'>;
      readonly fields: readonly string[];
    };

const FENCE = '---\n';
const KEPT_FIELDS: ReadonlySet<string> = new Set(Object.keys(skillFrontmatterSchema.shape));

export function skillFileText(frontmatter: SkillFrontmatter, bodyMd: string): string {
  return `${FENCE}${stringify(frontmatter, { lineWidth: 0 })}${FENCE}\n${bodyMd}`;
}

function parsed(header: string): unknown {
  try {
    return parse(header, { uniqueKeys: true });
  } catch {
    return undefined;
  }
}

export function splitSkillFile(text: string): SplitSkillFile | null {
  const file = text.replaceAll('\r\n', '\n');
  if (!file.startsWith(FENCE)) return null;
  const end = file.indexOf(`\n${FENCE}`, FENCE.length - 1);
  if (end < 0) return null;
  const frontmatter = parsed(file.slice(FENCE.length, end + 1));
  return { frontmatter, bodyMd: file.slice(end + 1 + FENCE.length).replace(/^\n/, '') };
}

function mappingOf(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}

export function readSkillFile(text: string): SkillFileRead {
  const split = splitSkillFile(text);
  const mapping = split === null ? null : mappingOf(split.frontmatter);
  if (split === null || mapping === null) return { ok: false, reason: 'skill_file_unreadable' };
  const fields = Object.keys(mapping).filter((field) => !KEPT_FIELDS.has(field));
  if (fields.length > 0) return { ok: false, reason: 'skill_field_unsupported', fields };
  const frontmatter = skillFrontmatterSchema.safeParse(mapping);
  if (!frontmatter.success) return { ok: false, reason: 'invalid_frontmatter' };
  return { ok: true, frontmatter: frontmatter.data, bodyMd: split.bodyMd };
}
