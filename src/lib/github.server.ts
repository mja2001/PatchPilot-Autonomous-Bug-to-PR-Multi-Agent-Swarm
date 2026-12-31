import { z } from 'zod';

export async function github(path: string, method = 'GET', body?: unknown) {
  const key = process.env['GITHUB_API_KEY'];
  const apiKey = process.env['LOVABLE_API_KEY'];
  if (!key || !apiKey) throw new Error('The GitHub connection is not configured.');
  const response = await fetch(`https://connector-gateway.lovable.dev/github${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, 'X-Connection-Api-Key': key, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const text = await response.text();
    console.error(`GitHub [${response.status}] ${text.slice(0, 1500)}`);
    throw new Error(`GitHub returned ${response.status}. Check repository access, Actions availability, and connection permissions.`);
  }
  if (response.status === 204) return null;
  return response.json() as Promise<unknown>;
}
export const repoSchema = z.object({ default_branch: z.string(), size: z.number(), owner: z.object({ login: z.string() }), permissions: z.object({ push: z.boolean() }).optional() });
export const treeSchema = z.object({ truncated: z.boolean(), tree: z.array(z.object({ path: z.string(), type: z.string(), sha: z.string(), size: z.number().optional() })) });
export const commitSchema = z.object({ sha: z.string(), tree: z.object({ sha: z.string() }).optional() });
export async function readSource(repo: string, path: string, ref: string) {
  const result = z.object({ content: z.string(), encoding: z.literal('base64'), size: z.number() }).parse(await github(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`));
  if (result.size > 50000) throw new Error('Selected source files must be smaller than 50 KB.');
  return Buffer.from(result.content.replace(/\s/g, ''), 'base64').toString('utf8');
}
