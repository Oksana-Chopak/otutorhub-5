/**
 * КУРС ВАЛЮТ ШКОЛИ (28.11, рішення власниці «А»: офіційний курс НБУ сам, з правом поставити свій).
 *
 * Скарга: «коли школа отримує оплату за уроки в євро, а виплати йдуть у гривні репетитору,
 * логіка зламана або не продумана». Правило:
 *   · учень бачить і платить лише у своїй валюті — його суми НІКОЛИ не перераховуються;
 *   · школа веде облік у валюті виплат (`PAYOUT_CURRENCY`): оплата в іншій валюті
 *     перераховується за курсом НА ДЕНЬ ОПЛАТИ. Курс дня не змінюється, тож минулі місяці
 *     не «пливуть»;
 *   · курс — офіційний НБУ; свій курс школи діє з дня, коли поставлений, а запис без числа
 *     повертає школу до НБУ з того дня.
 *
 * Цей файл — дзеркало SQL-функції `fx_rate_at(школа, валюта, день)` (міграція 20261128120000);
 * `fx.test.ts` звіряє їх за текстом і на прикладах зі сценарію 84. Курсу немає — `null`:
 * число не вигадується, екран показує валюту окремо.
 */
import { PAYOUT_CURRENCY } from "@/lib/currency";

export type FxNbuRow = { currency: string; rate_date: string; rate: number };
export type FxOverrideRow = { currency: string; valid_from: string; rate: number | null };
export type HubFxPayload = {
  base?: string;
  currencies?: string[];
  overrides?: FxOverrideRow[];
  nbu?: FxNbuRow[];
};

const up = (c: string | null | undefined) => String(c ?? "").trim().toUpperCase() || PAYOUT_CURRENCY;

/** День у UTC («2026-11-28») — так само, як база: `(час AT TIME ZONE 'UTC')::date`. */
export function utcDay(iso: string | number | Date | null | undefined): string | null {
  if (iso === null || iso === undefined || iso === "") return null;
  const d = iso instanceof Date ? iso : new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export class FxTable {
  readonly base: string;
  readonly currencies: string[];
  private nbu = new Map<string, FxNbuRow[]>(); // за зростанням дня
  private own = new Map<string, FxOverrideRow[]>(); // за зростанням дня

  constructor(payload?: HubFxPayload | null) {
    this.base = up(payload?.base ?? PAYOUT_CURRENCY);
    this.currencies = (payload?.currencies ?? []).map(up).filter((c) => c !== this.base);
    for (const r of payload?.nbu ?? []) {
      const rate = Number(r.rate);
      if (!(rate > 0) || !r.rate_date) continue;
      const c = up(r.currency);
      (this.nbu.get(c) ?? this.nbu.set(c, []).get(c)!).push({ currency: c, rate_date: String(r.rate_date).slice(0, 10), rate });
    }
    for (const r of payload?.overrides ?? []) {
      if (!r.valid_from) continue;
      const c = up(r.currency);
      const rate = r.rate === null || r.rate === undefined ? null : Number(r.rate);
      (this.own.get(c) ?? this.own.set(c, []).get(c)!).push({ currency: c, valid_from: String(r.valid_from).slice(0, 10), rate: rate !== null && rate > 0 ? rate : null });
    }
    for (const list of this.nbu.values()) list.sort((a, b) => a.rate_date.localeCompare(b.rate_date));
    for (const list of this.own.values()) list.sort((a, b) => a.valid_from.localeCompare(b.valid_from));
  }

  /** Чи є взагалі хоч якийсь курс цієї валюти. */
  has(currency: string | null | undefined): boolean {
    return this.rateAt(currency, utcDay(new Date())!) !== null;
  }

  /** Свій курс школи, що діє на цей день (`undefined` — свого запису немає; `null` — «знову НБУ»). */
  private ownAt(c: string, day: string): number | null | undefined {
    const list = this.own.get(c);
    if (!list) return undefined;
    let found: FxOverrideRow | undefined;
    for (const r of list) { if (r.valid_from <= day) found = r; else break; }
    return found ? found.rate : undefined;
  }

  /** Офіційний курс на день: останній відомий не пізніше дня; раніших немає — найперший відомий. */
  nbuAt(currency: string | null | undefined, day: string): { rate: number; rate_date: string } | null {
    const list = this.nbu.get(up(currency));
    if (!list || list.length === 0) return null;
    let found: FxNbuRow | undefined;
    for (const r of list) { if (r.rate_date <= day) found = r; else break; }
    const row = found ?? list[0];
    return { rate: row.rate, rate_date: row.rate_date };
  }

  /** Дзеркало `fx_rate_at`: гривень (валюти школи) за одиницю валюти на день. */
  rateAt(currency: string | null | undefined, day: string | null | undefined): number | null {
    const c = up(currency);
    if (c === this.base) return 1;
    const d = day ?? utcDay(new Date())!;
    const own = this.ownAt(c, d);
    if (typeof own === "number") return own;
    return this.nbuAt(c, d)?.rate ?? null;
  }

  /** Чи курс на цей день — свій, а не НБУ. */
  isOwnAt(currency: string | null | undefined, day: string): boolean {
    return typeof this.ownAt(up(currency), day) === "number";
  }

  /** Сума у валюті школи (до копійок, як у базі: `round(сума × курс, 2)`); `null` — курсу немає. */
  toBase(amount: number, currency: string | null | undefined, day: string | null | undefined): number | null {
    const r = this.rateAt(currency, day);
    return r === null ? null : Math.round(Number(amount || 0) * r * 100) / 100;
  }
}

export type FxLesson = {
  starts_at: string;
  student_price?: number | null;
  student_payment_status?: string | null;
  student_paid_at?: string | null;
  currency?: string | null;
};

/**
 * День, за курсом якого рахується урок: оплачений — день оплати; ще ні — день уроку, але не
 * пізніше сьогодні. Дзеркало `coalesce(student_paid_at, least(starts_at, now()))` з бази.
 */
export function fxDayOf(l: FxLesson, nowMs: number = Date.now()): string {
  if (l.student_paid_at) return utcDay(l.student_paid_at) ?? utcDay(nowMs)!;
  const t = new Date(l.starts_at).getTime();
  return utcDay(Number.isNaN(t) ? nowMs : Math.min(t, nowMs))!;
}

/** Ціна уроку у валюті школи; `null` — курсу немає. */
export function priceInBase(fx: FxTable, l: FxLesson, currency: string, nowMs: number = Date.now()): number | null {
  return fx.toBase(Number(l.student_price ?? 0), currency, fxDayOf(l, nowMs));
}

/**
 * Оплачений дохід у валюті школи. `missing` — скільки оплачених уроків лишились без курсу
 * (вони в суму НЕ входять — дзеркало `paid_income_base` / `fx_missing` з `finances_period_totals`).
 */
export function paidIncomeInBase<T extends FxLesson>(
  fx: FxTable, rows: T[], currencyOf: (l: T) => string, nowMs: number = Date.now(),
): { total: number; missing: number; foreign: Array<[string, number, number]> } {
  let total = 0, missing = 0;
  const foreign = new Map<string, [number, number]>(); // валюта → [сума у валюті, сума у валюті школи]
  for (const l of rows) {
    if (l.student_payment_status !== "paid") continue;
    const price = Number(l.student_price ?? 0);
    const cur = up(currencyOf(l));
    const v = priceInBase(fx, l, cur, nowMs);
    if (v === null) { if (price > 0) missing++; continue; }
    total += v;
    if (cur !== fx.base) {
      const f = foreign.get(cur) ?? [0, 0];
      f[0] += price; f[1] += v;
      foreign.set(cur, f);
    }
  }
  return {
    total: Math.round(total * 100) / 100,
    missing,
    foreign: [...foreign.entries()].map(([c, [a, b]]) => [c, a, Math.round(b * 100) / 100] as [string, number, number]),
  };
}
