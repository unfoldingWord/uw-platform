import { ORIGIN } from './stack.ts';

export type Seed = { readonly id: string; readonly slug: string; readonly title: string };
export type ServerPage = { readonly version: number; readonly bodyMd: string };
export type Before = { readonly path: string; readonly body: unknown };

const UPDATE = '/api/pages/commands/update_page';
const AREA = '80-89';
const frontmatter = { jd_category: '80' };

export function seedOf(slug: string, title: string): Seed {
  return { id: crypto.randomUUID(), slug, title };
}

export async function createPage(seed: Seed, bodyMd: string): Promise<void> {
  const response = await fetch(`${ORIGIN}/api/pages/commands/create_page`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      command: 'create_page',
      requestId: crypto.randomUUID(),
      pageId: seed.id,
      type: 'knowledge',
      jdArea: AREA,
      slug: seed.slug,
      title: seed.title,
      parentId: null,
      frontmatter,
      bodyMd,
      status: 'active',
    }),
  });
  if (response.status !== 200) throw new Error(`create_page answered ${response.status}`);
}

export async function browsePage(seed: Seed): Promise<void> {
  const response = await fetch(`${ORIGIN}/pages/${seed.id}`);
  if (response.status !== 200) throw new Error(`the page answered ${response.status}`);
}

export function updateBefore(seed: Seed, expectedVersion: number, bodyMd: string): Before {
  return {
    path: UPDATE,
    body: {
      command: 'update_page',
      requestId: crypto.randomUUID(),
      pageId: seed.id,
      expectedVersion,
      slug: seed.slug,
      title: seed.title,
      parentId: null,
      frontmatter,
      bodyMd,
      status: 'active',
    },
  };
}

export async function serverPage(seed: Seed): Promise<ServerPage> {
  const response = await fetch(`${ORIGIN}/api/pages/${seed.id}`);
  const read = (await response.json()) as { readonly page: ServerPage };
  return read.page;
}

export type Replica = { readonly platform: string; readonly label: string };

export async function serverReplicas(): Promise<readonly Replica[]> {
  const response = await fetch(`${ORIGIN}/api/sync/replicas`);
  const read = (await response.json()) as { readonly replicas: readonly Replica[] };
  return read.replicas;
}

export function filePath(folder: string, seed: Seed): string {
  return `${folder}/${AREA}/${seed.slug}.md`;
}
