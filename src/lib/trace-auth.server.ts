import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
export async function traceClient(request: Request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
  if (!token || !url || !key) return null;
  const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data, error } = await client.auth.getUser(token);
  return error || !data.user ? null : { client, userId: data.user.id };
}
