import { z } from 'zod';

export const patchFileSchema = z.object({ path: z.string().min(1).max(200), content: z.string().max(50000) });
export const proposalSchema = z.object({ analysis: z.string().min(1).max(12000), files: z.array(patchFileSchema).min(2).max(8) });
export type PatchFile = z.infer<typeof patchFileSchema>;
export type Trace = { agent: string; message: string; at: string };
export const agents = [
  { name: 'Triage', role: 'Find the root cause', description: 'Reads the issue and selects relevant Python source files.', symbol: '01' },
  { name: 'Patch', role: 'Make the smallest fix', description: 'Produces a focused patch and a regression test.', symbol: '02' },
  { name: 'Verify', role: 'Prove it with tests', description: 'Requires a failing baseline and a passing patched suite.', symbol: '03' },
  { name: 'Ship', role: 'Open a reviewable PR', description: 'Publishes an approved draft. Never merges your code.', symbol: '04' },
];
export function parseIssueUrl(value: string) {
  const url = new URL(value);
  const match = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)\/?$/.exec(url.pathname);
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !match?.[1] || !match[2] || !match[3]) throw new Error('Use a GitHub issue URL, such as https://github.com/owner/repo/issues/1.');
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('The issue number is invalid.');
  return { repo: `${match[1]}/${match[2]}`, number };
}
export function validatePatchFiles(files: PatchFile[], existing: string[]) {
  const seen = new Set<string>();
  let regression = false;
  let source = false;
  for (const file of files) {
    if (!/^[A-Za-z0-9_./-]+\.py$/.test(file.path) || file.path.split('/').some(p => !p || p === '..' || p === '.' || p.startsWith('.')) || seen.has(file.path)) throw new Error('The patch contains an unsafe or duplicate Python path.');
    seen.add(file.path);
    if (file.path === 'tests/test_patchpilot_regression.py') regression = true;
    else if (!existing.includes(file.path)) throw new Error('Only existing source files and the dedicated regression test can be changed.');
    else if (/(^|\/)(test[^/]*|conftest)\.py$/.test(file.path) || file.path.startsWith('tests/')) throw new Error('Existing test files cannot be modified.');
    else source = true;
  }
  if (!regression || !source) throw new Error('A source fix and tests/test_patchpilot_regression.py are both required.');
}
export function canRetry(attempt: number, status: string) { return status === 'failed' && attempt < 3; }
export function verificationStatus(status: string, conclusion: string | null) {
  if (status !== 'completed') return 'verifying';
  return conclusion === 'success' ? 'verified' : 'failed';
}
export function labelStatus(status: string) { return ({ analyzing: 'Analyzing', awaiting_approval: 'Needs approval', publishing: 'Publishing', verifying: 'Verifying', verified: 'Verified', failed: 'Needs attention', unknown: 'Check GitHub' } as Record<string, string>)[status] ?? status; }
