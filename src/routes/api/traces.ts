import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
export const Route = createFileRoute('/api/traces')({ server: { handlers: { GET: async ({ request }) => {
  const { traceClient } = await import('@/lib/trace-auth.server');
  const auth = await traceClient(request);
  if (!auth) return new Response('Sign in required', { status: 401 });
  const parsed = z.string().uuid().safeParse(new URL(request.url).searchParams.get('id'));
  if (!parsed.success) return new Response('Invalid run', { status: 400 });
  const read = async () => auth.client.from('patchpilot_runs').select('traces,status,updated_at').eq('id', parsed.data).eq('user_id', auth.userId).maybeSingle();
  const initial = await read();
  if (initial.error || !initial.data) return new Response('Run unavailable', { status: 404 });
  const encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let last = '';
      try {
        for (let index=0; index<20 && !cancelled && !request.signal.aborted; index++) {
          const result = index === 0 ? initial : await read();
          if (result.error || !result.data) { controller.enqueue(encoder.encode('event: error\ndata: {"message":"Trace unavailable"}\n\n')); break; }
          const json = JSON.stringify(result.data);
          if (json !== last) { controller.enqueue(encoder.encode(`data: ${json}\n\n`)); last=json; }
          if (!['analyzing','publishing','verifying'].includes(result.data.status)) break;
          await new Promise(resolve=>setTimeout(resolve,1500));
        }
        if (!cancelled) controller.close();
      } catch { if (!cancelled) controller.error(new Error('Trace connection interrupted.')); }
    },
    cancel() { cancelled = true; },
  });
  return new Response(body, {headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
} } } });
