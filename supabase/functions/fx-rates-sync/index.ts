/**
 * fx-rates-sync — щоденне дочитування офіційних курсів НБУ (28.11).
 *
 * Школа отримує оплату в євро, а репетиторові платить у гривні: дохід школи рахується в
 * гривні за курсом на день оплати. Курс дня береться звідси. База сама каже, чого бракує
 * (`fx_rates_needed`: сьогодні для кожної валюти, якою платять, і кожен день, коли була
 * оплата в цій валюті); функція питає НБУ і записує (`fx_rates_upsert`).
 *
 * Кличе pg_cron раз на добу (міграція 20261128120000) — секрет із vault бази.
 * НБУ не відповів — курс лишається «невідомим», екран показує валюту окремо; вигаданого
 * числа немає. Наступний запуск дочитає.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { withJob } from "../_shared/jobRun.ts";
import { versionProbe } from "../_shared/build.ts";
import { nbuDaysBack, nbuUrl, parseNbuRate } from "../_shared/nbu.ts";

const MAX_PER_RUN = 60;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(withJob("fx-rates-sync", async (req) => {
  const probe = versionProbe(req, "fx-rates-sync");
  if (probe) return probe;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "Missing env" }, 500);

  // Той самий гейт, що в db-backup: лише крон бази.
  const auth = req.headers.get("authorization") || req.headers.get("Authorization");
  const provided = auth?.replace(/^Bearer\s+/i, "") || req.headers.get("x-cron-secret");
  const supabase = createClient(supabaseUrl, serviceKey);
  const { data: expected } = await supabase.rpc("get_cron_shared_secret");
  if (!provided || !expected || provided !== expected) return json({ error: "Forbidden" }, 403);

  // deno-lint-ignore no-explicit-any
  const { data: needed, error: needErr } = await (supabase.rpc as any)("fx_rates_needed");
  if (needErr) return json({ ok: false, error: `fx_rates_needed: ${needErr.message}` }, 500);
  const todo = ((needed ?? []) as Array<{ currency: string; day: string }>).slice(0, MAX_PER_RUN);
  if (todo.length === 0) return json({ ok: true, needed: 0, fetched: 0, saved: 0, failed: 0 });

  const rows: Array<{ currency: string; rate_date: string; rate: number }> = [];
  let failed = 0;
  // Валюта, на яку НБУ не має курсу взагалі (рядка немає ні на день, ні на тиждень перед ним):
  // решту її днів у цьому запуску не питаємо.
  const unknown = new Set<string>();

  /** Курс на день: `number` — є; `null` — НБУ відповів, але рядка немає; `undefined` — збій звʼязку. */
  const ask = async (currency: string, day: string): Promise<number | null | undefined> => {
    const url = nbuUrl(currency, day);
    if (!url) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } });
      if (!res.ok) return undefined;
      return parseNbuRate(await res.json(), currency);
    } catch (e) {
      console.error("fx-rates-sync: НБУ не відповів", currency, day, (e as Error).message);
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };

  for (const item of todo) {
    if (unknown.has(item.currency)) { failed++; continue; }
    let rate: number | null | undefined = null;
    // На вихідний і свято діє курс останнього робочого дня — шукаємо його не далі тижня назад.
    for (const day of nbuDaysBack(item.day, 7)) {
      rate = await ask(item.currency, day);
      if (rate !== null) break; // знайшли курс або збій звʼязку — далі не питаємо
    }
    if (typeof rate === "number") rows.push({ currency: item.currency, rate_date: item.day, rate });
    else {
      failed++;
      if (rate === null) unknown.add(item.currency);
    }
  }

  let saved = 0;
  if (rows.length) {
    // deno-lint-ignore no-explicit-any
    const { data, error } = await (supabase.rpc as any)("fx_rates_upsert", { _rows: rows });
    if (error) return json({ ok: false, error: `fx_rates_upsert: ${error.message}`, fetched: rows.length }, 500);
    saved = Number(data ?? 0);
  }
  // Жодного курсу не отримали, хоч були потрібні, — це збій (нічний нагляд покаже його поіменно).
  const status = rows.length === 0 && failed > 0 ? 502 : 200;
  return json({ ok: status === 200, needed: todo.length, fetched: rows.length, saved, failed }, status);
}));
