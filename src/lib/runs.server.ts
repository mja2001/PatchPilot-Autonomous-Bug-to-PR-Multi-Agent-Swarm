import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
import { github, repoSchema, treeSchema, commitSchema, readSource } from './github.server';
import { askAgent } from './ai.server';
import { parseIssueUrl, proposalSchema, validatePatchFiles, canRetry, verificationStatus, type Trace } from './patchpilot';
import { buildVerificationWorkflow } from './verification';

type Run = Database['public']['Tables']['patchpilot_runs']['Row'];
type Client = SupabaseClient<Database>;
export async function requireOperator(client: Client, id: string) {
  const { data, error } = await client.rpc('has_role', { _user_id: id, _role: 'operator' });
  if (error || !data) throw new Error('Operator access is required to use the workspace GitHub account. Sign in, then ask the project owner to enable your operator access.');
}
async function admin() { return (await import('@/integrations/supabase/client.server')).supabaseAdmin; }
export async function ownedRun(client: Client, id: string, userId: string) {
  const { data, error } = await client.from('patchpilot_runs').select('*').eq('id', id).eq('user_id', userId).single();
  if (error || !data) throw new Error('This run is unavailable.');
  return data;
}
async function save(id: string, values: Database['public']['Tables']['patchpilot_runs']['Update']) {
  const db = await admin();
  const { error } = await db.from('patchpilot_runs').update({ ...values, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error('The run could not be saved.');
}
function trace(agent: string, message: string): Trace { return { agent, message, at: new Date().toISOString() }; }
function traceList(run: Run) { return z.array(z.object({ agent: z.string(), message: z.string(), at: z.string() })).parse(run.traces); }
async function propose(repo: string, baseSha: string, issue: string, previous = '', onProgress?: (agent: string, message: string) => Promise<void>) {
  const tree = treeSchema.parse(await github(`/repos/${repo}/git/trees/${baseSha}?recursive=1`));
  if (tree.truncated || tree.tree.length > 2000) throw new Error('This repository is too large for a bounded PatchPilot run. Use a smaller Python repository.');
  const paths = tree.tree.filter(f => f.type === 'blob' && f.path.endsWith('.py') && (f.size ?? 0) <= 50000).map(f => f.path);
  if (!paths.length) throw new Error('This repository has no supported Python source files. Add a pure-Python implementation before starting a bug run.');
  const selection = z.object({ summary: z.string().max(12000), paths: z.array(z.string()).min(1).max(8) }).parse(await askAgent('You are the Triage agent. Identify the probable root cause and select at most 8 relevant source/test files from the supplied paths. Return JSON {"summary":string,"paths":string[]}.', JSON.stringify({ issue, paths, previous })));
  if (selection.paths.some(p => !paths.includes(p))) throw new Error('The Triage agent selected a file outside the source list.');
  await onProgress?.('Triage', selection.summary);
  const sources = [];
  for (const path of selection.paths) sources.push({ path, content: await readSource(repo, path, baseSha) });
  await onProgress?.('Patch', `Reading ${sources.length} pinned source files and writing a regression test.`);
  const result = proposalSchema.parse(await askAgent('You are the Patch agent. Produce a minimal pure-Python fix and a new tests/test_patchpilot_regression.py. Return JSON {"analysis":string,"files":[{"path":string,"content":string}]}. Include COMPLETE replacement files, not diffs. Modify only supplied source files; the only new file allowed is tests/test_patchpilot_regression.py. Do not weaken existing tests. The regression must assert the bug behavior, FAIL with an assertion on baseline (not import errors), and pass after the fix. No new dependencies: Python 3.12 standard library and pytest 8.3.5 only. The project root is the Python import path. Explain limitations if the bug cannot be fixed within this scope.', JSON.stringify({ issue, triage: selection.summary, sources, previous })));
  validatePatchFiles(result.files, selection.paths);
  return { ...result, analysis: `${selection.summary}\n\n${result.analysis}` };
}
export async function startRun(url: string, userId: string) {
  const { repo, number } = parseIssueUrl(url);
  const meta = repoSchema.parse(await github(`/repos/${repo}`));
  if (!meta.permissions?.push) throw new Error('The connected GitHub account must have write access to this repository.');
  if (meta.size > 4096) throw new Error('PatchPilot supports small pure-Python repositories up to 4 MB.');
  const issue = z.object({ title: z.string(), body: z.string().nullable(), pull_request: z.unknown().optional(), state: z.string() }).parse(await github(`/repos/${repo}/issues/${number}`));
  if (issue.pull_request || issue.state !== 'open') throw new Error('Choose an open bug issue, not a pull request or closed issue.');
  const ref = z.object({ object: z.object({ sha: z.string() }) }).parse(await github(`/repos/${repo}/git/ref/heads/${encodeURIComponent(meta.default_branch)}`));
  const db = await admin();
  const traces = [trace('Triage', `Loaded issue #${number} and pinned the default branch commit.`)];
  const { data: run, error } = await db.from('patchpilot_runs').insert({ user_id: userId, repo, issue_number: number, issue_title: issue.title, issue_body: (issue.body ?? '').slice(0, 16000), base_sha: ref.object.sha, base_branch: meta.default_branch, traces }).select('*').single();
  if (error || !run) throw new Error('The run could not be created.');
  try {
    const proposal = await propose(repo, ref.object.sha, `${issue.title}\n${(issue.body ?? '').slice(0, 16000)}`, '', async (agent, message) => { traces.push(trace(agent, message)); await save(run.id, { traces }); });
    traces.push(trace('Triage', 'Root cause analysis completed.'), trace('Patch', `Proposed ${proposal.files.length} files including a regression test.`), trace('Ship', 'Awaiting your approval. Nothing has been written to GitHub.'));
    await save(run.id, { analysis: proposal.analysis, files: proposal.files, traces, status: 'awaiting_approval' });
  } catch (error) {
    await save(run.id, { status: 'failed', error: error instanceof Error ? error.message : 'Analysis failed.', traces: [...traces, trace('Triage', 'Stopped without publishing a patch.')] });
  }
  return run.id;
}
export async function publishRun(run: Run) {
  if (run.status !== 'awaiting_approval') throw new Error('Only a reviewed proposal can be published.');
  const files = proposalSchema.shape.files.parse(run.files);
  const tree = treeSchema.parse(await github(`/repos/${run.repo}/git/trees/${run.base_sha}?recursive=1`));
  validatePatchFiles(files, tree.tree.filter(f => f.type === 'blob').map(f => f.path));
  const ref = z.object({ object: z.object({ sha: z.string() }) }).parse(await github(`/repos/${run.repo}/git/ref/heads/${encodeURIComponent(run.base_branch)}`));
  if (ref.object.sha !== run.base_sha) throw new Error('The default branch has changed. Start a fresh run to avoid an outdated patch.');
  const db = await admin();
  const { data: claimed, error: claimError } = await db.from('patchpilot_runs').update({ status: 'publishing' }).eq('id', run.id).eq('status', 'awaiting_approval').select('id').maybeSingle();
  if (claimError || !claimed) throw new Error('Another request already claimed this run. Refresh to see its state.');
  const traces = traceList(run);
  const branch = `patchpilot/${run.id}-${run.attempt}`;
  await save(run.id, { branch, traces: [...traces, trace('Ship', 'Approval recorded. Creating an isolated verification branch.')] });
  try {
    const base = commitSchema.parse(await github(`/repos/${run.repo}/git/commits/${run.base_sha}`));
    if (!base.tree) throw new Error('The base commit tree is unavailable.');
    const entries = [...files, { path: '.github/workflows/patchpilot-verify.yml', content: buildVerificationWorkflow(run.base_sha, branch) }];
    const createdTree = z.object({ sha: z.string() }).parse(await github(`/repos/${run.repo}/git/trees`, 'POST', { base_tree: base.tree.sha, tree: entries.map(f => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })) }));
    const commit = commitSchema.parse(await github(`/repos/${run.repo}/git/commits`, 'POST', { message: `PatchPilot: fix #${run.issue_number} (attempt ${run.attempt})`, tree: createdTree.sha, parents: [run.base_sha] }));
    await save(run.id, { commit_sha: commit.sha });
    await github(`/repos/${run.repo}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: commit.sha });
    const pr = z.object({ html_url: z.string(), number: z.number() }).parse(await github(`/repos/${run.repo}/pulls`, 'POST', { title: `PatchPilot: ${run.issue_title}`.slice(0, 240), head: branch, base: run.base_branch, draft: true, body: `## Proposed fix\n${run.analysis}\n\nRelated to #${run.issue_number}.\n\n## Verification\nPending PatchPilot verification: baseline assertion failure and patched pytest success required. This draft is AI-generated and requires human review. No automatic merge.\n\nAttempt ${run.attempt}/3.` }));
    await save(run.id, { pr_url: pr.html_url, pr_number: pr.number, status: 'verifying', traces: [...traces, trace('Ship', 'Created a draft PR; the default branch is untouched.'), trace('Verify', 'GitHub Actions is queued. Tests run in a network-disabled Python container.')] });
  } catch (error) {
    await save(run.id, { status: 'unknown', error: error instanceof Error ? error.message : 'Publishing outcome unknown.', traces: [...traces, trace('Ship', `Publishing stopped. Inspect branch ${branch} on GitHub before taking further action; do not replay this write.`)] });
    throw error;
  }
  return run.id;
}
export async function refreshRun(run: Run) {
  if (!run.commit_sha || !['verifying', 'verified', 'failed'].includes(run.status)) return run.id;
  const results = z.object({ workflow_runs: z.array(z.object({ id: z.number(), head_sha: z.string(), path: z.string(), status: z.string(), conclusion: z.string().nullable(), html_url: z.string() })) }).parse(await github(`/repos/${run.repo}/actions/runs?head_sha=${run.commit_sha}&per_page=100`));
  const workflow = results.workflow_runs.find(r => r.head_sha === run.commit_sha && r.path === '.github/workflows/patchpilot-verify.yml');
  if (!workflow) return run.id;
  const status = verificationStatus(workflow.status, workflow.conclusion);
  const changed = status !== run.status;
  const traces = traceList(run);
  if (changed) traces.push(trace('Verify', status === 'verified' ? 'Baseline reproduced an assertion failure and the full patched suite passed. Draft PR is ready for human review.' : status === 'failed' ? `Verification failed (${workflow.conclusion}). Inspect Actions logs before approving a revision.` : 'Verification in progress.'));
  await save(run.id, { workflow_run_id: workflow.id, status, traces, error: status === 'failed' ? `GitHub verification: ${workflow.conclusion}. Open Actions for test logs.` : null });
  return run.id;
}
export async function retryRun(run: Run) {
  if (!canRetry(run.attempt, run.status) || !run.workflow_run_id) throw new Error('Only failed verification runs can be revised, with a maximum of three attempts.');
  const jobs = z.object({ jobs: z.array(z.object({ name: z.string(), conclusion: z.string().nullable(), steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })) })) }).parse(await github(`/repos/${run.repo}/actions/runs/${run.workflow_run_id}/jobs?per_page=100`));
  const previous = JSON.stringify({ analysis: run.analysis, files: run.files, verification: jobs.jobs });
  const db = await admin();
  const { data, error } = await db.from('patchpilot_runs').update({ status: 'analyzing', attempt: run.attempt + 1 }).eq('id', run.id).eq('status', 'failed').eq('attempt', run.attempt).select('id').maybeSingle();
  if (error || !data) throw new Error('This run was already claimed for revision.');
  const traces = [...traceList(run), trace('Patch', `Revising after failed verification. Attempt ${run.attempt + 1}/3.`)];
  await save(run.id, { traces });
  try {
    const proposal = await propose(run.repo, run.base_sha, `${run.issue_title}\n${run.issue_body}`, previous);
    await save(run.id, { files: proposal.files, analysis: proposal.analysis, status: 'awaiting_approval', error: null, commit_sha: null, workflow_run_id: null, pr_url: null, pr_number: null, branch: null, traces: [...traces, trace('Ship', 'Revision ready for approval. The previous draft remains on GitHub for your review.')] });
  } catch (error) { await save(run.id, { status: 'failed', error: error instanceof Error ? error.message : 'Revision failed.' }); }
  return run.id;
}
