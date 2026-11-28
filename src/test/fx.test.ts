import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FxTable, fxDayOf, paidIncomeInBase, priceInBase, utcDay } from "@/lib/fx";
import { nbuDaysBack, nbuUrl, parseNbuRate } from "../../supabase/functions/_shared/nbu";

/**
 * КУРС ВАЛЮТ ШКОЛИ (28.11, рішення власниці «А»: офіційний курс НБУ сам, з правом поставити свій).
 *
 * Скарга: «коли школа отримує оплату за уроки в євро, а виплати йдуть у гривні репетитору,
 * логіка зламана або не продумана». Правило: учень бачить і платить у своїй валюті; школа рахує
 * дохід у гривні за курсом НА ДЕНЬ ОПЛАТИ; свій курс школи діє з дня, коли поставлений.
 * Числа тут — ті самі, що в сценарії бази `84-fx-rates.sql`: клієнт і база мусять рахувати однаково.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf-8");
const day = (offset: number) => utcDay(Date.now() + offset * 86_400_000)!;
const today = day(0), d9 = day(-9);
const nbu = [
  { currency: "EUR", rate_date: day(-12), rate: 48 },
  { currency: "EUR", rate_date: d9, rate: 49 },
  { currency: "EUR", rate_date: today, rate: 50 },
];
const lessons = [
  { starts_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), student_price: 600, student_payment_status: "paid", student_paid_at: new Date(Date.now() - 9 * 86_400_000).toISOString(), currency: "UAH" },
  { starts_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), student_price: 14, student_payment_status: "paid", student_paid_at: new Date(Date.now() - 9 * 86_400_000).toISOString(), currency: "EUR" },
  { starts_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), student_price: 14, student_payment_status: "paid", student_paid_at: new Date().toISOString(), currency: "EUR" },
  { starts_at: new Date(Date.now() - 1 * 86_400_000).toISOString(), student_price: 14, student_payment_status: "unpaid", student_paid_at: null, currency: "EUR" },
];
const curOf = (l: { currency?: string | null }) => l.currency ?? "UAH";

describe("курс дня — дзеркало fx_rate_at", () => {
  const fx = new FxTable({ base: "UAH", currencies: ["EUR"], nbu, overrides: [] });

  it("гривня до гривні — 1; без жодного курсу — null (число не вигадується)", () => {
    expect(fx.rateAt("UAH", today)).toBe(1);
    expect(fx.rateAt(null, today)).toBe(1);
    expect(new FxTable({ currencies: ["EUR"] }).rateAt("EUR", today)).toBeNull();
    expect(new FxTable(null).rateAt("EUR", today)).toBeNull();
    expect(fx.rateAt("USD", today)).toBeNull();
  });

  it("офіційний курс: останній відомий не пізніше дня; до першого відомого — найперший", () => {
    expect(fx.rateAt("EUR", d9)).toBe(49);
    expect(fx.rateAt("eur", day(-3))).toBe(49);
    expect(fx.rateAt("EUR", day(-60))).toBe(48);
    expect(fx.rateAt("EUR", today)).toBe(50);
    expect(fx.rateAt("EUR", day(30))).toBe(50);
  });

  it("свій курс школи діє з дня, коли поставлений; раніші дні — за НБУ", () => {
    const own = new FxTable({ currencies: ["EUR"], nbu, overrides: [{ currency: "EUR", valid_from: today, rate: 52.5 }] });
    expect(own.rateAt("EUR", today)).toBe(52.5);
    expect(own.isOwnAt("EUR", today)).toBe(true);
    expect(own.rateAt("EUR", d9)).toBe(49);
    expect(own.isOwnAt("EUR", d9)).toBe(false);
  });

  it("запис без числа повертає школу до НБУ з того дня", () => {
    const back = new FxTable({ currencies: ["EUR"], nbu, overrides: [
      { currency: "EUR", valid_from: day(-5), rate: 52.5 },
      { currency: "EUR", valid_from: today, rate: null },
    ] });
    expect(back.rateAt("EUR", day(-4))).toBe(52.5);
    expect(back.rateAt("EUR", today)).toBe(50);
    expect(back.isOwnAt("EUR", today)).toBe(false);
  });

  it("свій курс без офіційного теж працює (НБУ ще не дочитався)", () => {
    const only = new FxTable({ currencies: ["EUR"], overrides: [{ currency: "EUR", valid_from: day(-1), rate: 51 }] });
    expect(only.rateAt("EUR", today)).toBe(51);
    expect(only.rateAt("EUR", day(-2))).toBeNull();
  });
});

describe("дохід школи у гривні — за курсом на день оплати", () => {
  it("600 ₴ + 14 € × 49 + 14 € × 50 = 1 986 (як у сценарії 84); неоплачений урок у дохід не входить", () => {
    const fx = new FxTable({ currencies: ["EUR"], nbu });
    const r = paidIncomeInBase(fx, lessons, curOf);
    expect(r.total).toBe(1986);
    expect(r.missing).toBe(0);
    expect(r.foreign).toEqual([["EUR", 28, 1386]]);
  });

  it("зі своїм курсом із сьогодні: 600 + 14 × 49 + 14 × 52,5 = 2 021 — минула оплата не перерахувалась", () => {
    const fx = new FxTable({ currencies: ["EUR"], nbu, overrides: [{ currency: "EUR", valid_from: today, rate: 52.5 }] });
    expect(paidIncomeInBase(fx, lessons, curOf).total).toBe(2021);
  });

  it("курсу немає — гривня порахована, оплати в євро названо «без курсу», а не додано як гривні", () => {
    const r = paidIncomeInBase(new FxTable({ currencies: ["EUR"] }), lessons, curOf);
    expect(r.total).toBe(600);
    expect(r.missing).toBe(2);
  });

  it("день курсу: оплачений урок — день оплати; ще ні — день уроку, але не пізніше сьогодні", () => {
    const now = Date.parse("2026-11-28T10:00:00Z");
    expect(fxDayOf({ starts_at: "2026-11-20T09:00:00Z", student_paid_at: "2026-11-25T23:30:00+02:00" }, now)).toBe("2026-11-25");
    expect(fxDayOf({ starts_at: "2026-11-20T09:00:00Z" }, now)).toBe("2026-11-20");
    expect(fxDayOf({ starts_at: "2026-12-05T09:00:00Z" }, now)).toBe("2026-11-28");
    const fx = new FxTable({ currencies: ["EUR"], nbu: [{ currency: "EUR", rate_date: "2026-11-01", rate: 49 }] });
    expect(priceInBase(fx, { starts_at: "2026-11-20T09:00:00Z", student_price: 14 }, "EUR", now)).toBe(686);
  });
});

describe("офіційний курс НБУ: адреса запиту і розбір відповіді", () => {
  it("адреса — одна валюта на один день", () => {
    expect(nbuUrl("eur", "2026-11-28")).toBe("https://bank.gov.ua/NBUStatService/v1/statdirectory/exchangenew?json&valcode=EUR&date=20261128");
    expect(nbuUrl("UAH", "2026-11-28")).toBeNull();
    expect(nbuUrl("EUR", "28.11.2026")).toBeNull();
    expect(nbuUrl("EU", "2026-11-28")).toBeNull();
  });

  it("курс береться з рядка потрібної валюти; сміття — null, а не число", () => {
    const body = [{ r030: 978, txt: "Євро", rate: 48.196, cc: "EUR", exchangedate: "01.09.2025" }];
    expect(parseNbuRate(body, "EUR")).toBe(48.196);
    expect(parseNbuRate(body, "eur")).toBe(48.196);
    expect(parseNbuRate(body, "USD")).toBeNull();
    expect(parseNbuRate([], "EUR")).toBeNull();
    expect(parseNbuRate({ message: "error" }, "EUR")).toBeNull();
    expect(parseNbuRate([{ cc: "EUR", rate: 0 }], "EUR")).toBeNull();
    expect(parseNbuRate([{ cc: "EUR", rate: "abc" }], "EUR")).toBeNull();
  });
});

describe("вихідний і свято: діє курс останнього робочого дня", () => {
  it("питаємо потрібний день і тиждень перед ним, від найближчого; межу місяця й року переходимо", () => {
    expect(nbuDaysBack("2026-11-29", 2)).toEqual(["2026-11-29", "2026-11-28", "2026-11-27"]);
    expect(nbuDaysBack("2027-01-01", 1)).toEqual(["2027-01-01", "2026-12-31"]);
    expect(nbuDaysBack("2026-03-01", 1)).toEqual(["2026-03-01", "2026-02-28"]);
    expect(nbuDaysBack("29.11.2026", 3)).toEqual([]);
  });

  it("функція записує знайдений курс на ПОТРІБНИЙ день і не довбає валюту, якої в НБУ немає", () => {
    const fn = read("supabase/functions/fx-rates-sync/index.ts");
    expect(fn).toMatch(/for \(const day of nbuDaysBack\(item\.day, 7\)\)/);
    expect(fn).toMatch(/rows\.push\(\{ currency: item\.currency, rate_date: item\.day, rate \}\)/);
    expect(fn).toMatch(/if \(unknown\.has\(item\.currency\)\)/);
    // збій звʼязку (undefined) — не «валюти немає»: назад по днях не йдемо і валюту не списуємо
    expect(fn).toMatch(/if \(rate !== null\) break;/);
    expect(fn).toMatch(/if \(rate === null\) unknown\.add\(item\.currency\)/);
  });
});

describe("суперадмін у лінзі «всі школи»: однієї таблиці курсів немає", () => {
  it("my_hub_fx у цій лінзі нічого не віддає — екран лишає суми по валютах", () => {
    const sql = read("supabase/migrations/20261128120000_fx_rates.sql");
    expect(sql).toMatch(/pa\.view_mode = 'all'\) THEN\s+RETURN NULL;/);
  });

  it("розбіжність лише в перерахованому доході спершу перечитує курси, а не лякає банером", () => {
    const page = read("src/pages/FinancesPage.tsx");
    expect(page).toMatch(/if \(rawOk && !baseOk && fxRetryRef\.current !== fxKey\) \{[\s\S]{0,160}hubFx\.reload\(\);/);
  });
});

describe("розтяжки: одне правило курсу в базі, на екрані й у фоновій функції", () => {
  const sql = read("supabase/migrations/20261128120000_fx_rates.sql");

  it("fx_rate_at: свій курс → НБУ не пізніше дня → найперший відомий", () => {
    expect(sql).toMatch(/h\.valid_from <= _day\s+ORDER BY h\.valid_from DESC LIMIT 1/);
    expect(sql).toMatch(/r\.rate_date <= _day\s+ORDER BY r\.rate_date DESC LIMIT 1/);
    expect(sql).toMatch(/ORDER BY r\.rate_date ASC LIMIT 1/);
    expect(sql).toMatch(/LIVE-MARKER: fx_rate_at/);
  });

  it("день курсу в базі той самий, що на екрані: день оплати, інакше день уроку не пізніше сьогодні, у UTC", () => {
    expect(sql).toMatch(/\(coalesce\(b\.student_paid_at, least\(b\.starts_at, now\(\)\)\) AT TIME ZONE 'UTC'\)::date/);
    expect(read("src/lib/fx.ts")).toMatch(/Math\.min\(t, nowMs\)/);
  });

  it("таблиці курсів клієнтам закриті; курс ставить лише менеджер своєї школи", () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.fx_rates FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/REVOKE ALL ON public\.hub_fx_rates FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/set_my_hub_fx_rate[\s\S]{0,400}has_role\(auth\.uid\(\), 'manager'::app_role\)[\s\S]{0,300}caller_hub_id\(\)/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.fx_rates_upsert\(jsonb\) FROM PUBLIC, anon, authenticated;/);
  });

  it("«Фінанси»: одне число лише коли курс є на КОЖНУ оплату; звірка з базою — і по доходу в гривні", () => {
    const s = read("src/pages/FinancesPage.tsx");
    expect(s).toMatch(/dbTotals\.paid_income_base !== null && dbTotals\.fx_missing === 0/);
    expect(s).toMatch(/const baseComparable = cmp\.paid_income_base !== null && appBase !== null && cmp\.fx_missing === 0 && appBase\.missing === 0;/);
    expect(s, "курс приходить окремим запитом — звірка перечитується з ним").toMatch(/\[loading, loadError, periodStart, tutorFilter, loadedFromMs, fx\]/);
    expect(s, "валюта рядка — з бази, той самий канон").toMatch(/tutor_paid_at, currency"/);
    expect(s, "аналітика бере перераховані рядки").toMatch(/const schoolCurBillable = fxSplit\.rows;/);
    expect(s).toMatch(/data-testid="fx-strip"/);
  });

  it("форма курсу — у каноні форм; свій курс пише лише функція бази", () => {
    const s = read("src/components/FxRateSheet.tsx");
    expect(s).toMatch(/<FormSheet/);
    expect(s).toMatch(/FIELD_CLASS/);
    expect(s).toMatch(/\("set_my_hub_fx_rate", \{ _currency: currency, _rate: rate \}\)/);
    expect(s).not.toMatch(/from\("hub_fx_rates"\)/);
  });

  it("курси дочитує фонова функція раз на добу, лишає слід і стоїть у нагляді", () => {
    const fn = read("supabase/functions/fx-rates-sync/index.ts");
    expect(fn).toMatch(/Deno\.serve\(withJob\("fx-rates-sync", async \(req\) => \{/);
    expect(fn).toMatch(/rpc\("get_cron_shared_secret"\)/);
    expect(fn, "жодного курсу не отримали — це збій, а не «ок»").toMatch(/rows\.length === 0 && failed > 0 \? 502 : 200/);
    expect(read("supabase/config.toml")).toMatch(/\[functions\.fx-rates-sync\]\s+verify_jwt = false/);
    expect(read("supabase/functions/tutor-daily-digest/index.ts")).toMatch(/"fx-rates-sync",/);
    expect(sql).toMatch(/cron\.schedule\(\s*'fx-rates-sync',\s*'10 5 \* \* \*'/);
  });

  it("свій курс школи — у нічній копії (без нього минулі місяці перерахувались би)", () => {
    const b = read("supabase/functions/db-backup/index.ts");
    expect(b).toMatch(/"hub_fx_rates",/);
    expect(b).toMatch(/fx_rates: "/);
  });
});
