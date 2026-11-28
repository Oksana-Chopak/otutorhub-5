/* ============================================================================
   Курс валют школи (28.11, рішення власниці «А»: офіційний курс НБУ сам, з правом
   поставити свій).

   Скарга: «коли школа отримує оплату за уроки в євро, а виплати йдуть у гривні
   репетитору, логіка зламана або не продумана». Після 21.11 екрани чесно тримали
   валюти окремо («Дохід 12 000 ₴ + €28», «Прибуток 7 600 ₴ + €28»), але на питання
   «скільки заробила школа» це не відповідало: виплата за уроки учениці в євро
   віднімалась від гривневого доходу, а її євро стояли осторонь.

   Правило тепер:
   · учень бачить і платить лише у своїй валюті — його суми ніколи не перераховуються;
   · школа веде облік у гривні (валюта виплат): оплата в іншій валюті перераховується
     за курсом НА ДЕНЬ ОПЛАТИ. Курс дня — величина, що не змінюється, тож минулі
     місяці не «пливуть», і зберігати курс на кожній оплаті не треба;
   · курс — офіційний НБУ (fx_rates, щодня дочитує edge-функція fx-rates-sync);
     менеджер може поставити свій (hub_fx_rates) — він діє з дня, коли поставлений,
     а порожній запис повертає школу до курсу НБУ з того дня.

   Одна функція вибору курсу — fx_rate_at(школа, валюта, день); клієнт дзеркалить її
   в src/lib/fx.ts (тест звіряє). finances_period_totals віддає дохід у гривні
   (paid_income_base) поруч зі старими полями — старий клієнт працює як працював.

   Ідемпотентно. -- LIVE-MARKER: fx_rate_at
   ============================================================================ */

-- ── 1. Офіційні курси (гривень за одиницю валюти) ────────────────────────────
CREATE TABLE IF NOT EXISTS public.fx_rates (
  currency   text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'UAH'),
  rate_date  date        NOT NULL,
  rate       numeric     NOT NULL CHECK (rate > 0 AND rate < 100000),
  source     text        NOT NULL DEFAULT 'nbu',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (currency, rate_date)
);
ALTER TABLE public.fx_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fx_rates FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.fx_rates TO service_role;

-- ── 2. Свій курс школи (історія: кожен запис діє зі свого дня) ───────────────
CREATE TABLE IF NOT EXISTS public.hub_fx_rates (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id     uuid        NOT NULL REFERENCES public.hubs(id) ON DELETE CASCADE,
  currency   text        NOT NULL CHECK (currency ~ '^[A-Z]{3}$' AND currency <> 'UAH'),
  valid_from date        NOT NULL,
  -- NULL = «з цього дня знову курс НБУ»
  rate       numeric     CHECK (rate IS NULL OR (rate > 0 AND rate < 100000)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hub_id, currency, valid_from)
);
ALTER TABLE public.hub_fx_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_fx_rates FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.hub_fx_rates TO service_role;

-- ── 3. Єдиний вибір курсу ─────────────────────────────────────────────────────
-- Свій курс школи, якщо він діє на цей день; інакше НБУ на цей день (останній відомий
-- не пізніше дня); якщо раніших немає — найперший відомий. Немає жодного — NULL
-- (екран тоді показує валюту окремо, а не вигадує число).
CREATE OR REPLACE FUNCTION public.fx_rate_at(_hub uuid, _currency text, _day date)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN upper(coalesce(nullif(btrim(_currency), ''), 'UAH')) = 'UAH' THEN 1::numeric
    ELSE coalesce(
      (SELECT o.rate FROM (
         SELECT h.rate FROM public.hub_fx_rates h
          WHERE _hub IS NOT NULL AND h.hub_id = _hub
            AND h.currency = upper(btrim(_currency)) AND h.valid_from <= _day
          ORDER BY h.valid_from DESC LIMIT 1) o),
      (SELECT r.rate FROM public.fx_rates r
        WHERE r.currency = upper(btrim(_currency)) AND r.rate_date <= _day
        ORDER BY r.rate_date DESC LIMIT 1),
      (SELECT r.rate FROM public.fx_rates r
        WHERE r.currency = upper(btrim(_currency))
        ORDER BY r.rate_date ASC LIMIT 1)
    )
  END
$$;
REVOKE ALL ON FUNCTION public.fx_rate_at(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fx_rate_at(uuid, text, date) TO authenticated, service_role;

-- Те саме від репетитора уроку: школа береться з його простору (самостійний → лише НБУ).
CREATE OR REPLACE FUNCTION public.fx_rate_for_tutor(_tutor uuid, _currency text, _day date)
RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.fx_rate_at(
    (SELECT w.hub_id FROM public.tutor_workspace_settings w WHERE w.tutor_id = _tutor),
    _currency, _day)
$$;
REVOKE ALL ON FUNCTION public.fx_rate_for_tutor(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fx_rate_for_tutor(uuid, text, date) TO authenticated, service_role;

-- ── 4. Менеджер: курси своєї школи ────────────────────────────────────────────
-- Валюти, якими в школі платять, свої курси (вся історія — їх одиниці) і курси НБУ
-- за останні ~14 місяців. Клієнт рахує тим самим правилом, що й fx_rate_at.
CREATE OR REPLACE FUNCTION public.my_hub_fx()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _hub uuid; _cur text[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'manager'::app_role) THEN RETURN NULL; END IF;
  -- Суперадмін у лінзі «всі школи» бачить уроки кількох шкіл, і в кожної може бути свій курс:
  -- однієї таблиці курсів для такого екрана не існує — суми лишаються по валютах.
  IF EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = auth.uid() AND pa.view_mode = 'all') THEN
    RETURN NULL;
  END IF;
  _hub := public.caller_hub_id();
  IF _hub IS NULL THEN RETURN NULL; END IF;

  SELECT coalesce(array_agg(DISTINCT c ORDER BY c), '{}') INTO _cur FROM (
    SELECT upper(sr.currency) AS c
      FROM public.student_rates sr
      JOIN public.tutor_workspace_settings w ON w.tutor_id = sr.tutor_id AND w.hub_id = _hub
     WHERE sr.currency IS NOT NULL
    UNION
    SELECT upper(lp.currency)
      FROM public.lesson_participants lp
      JOIN public.lessons l ON l.id = lp.lesson_id
      JOIN public.tutor_workspace_settings w ON w.tutor_id = l.tutor_id AND w.hub_id = _hub
     WHERE lp.currency IS NOT NULL
    UNION
    SELECT h.currency FROM public.hub_fx_rates h WHERE h.hub_id = _hub
  ) x WHERE c ~ '^[A-Z]{3}$' AND c <> 'UAH';

  RETURN jsonb_build_object(
    'base', 'UAH',
    'currencies', to_jsonb(_cur),
    'overrides', coalesce((
      SELECT jsonb_agg(jsonb_build_object('currency', h.currency, 'valid_from', h.valid_from, 'rate', h.rate)
                       ORDER BY h.currency, h.valid_from)
        FROM public.hub_fx_rates h WHERE h.hub_id = _hub), '[]'::jsonb),
    'nbu', coalesce((
      SELECT jsonb_agg(jsonb_build_object('currency', r.currency, 'rate_date', r.rate_date, 'rate', r.rate)
                       ORDER BY r.currency, r.rate_date)
        FROM public.fx_rates r
       WHERE r.currency = ANY (_cur)
         -- вікно + останній курс ПЕРЕД вікном: без нього клієнт не мав би, що взяти на перші
         -- дні вікна (і на будь-який день, якщо свіжіших курсів ще немає), а база — мала б
         AND (r.rate_date >= ((now() AT TIME ZONE 'UTC')::date - 430)
              OR r.rate_date = (SELECT max(r2.rate_date) FROM public.fx_rates r2
                                 WHERE r2.currency = r.currency
                                   AND r2.rate_date < ((now() AT TIME ZONE 'UTC')::date - 430)))), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.my_hub_fx() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_hub_fx() TO authenticated;

-- Поставити свій курс (діє з сьогодні) або повернутись до НБУ (_rate = NULL).
CREATE OR REPLACE FUNCTION public.set_my_hub_fx_rate(_currency text, _rate numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _hub uuid; _c text := upper(btrim(coalesce(_currency, '')));
        _today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'manager'::app_role) THEN
    RAISE EXCEPTION 'Only a school manager can do this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  _hub := public.caller_hub_id();
  IF _hub IS NULL THEN
    RAISE EXCEPTION 'No school for this manager' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF _c !~ '^[A-Z]{3}$' OR _c = 'UAH' THEN
    RAISE EXCEPTION 'Unknown currency' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _rate IS NOT NULL AND (_rate <= 0 OR _rate >= 100000) THEN
    RAISE EXCEPTION 'Rate out of range' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- «Повернутись до НБУ», коли свого курсу й не було, — нічого не пишемо.
  IF _rate IS NULL AND NOT EXISTS (
       SELECT 1 FROM public.hub_fx_rates h WHERE h.hub_id = _hub AND h.currency = _c) THEN
    RETURN public.my_hub_fx();
  END IF;
  INSERT INTO public.hub_fx_rates (hub_id, currency, valid_from, rate)
  VALUES (_hub, _c, _today, round(_rate, 4))
  ON CONFLICT (hub_id, currency, valid_from) DO UPDATE SET rate = EXCLUDED.rate;
  RETURN public.my_hub_fx();
END $$;
REVOKE ALL ON FUNCTION public.set_my_hub_fx_rate(text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_hub_fx_rate(text, numeric) TO authenticated;

-- ── 5. Для fx-rates-sync (service_role): яких курсів бракує і запис ──────────
-- Сьогодні — для кожної валюти, якою десь платять; і кожен день, коли була оплата в
-- цій валюті (за останні ~14 місяців). Список свідомо ширший за потрібне (пара з
-- будь-якою ціною в цій валюті) — зайвий курс нікому не шкодить.
CREATE OR REPLACE FUNCTION public.fx_rates_needed()
RETURNS TABLE (currency text, day date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH cur AS (
    SELECT DISTINCT upper(sr.currency) AS c FROM public.student_rates sr WHERE sr.currency IS NOT NULL
    UNION
    SELECT DISTINCT upper(lp.currency) FROM public.lesson_participants lp WHERE lp.currency IS NOT NULL
  ),
  days AS (
    SELECT c, (now() AT TIME ZONE 'UTC')::date AS d FROM cur
    UNION
    SELECT DISTINCT upper(sr.currency), (ld.student_paid_at AT TIME ZONE 'UTC')::date
      FROM public.lesson_details ld
      JOIN public.lessons l ON l.id = ld.lesson_id
      JOIN public.student_rates sr ON sr.tutor_id = l.tutor_id AND sr.student_id = l.student_id
     WHERE ld.student_paid_at IS NOT NULL AND ld.student_paid_at > now() - interval '430 days'
       AND sr.currency IS NOT NULL
    UNION
    SELECT DISTINCT upper(lp.currency), (lp.student_paid_at AT TIME ZONE 'UTC')::date
      FROM public.lesson_participants lp
     WHERE lp.student_paid_at IS NOT NULL AND lp.student_paid_at > now() - interval '430 days'
       AND lp.currency IS NOT NULL
  )
  SELECT x.c, x.d FROM days x
   WHERE x.d IS NOT NULL AND x.c ~ '^[A-Z]{3}$' AND x.c <> 'UAH'
     AND NOT EXISTS (SELECT 1 FROM public.fx_rates f WHERE f.currency = x.c AND f.rate_date = x.d)
   ORDER BY x.d DESC, x.c
   LIMIT 200
$$;
REVOKE ALL ON FUNCTION public.fx_rates_needed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fx_rates_needed() TO service_role;

CREATE OR REPLACE FUNCTION public.fx_rates_upsert(_rows jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _n integer;
BEGIN
  INSERT INTO public.fx_rates (currency, rate_date, rate, source, fetched_at)
  SELECT upper(x.currency), x.rate_date, x.rate, 'nbu', now()
    FROM jsonb_to_recordset(coalesce(_rows, '[]'::jsonb)) AS x(currency text, rate_date date, rate numeric)
   WHERE x.currency ~* '^[a-z]{3}$' AND upper(x.currency) <> 'UAH'
     AND x.rate_date IS NOT NULL AND x.rate > 0 AND x.rate < 100000
  ON CONFLICT (currency, rate_date) DO UPDATE SET rate = EXCLUDED.rate, fetched_at = now();
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.fx_rates_upsert(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fx_rates_upsert(jsonb) TO service_role;

-- ── 6. Підсумки періоду: дохід у гривні за курсом на день оплати ─────────────
-- Тіло — те саме, що в 20261111150000; додано лише student_paid_at у вибірки, крок
-- conv (курс рядка) і три нові поля. Старі поля не змінено.
CREATE OR REPLACE FUNCTION public.finances_period_totals(_from timestamp with time zone, _tutor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY INVOKER
 SET search_path TO 'public'
AS $$
  WITH indiv AS (
    SELECT lv.id, lv.tutor_id, lv.student_id, lv.starts_at, lv.status,
           lv.student_price, lv.student_payment_status,
           lv.tutor_payout, lv.tutor_payout_status,
           lv.is_cancellation_fee,
           coalesce(lv.currency, 'UAH') AS currency,
           false AS is_group,
           lv.student_paid_at
    FROM public.lessons_visible lv
    WHERE lv.student_id IS NOT NULL
      AND lv.group_id IS NULL
      AND lv.starts_at >= _from
      AND (_tutor IS NULL OR lv.tutor_id = _tutor)
  ),
  grp AS (
    SELECT pv.lesson_id AS id, pv.tutor_id, pv.student_id, pv.starts_at, pv.status,
           pv.student_price, pv.student_payment_status,
           NULL::numeric AS tutor_payout, NULL::text AS tutor_payout_status,
           false AS is_cancellation_fee,
           coalesce(pv.currency, 'UAH') AS currency,
           true AS is_group,
           pv.student_paid_at
    FROM public.lesson_participants_visible pv
    WHERE pv.starts_at >= _from
      AND (_tutor IS NULL OR pv.tutor_id = _tutor)
      /* Той самий скоуп, що був: тьютор бачить свої групи, менеджер — хабові.
         В'ю вже повторює RLS таблиці, тож ця умова лише звужує до групових. */
      AND (pv.source IS DISTINCT FROM 'independent' OR pv.tutor_id = auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.lessons l
        WHERE l.id = pv.lesson_id AND l.group_id IS NOT NULL
      )
  ),
  /* Виплата репетитору за ГРУПОВЕ заняття живе на рівні уроку (один рядок на урок,
     не на учасника) — окремою гілкою, щоб не подвоювати лічильники уроків. */
  gpay AS (
    SELECT coalesce(sum(lv.tutor_payout), 0) AS paid
    FROM public.lessons_visible lv
    WHERE lv.group_id IS NOT NULL
      AND lv.starts_at >= _from
      AND (_tutor IS NULL OR lv.tutor_id = _tutor)
      AND lv.tutor_payout_status = 'paid'
      AND coalesce(lv.tutor_payout, 0) > 0
  ),
  rows_all AS (SELECT * FROM indiv UNION ALL SELECT * FROM grp),
  billable AS (
    SELECT * FROM rows_all r
    WHERE CASE
      WHEN r.status = 'cancelled' THEN r.is_cancellation_fee IS TRUE AND coalesce(r.student_price,0) > 0
      WHEN r.status = 'pending'   THEN false
      WHEN r.status = 'completed' THEN true
      ELSE r.starts_at < now()
        OR r.student_payment_status = 'paid'
        OR (NOT r.is_group AND r.tutor_payout_status = 'paid')
    END
  ),
  /* Курс рядка: гривня — 1; інша валюта — курс школи репетитора на день оплати
     (ще не оплачено — на день уроку, але не пізніше сьогодні). NULL — курсу немає. */
  conv AS (
    SELECT b.*,
           CASE WHEN upper(b.currency) = 'UAH' THEN 1::numeric
                ELSE public.fx_rate_for_tutor(
                       b.tutor_id, b.currency,
                       (coalesce(b.student_paid_at, least(b.starts_at, now())) AT TIME ZONE 'UTC')::date)
           END AS fx
    FROM billable b
  ),
  agg AS (
    SELECT
      coalesce(sum(student_price) FILTER (WHERE student_payment_status = 'paid'), 0)            AS paid_income,
      coalesce(sum(tutor_payout)  FILTER (WHERE NOT is_group AND tutor_payout_status = 'paid'), 0) AS paid_expense,
      coalesce(sum(student_price) FILTER (WHERE coalesce(student_price,0) > 0 AND coalesce(tutor_payout,0) > 0), 0) AS markup_income,
      coalesce(sum(tutor_payout)  FILTER (WHERE coalesce(student_price,0) > 0 AND coalesce(tutor_payout,0) > 0), 0) AS markup_payout,
      count(*)::int AS billable_count,
      /* Аудит 03.09: без цього числа клієнт рахував «середній чек» так:
         чисельник із бази, знаменник — із масиву, обрізаного на 500 рядках. */
      count(*) FILTER (WHERE student_payment_status = 'paid')::int AS paid_count,
      coalesce(sum(round(student_price * fx, 2)) FILTER (WHERE student_payment_status = 'paid' AND fx IS NOT NULL), 0) AS paid_income_base,
      count(*) FILTER (WHERE student_payment_status = 'paid' AND fx IS NULL AND coalesce(student_price,0) > 0)::int   AS fx_missing
    FROM conv
  ),
  by_cur AS (
    SELECT coalesce(jsonb_object_agg(currency, total), '{}'::jsonb) AS income_by_currency
    FROM (
      SELECT currency, sum(student_price) AS total
      FROM billable WHERE student_payment_status = 'paid'
      GROUP BY currency
    ) c
  )
  SELECT jsonb_build_object(
    'paid_income',        a.paid_income,
    'paid_expense',       a.paid_expense + (SELECT paid FROM gpay),
    'markup_income',      a.markup_income,
    'markup_payout',      a.markup_payout,
    'billable_count',     a.billable_count,
    'paid_count',         a.paid_count,
    'income_by_currency', b.income_by_currency,
    'paid_income_base',   a.paid_income_base,
    'fx_missing',         a.fx_missing,
    'base_currency',      'UAH'
  )
  FROM agg a, by_cur b;
$$;

-- ── 7. Щоденне дочитування курсів (07:10 за Києвом узимку) ───────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT jobname FROM cron.job WHERE jobname = 'fx-rates-sync' LOOP
    PERFORM cron.unschedule(r.jobname);
  END LOOP;
END $$;

SELECT cron.schedule(
  'fx-rates-sync',
  '10 5 * * *',
  $cron$
  SELECT net.http_post(
    url     := 'https://kficbcjqcbhqhjimxfed.supabase.co/functions/v1/fx-rates-sync',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || public.get_cron_shared_secret()
    ),
    body    := '{}'::jsonb
  ) AS request_id;
  $cron$
);

-- Перший запуск одразу (якщо функція вже викладена; ні — курси приїдуть уранці,
-- а до того менеджер може поставити свій курс).
DO $$
BEGIN
  PERFORM net.http_post(
    url     := 'https://kficbcjqcbhqhjimxfed.supabase.co/functions/v1/fx-rates-sync',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || public.get_cron_shared_secret()
    ),
    body    := '{}'::jsonb
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'fx-rates-sync: перший запуск не вдався (%). Курси приїдуть за розкладом.', SQLERRM;
END $$;

-- ── Перевірка (вбудована) ─────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.fx_rates') IS NULL OR to_regclass('public.hub_fx_rates') IS NULL
     OR to_regprocedure('public.fx_rate_at(uuid, text, date)') IS NULL
     OR to_regprocedure('public.fx_rate_for_tutor(uuid, text, date)') IS NULL
     OR to_regprocedure('public.my_hub_fx()') IS NULL
     OR to_regprocedure('public.set_my_hub_fx_rate(text, numeric)') IS NULL
     OR to_regprocedure('public.fx_rates_needed()') IS NULL
     OR to_regprocedure('public.fx_rates_upsert(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'курс валют: не всі частини стали';
  END IF;
  IF pg_get_functiondef('public.finances_period_totals(timestamp with time zone, uuid)'::regprocedure)
       NOT LIKE '%paid_income_base%' THEN
    RAISE EXCEPTION 'курс валют: підсумки періоду не оновились';
  END IF;
  IF public.fx_rate_at(NULL, 'UAH', current_date) <> 1 THEN
    RAISE EXCEPTION 'курс валют: гривня до гривні має бути 1';
  END IF;
END $$;

SELECT 'курс валют: готово · курсів у базі ' || (SELECT count(*) FROM public.fx_rates)
       || ' · бракує ' || (SELECT count(*) FROM public.fx_rates_needed()) AS "звіт";
