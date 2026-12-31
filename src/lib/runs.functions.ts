import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
const idSchema = z.object({ id: z.string().uuid() });
export const getRuns = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).inputValidator((d) => z.object({ page: z.number().int().min(0).max(10000) }).parse(d)).handler(async ({ data, context }) => {
  const { data: runs, error, count } = await context.supabase.from('patchpilot_runs').select('id,repo,issue_number,issue_title,status,attempt,created_at', { count: 'exact' }).eq('user_id', context.userId).order('created_at', { ascending: false }).order('id').range(data.page * 10, data.page * 10 + 9);
  if (error) throw new Error('Run history could not be loaded.');
  return { runs: runs ?? [], count: count ?? 0 };
});
export const getAccess = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { data } = await context.supabase.rpc('has_role', { _user_id: context.userId, _role: 'operator' });
  return { operator: data === true };
});
export const getRun = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).inputValidator((d) => idSchema.parse(d)).handler(async ({ data, context }) => {
  const { ownedRun } = await import('./runs.server');
  return ownedRun(context.supabase, data.id, context.userId);
});
export const createRun = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator((d) => z.object({ url: z.string().max(500), shareWithAI: z.literal(true) }).parse(d)).handler(async ({ data, context }) => {
  const { requireOperator, startRun } = await import('./runs.server');
  await requireOperator(context.supabase, context.userId);
  return startRun(data.url, context.userId);
});
export const approveRun = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator((d) => z.object({ id: z.string().uuid(), approveGitHubWrite: z.literal(true) }).parse(d)).handler(async ({ data, context }) => {
  const { requireOperator, ownedRun, publishRun } = await import('./runs.server');
  await requireOperator(context.supabase, context.userId);
  return publishRun(await ownedRun(context.supabase, data.id, context.userId));
});
export const syncRun = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator((d) => idSchema.parse(d)).handler(async ({ data, context }) => {
  const { requireOperator, ownedRun, refreshRun } = await import('./runs.server');
  await requireOperator(context.supabase, context.userId);
  return refreshRun(await ownedRun(context.supabase, data.id, context.userId));
});
export const reviseRun = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator((d) => idSchema.parse(d)).handler(async ({ data, context }) => {
  const { requireOperator, ownedRun, retryRun } = await import('./runs.server');
  await requireOperator(context.supabase, context.userId);
  return retryRun(await ownedRun(context.supabase, data.id, context.userId));
});
