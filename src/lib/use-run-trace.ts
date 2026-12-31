import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
export function useRunTrace(id: string, active: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let cancelled = false;
    async function connect() {
      const { data } = await supabase.auth.getSession();
      if (!data.session || cancelled) return;
      try {
        const response = await fetch(`/api/traces?id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${data.session.access_token}` }, signal: controller.signal });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer='';
        while (!cancelled) {
          const chunk=await reader.read();
          if(chunk.done)break;
          buffer+=decoder.decode(chunk.value,{stream:true});
          let boundary=buffer.indexOf('\n\n');
          while(boundary!==-1) {
            const event=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
            if(event.startsWith('data: ')) await client.invalidateQueries({queryKey:['run',id]});
            boundary=buffer.indexOf('\n\n');
          }
        }
      } catch { /* The regular run fetch and manual refresh remain available. */ }
    }
    connect();
    return()=>{cancelled=true;controller.abort();};
  },[id,active,client]);
}
