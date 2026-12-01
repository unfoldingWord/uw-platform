import { z } from 'zod';
import { findVerb, type VerbName } from '@uw/contracts';
import type { LoopStep } from '@uw/harness';

export type ToolSchema = {
  readonly name: VerbName;
  readonly description: string;
  readonly inputSchema: Record<string, unknown> & { readonly type: 'object' };
};

export function toolSchema(verb: VerbName): ToolSchema {
  const definition = findVerb(verb);
  if (definition === undefined) throw new Error(`no verb named ${verb}`);
  const schema = z.toJSONSchema(definition.input, { io: 'input' });
  if (schema['type'] !== 'object') throw new Error(`verb ${verb} takes no object`);
  return {
    name: verb,
    description: definition.summary,
    inputSchema: { ...schema, type: 'object' },
  };
}

export function stepToolOf(definition: {
  readonly name: string;
  readonly description: string;
  readonly input: z.ZodType;
}): LoopStep {
  const schema = z.toJSONSchema(definition.input, { io: 'input' });
  if (schema['type'] !== 'object') throw new Error(`step tool ${definition.name} takes no object`);
  return {
    tool: {
      name: definition.name,
      description: definition.description,
      inputSchema: { ...schema, type: 'object' },
    },
    problems: (input) => {
      const read = definition.input.safeParse(input);
      if (read.success) return [];
      return read.error.issues.map(
        (issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`,
      );
    },
  };
}
