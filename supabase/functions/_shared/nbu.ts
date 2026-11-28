/**
 * Офіційний курс гривні НБУ (28.11, рішення власниці: курс береться сам).
 *
 * Один запит — одна валюта на один день:
 *   GET https://bank.gov.ua/NBUStatService/v1/statdirectory/exchangenew?json&valcode=EUR&date=YYYYMMDD
 *   → [{ "r030": 978, "txt": "Євро", "rate": 48.196, "cc": "EUR", "exchangedate": "01.09.2025" }]
 * Курс — скільки гривень за одиницю валюти. На вихідний діє курс останнього робочого дня:
 * якщо на сам день НБУ рядка не віддав (порожній список), питаємо попередні дні
 * (`nbuDaysBack`) і записуємо знайдений курс на потрібний день — той, що цього дня діяв.
 * Чисті функції — щоб розбір відповіді перевірявся тестом, а не живим банком.
 */
export const NBU_ENDPOINT = "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchangenew";

/** «2026-11-28» → адреса запиту; `null`, якщо валюта чи день не схожі на справжні. */
export function nbuUrl(currency: string, day: string): string | null {
  const cur = String(currency ?? "").trim().toUpperCase();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ""));
  if (!/^[A-Z]{3}$/.test(cur) || cur === "UAH" || !m) return null;
  return `${NBU_ENDPOINT}?json&valcode=${cur}&date=${m[1]}${m[2]}${m[3]}`;
}

/** Курс потрібної валюти з відповіді НБУ; `null` — рядка немає або число не схоже на курс. */
export function parseNbuRate(body: unknown, currency: string): number | null {
  if (!Array.isArray(body)) return null;
  const cur = String(currency ?? "").trim().toUpperCase();
  for (const row of body) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (String(r.cc ?? "").toUpperCase() !== cur) continue;
    const rate = Number(r.rate);
    if (Number.isFinite(rate) && rate > 0 && rate < 100000) return rate;
  }
  return null;
}

/** Потрібний день і `back` днів перед ним (від найближчого): «2026-11-29», 2 → [29, 28, 27]. */
export function nbuDaysBack(day: string, back: number): string[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ""));
  if (!m) return [];
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const out: string[] = [];
  for (let i = 0; i <= Math.max(0, back); i++) out.push(new Date(t - i * 86400000).toISOString().slice(0, 10));
  return out;
}
