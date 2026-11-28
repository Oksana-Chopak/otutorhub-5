import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { FxTable, type HubFxPayload } from "@/lib/fx";

/**
 * Курси валют школи для менеджера (28.11): свої курси й офіційні НБУ однією відповіддю
 * `my_hub_fx()`. Функції ще немає в базі (SQL не вставлено) або людина не менеджер — `fx = null`,
 * і екрани показують валюти окремо, як до 28.11.
 */
export function useHubFx(enabled: boolean) {
  const [payload, setPayload] = useState<HubFxPayload | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) { setPayload(null); return; }
    let alive = true;
    (async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.rpc as any)("my_hub_fx");
      if (!alive) return;
      setPayload(error || !data ? null : (data as HubFxPayload));
    })();
    return () => { alive = false; };
  }, [enabled, tick]);
  const fx = useMemo(() => (payload ? new FxTable(payload) : null), [payload]);
  return { fx, payload, setPayload, reload: () => setTick((n) => n + 1) };
}
