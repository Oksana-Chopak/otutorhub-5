-- Сценарій 84: КУРС ВАЛЮТ ШКОЛИ (28.11, рішення власниці «А»: курс НБУ сам, з правом поставити свій).
--
-- Школа отримує оплату в євро, а репетиторові платить у гривні. Дохід школи рахується в
-- гривні за курсом НА ДЕНЬ ОПЛАТИ: офіційний НБУ (fx_rates) або свій курс школи
-- (hub_fx_rates — діє з дня, коли поставлений). Кожен запис — під роллю тієї людини.
--
-- Що доводимо:
--   (1) fx_rate_at: гривня = 1; курс НБУ на день — останній відомий не пізніше дня; до першого
--       відомого — найперший; немає жодного — NULL (число не вигадується);
--   (2) свій курс школи А діє з дня, коли поставлений: оплата раніше — за НБУ, пізніше — за своїм;
--       «повернутись до НБУ» діє з дня повернення; школу Б чужий курс не зачіпає;
--   (3) репетитор школи, учень і менеджер іншої школи курс школи А не ставлять; у таблиці курсів
--       напряму ніхто з клієнтів не пише й не читає;
--   (4) finances_period_totals: paid_income_base = гривня + євро × курс дня оплати; старі поля
--       (paid_income, income_by_currency) — як були; без курсу — fx_missing, а не вигадане число;
--   (5) fx_rates_needed називає день оплати й сьогодні; після запису курсу — більше не називає;
--       клієнт цих двох функцій не кличе.
BEGIN;
SET LOCAL client_min_messages = notice;

CREATE TEMP TABLE ids(k text PRIMARY KEY, v uuid);
CREATE FUNCTION pg_temp.id(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ids WHERE k = _k $$;
CREATE FUNCTION pg_temp.sub(_q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; q text := _q;
BEGIN
  FOR r IN SELECT k, v FROM ids LOOP q := replace(q, '{' || r.k || '}', quote_literal(r.v) || '::uuid'); END LOOP;
  RETURN q;
END $$;
CREATE FUNCTION pg_temp.run(_actor text, _q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE res text; q text := pg_temp.sub(_q); uid uuid := (SELECT v FROM ids WHERE k = _actor);
BEGIN
  IF _actor <> 'pg' THEN
    IF uid IS NULL THEN RAISE EXCEPTION 'невідомий актор %', _actor; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
  END IF;
  BEGIN
    IF q ~* '^\s*(select|with)\M' OR q ~* '\mreturning\M' THEN EXECUTE q INTO res; ELSE EXECUTE q; res := 'ok'; END IF;
  EXCEPTION WHEN OTHERS THEN
    res := '⛔ ' || SQLSTATE || ' ' || left(SQLERRM, 140);
  END;
  PERFORM set_config('role', 'postgres', true);
  PERFORM set_config('request.jwt.claims', NULL, true);
  RETURN COALESCE(res, '∅');
END $$;
CREATE FUNCTION pg_temp.must(_actor text, _label text, _q text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := pg_temp.run(_actor, _q);
BEGIN
  IF r LIKE '⛔%' THEN RAISE EXCEPTION 'ПРОВАЛ кроку «%» (%): %', _label, _actor, r; END IF;
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.expect(_actor text, _label text, _q text, _want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text := pg_temp.run(_actor, _q);
BEGIN
  IF got IS DISTINCT FROM _want THEN
    RAISE EXCEPTION 'ПРОВАЛ «%» (%): очікували «%», отримали «%»', _label, _actor, _want, got;
  END IF;
END $$;
CREATE FUNCTION pg_temp.denied(_actor text, _label text, _q text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text := pg_temp.run(_actor, _q);
BEGIN
  IF got NOT LIKE '⛔%' AND got <> '∅' AND got <> '0' THEN
    RAISE EXCEPTION 'ПРОВАЛ «%» (%): дія ПРОЙШЛА, результат «%»', _label, _actor, got;
  END IF;
END $$;
CREATE FUNCTION pg_temp.signup(_k text, _email text, _fn text, _ln text, _role text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  VALUES (u, _email, now(), json_build_object('first_name', _fn, 'last_name', _ln, 'role', _role,
          'independent_workspace', _role = 'tutor')::jsonb);
  INSERT INTO ids VALUES (_k, u) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  RETURN u;
END $$;
-- менеджер додає людину у «Людях» (рівно запити addPerson)
CREATE FUNCTION pg_temp.add_person(_mgr text, _k text, _fn text, _ln text, _email text, _role text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE u uuid := gen_random_uuid();
BEGIN
  INSERT INTO ids VALUES (_k, u) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  PERFORM pg_temp.must(_mgr, 'ghost ' || _k, format('INSERT INTO profiles (id, first_name, last_name, is_pending) VALUES ({%s}, %L, %L, true)', _k, _fn, _ln));
  PERFORM pg_temp.must(_mgr, 'contacts ' || _k, format('INSERT INTO profile_contacts (user_id, email) VALUES ({%s}, %L)', _k, _email));
  PERFORM pg_temp.must(_mgr, 'role ' || _k, format('INSERT INTO user_roles (user_id, role) VALUES ({%s}, %L)', _k, _role));
  IF _role = 'tutor' THEN
    PERFORM pg_temp.must(_mgr, 'tutor_details ' || _k, format('INSERT INTO tutor_details (user_id, subjects) VALUES ({%s}, ARRAY[''Англійська'']) ON CONFLICT (user_id) DO UPDATE SET subjects = EXCLUDED.subjects RETURNING user_id', _k));
  ELSE
    PERFORM pg_temp.must(_mgr, 'student_details ' || _k, format('INSERT INTO student_details (user_id) VALUES ({%s}) ON CONFLICT (user_id) DO NOTHING RETURNING user_id', _k));
  END IF;
END $$;
CREATE FUNCTION pg_temp.register_invited(_k text, _role text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE old uuid := pg_temp.id(_k); em text;
BEGIN
  SELECT email INTO em FROM profile_contacts WHERE user_id = old;
  RETURN pg_temp.signup(_k, em, 'Зареєстрований', _k, _role);
END $$;

-- ════════ дві школи: у школі А учениця платить у євро ════════
SELECT pg_temp.signup('sa',   'q84-sa@platform.test', 'Оксана', 'Суперадмін', 'tutor');
SELECT pg_temp.signup('mgrA', 'q84-a@school.test',    'Анна',   'ВласницяА',  'tutor');
SELECT pg_temp.signup('mgrB', 'q84-b@school.test',    'Богдан', 'ВласникБ',   'tutor');
INSERT INTO platform_admins (user_id) VALUES (pg_temp.id('sa')) ON CONFLICT DO NOTHING;
INSERT INTO ids SELECT 'hubA', (pg_temp.must('sa', 'create_hub A', 'SELECT create_hub(''Школа Сонях'', {mgrA})'))::uuid;
INSERT INTO ids SELECT 'hubB', (pg_temp.must('sa', 'create_hub B', 'SELECT create_hub(''Школа Б'', {mgrB})'))::uuid;

DO $$
DECLARE h text; m text;
BEGIN
  FOREACH h IN ARRAY ARRAY['A','B'] LOOP
    m := 'mgr' || h;
    PERFORM pg_temp.add_person(m, 't' || h, 'Репетитор', h, 'q84-t' || lower(h) || '@school.test', 'tutor');
    PERFORM pg_temp.add_person(m, 's' || h, 'Учень', h, 'q84-s' || lower(h) || '@fam.test', 'student');
    PERFORM pg_temp.add_person(m, 'e' || h, 'Єва', h, 'q84-e' || lower(h) || '@fam.test', 'student');
    PERFORM pg_temp.must(m, 'pair uah ' || h, format('INSERT INTO student_rates (tutor_id, student_id, subject, price_per_lesson, currency) VALUES ({t%s}, {s%s}, ''Англійська'', 600, ''UAH'') RETURNING id', h, h));
    PERFORM pg_temp.must(m, 'pair eur ' || h, format('INSERT INTO student_rates (tutor_id, student_id, subject, price_per_lesson, currency) VALUES ({t%s}, {e%s}, ''Англійська'', 14, ''EUR'') RETURNING id', h, h));
    -- урок у гривні (3 дні тому) і два уроки в євро (10 і 2 дні тому), усі проведені
    PERFORM pg_temp.must(m, 'l uah ' || h, format('INSERT INTO lessons (tutor_id, student_id, subject, starts_at, duration_minutes, created_by, source, status) VALUES ({t%s}, {s%s}, ''Англійська'', now() - interval ''3 days'', 60, {%s}, ''hub'', ''scheduled'') RETURNING id', h, h, m));
    PERFORM pg_temp.must(m, 'l eur1 ' || h, format('INSERT INTO lessons (tutor_id, student_id, subject, starts_at, duration_minutes, created_by, source, status) VALUES ({t%s}, {e%s}, ''Англійська'', now() - interval ''10 days'', 60, {%s}, ''hub'', ''scheduled'') RETURNING id', h, h, m));
    PERFORM pg_temp.must(m, 'l eur2 ' || h, format('INSERT INTO lessons (tutor_id, student_id, subject, starts_at, duration_minutes, created_by, source, status) VALUES ({t%s}, {e%s}, ''Англійська'', now() - interval ''2 days'', 60, {%s}, ''hub'', ''scheduled'') RETURNING id', h, h, m));
    PERFORM pg_temp.must(m, 'complete ' || h, format('UPDATE lessons SET status = ''completed'' WHERE tutor_id = {t%s} RETURNING id', h));
    PERFORM pg_temp.register_invited('t' || h, 'tutor');
  END LOOP;
END $$;

-- оплати: гривневий урок і ПЕРШИЙ урок у євро оплачено 9 днів тому, другий — сьогодні
-- (час оплати база ставить сама в момент позначення — день оплати виставляємо окремим записом)
UPDATE lesson_details SET student_payment_status = 'paid';
UPDATE lesson_details d SET student_paid_at = now() - interval '9 days'
  FROM lessons l WHERE l.id = d.lesson_id AND l.starts_at < now() - interval '2 days 12 hours';
UPDATE lesson_details d SET student_paid_at = now()
  FROM lessons l WHERE l.id = d.lesson_id AND l.starts_at > now() - interval '2 days 12 hours';
DO $$
BEGIN
  IF (SELECT count(DISTINCT (student_paid_at AT TIME ZONE 'UTC')::date) FROM lesson_details WHERE student_payment_status = 'paid') <> 2 THEN
    RAISE EXCEPTION 'підготовка: оплати мали лягти на два різні дні';
  END IF;
END $$;

DO $$
DECLARE d9 date := ((now() - interval '9 days') AT TIME ZONE 'UTC')::date;
        today date := (now() AT TIME ZONE 'UTC')::date;
        r jsonb; got text; n int;
BEGIN
  -- (1) без жодного курсу
  PERFORM pg_temp.expect('mgrA', '(1) гривня = 1', 'SELECT fx_rate_at({hubA}, ''UAH'', current_date)::text', '1');
  PERFORM pg_temp.expect('mgrA', '(1) курсу немає — NULL', 'SELECT coalesce(fx_rate_at({hubA}, ''EUR'', current_date)::text, ''∅'')', '∅');
  r := (pg_temp.must('mgrA', '(4) підсумки без курсу', 'SELECT finances_period_totals(now() - interval ''30 days'', NULL)::text'))::jsonb;
  IF (r->>'paid_income')::numeric <> 628 OR (r->>'paid_income_base')::numeric <> 600 OR (r->>'fx_missing')::int <> 2 THEN
    RAISE EXCEPTION 'ПРОВАЛ (4): без курсу очікували paid_income 628, base 600, fx_missing 2 — отримали %', r;
  END IF;
  RAISE NOTICE '✅ (4) без курсу: гривня порахована, євро названо «без курсу» (2), число не вигадано';

  -- (5) чого бракує
  SELECT count(*) INTO n FROM fx_rates_needed() WHERE currency = 'EUR' AND day IN (d9, today);
  IF n <> 2 THEN RAISE EXCEPTION 'ПРОВАЛ (5): fx_rates_needed мала назвати день оплати й сьогодні, назвала %', n; END IF;
  PERFORM pg_temp.denied('mgrA', '(5) клієнт не кличе fx_rates_needed', 'SELECT count(*) FROM fx_rates_needed()');
  PERFORM pg_temp.denied('mgrA', '(5) клієнт не пише курси', 'SELECT fx_rates_upsert(''[{"currency":"EUR","rate_date":"2026-01-01","rate":1}]''::jsonb)');

  -- курси НБУ: 48 — за 12 днів до сьогодні, 49 — на день першої оплати, 50 — сьогодні
  PERFORM fx_rates_upsert(jsonb_build_array(
    jsonb_build_object('currency', 'EUR', 'rate_date', today - 12, 'rate', 48),
    jsonb_build_object('currency', 'eur', 'rate_date', d9, 'rate', 49),
    jsonb_build_object('currency', 'EUR', 'rate_date', today, 'rate', 50),
    jsonb_build_object('currency', 'UAH', 'rate_date', today, 'rate', 1),
    jsonb_build_object('currency', 'EUR', 'rate_date', today - 1, 'rate', -5)));
  SELECT count(*) INTO n FROM fx_rates;
  IF n <> 3 THEN RAISE EXCEPTION 'ПРОВАЛ (5): мало записатись 3 курси (гривню й відʼємний відкинуто), є %', n; END IF;
  SELECT count(*) INTO n FROM fx_rates_needed() WHERE currency = 'EUR' AND day IN (d9, today);
  IF n <> 0 THEN RAISE EXCEPTION 'ПРОВАЛ (5): після запису курсів їх усе ще «бракує» (%)', n; END IF;
  RAISE NOTICE '✅ (5) бракує дня оплати й сьогодні; після запису — ні; клієнт цих функцій не кличе';

  PERFORM pg_temp.expect('mgrA', '(1) курс на день', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', d9), '49');
  PERFORM pg_temp.expect('mgrA', '(1) між днями — попередній', format('SELECT fx_rate_at({hubA}, ''eur'', %L)::text', today - 3), '49');
  PERFORM pg_temp.expect('mgrA', '(1) до першого відомого — найперший', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', today - 60), '48');
  PERFORM pg_temp.expect('mgrA', '(1) сьогодні', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', today), '50');
  RAISE NOTICE '✅ (1) курс дня: останній відомий не пізніше дня; до першого — найперший; гривня = 1';

  -- (4) дохід у гривні: 600 + 14×49 (оплата 9 днів тому) + 14×50 (сьогодні) = 1986
  r := (pg_temp.must('mgrA', '(4) підсумки з курсом', 'SELECT finances_period_totals(now() - interval ''30 days'', NULL)::text'))::jsonb;
  IF (r->>'paid_income_base')::numeric <> 1986 OR (r->>'fx_missing')::int <> 0
     OR (r->>'paid_income')::numeric <> 628 OR (r->'income_by_currency'->>'EUR')::numeric <> 28
     OR (r->'income_by_currency'->>'UAH')::numeric <> 600 OR r->>'base_currency' <> 'UAH' THEN
    RAISE EXCEPTION 'ПРОВАЛ (4): очікували base 1986 (600 + 14×49 + 14×50), старі поля як були — отримали %', r;
  END IF;
  RAISE NOTICE '✅ (4) дохід школи в гривні = 600 + 14 € × 49 + 14 € × 50 = 1 986; старі поля не змінились';

  -- (2) свій курс школи А — з сьогодні
  r := (pg_temp.must('mgrA', '(2) свій курс', 'SELECT set_my_hub_fx_rate(''eur'', 52.5)::text'))::jsonb;
  IF NOT (r->'currencies') ? 'EUR' OR jsonb_array_length(r->'overrides') <> 1 OR jsonb_array_length(r->'nbu') <> 3 THEN
    RAISE EXCEPTION 'ПРОВАЛ (2): my_hub_fx мала віддати валюту EUR, 1 свій курс і 3 курси НБУ — %', r;
  END IF;
  PERFORM pg_temp.expect('mgrA', '(2) сьогодні — свій', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', today), '52.5000');
  PERFORM pg_temp.expect('mgrA', '(2) раніше — НБУ', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', d9), '49');
  PERFORM pg_temp.expect('mgrB', '(2) школу Б не зачепило', format('SELECT fx_rate_at({hubB}, ''EUR'', %L)::text', today), '50');
  r := (pg_temp.must('mgrA', '(2) підсумки зі своїм курсом', 'SELECT finances_period_totals(now() - interval ''30 days'', NULL)::text'))::jsonb;
  IF (r->>'paid_income_base')::numeric <> 2021 THEN
    RAISE EXCEPTION 'ПРОВАЛ (2): зі своїм курсом очікували 600 + 14×49 + 14×52.5 = 2021, отримали %', r->>'paid_income_base';
  END IF;
  r := (pg_temp.must('mgrB', '(2) школа Б', 'SELECT finances_period_totals(now() - interval ''30 days'', NULL)::text'))::jsonb;
  IF (r->>'paid_income_base')::numeric <> 1986 THEN
    RAISE EXCEPTION 'ПРОВАЛ (2): школа Б мала лишитись на курсі НБУ (1986), отримали %', r->>'paid_income_base';
  END IF;
  -- єдиний курс, старший за вікно, клієнт теж мусить отримати (база на нього спирається)
  PERFORM fx_rates_upsert(jsonb_build_array(
    jsonb_build_object('currency', 'EUR', 'rate_date', today - 700, 'rate', 40),
    jsonb_build_object('currency', 'EUR', 'rate_date', today - 600, 'rate', 41)));
  PERFORM pg_temp.expect('mgrA', '(2) до клієнта їде й останній курс перед вікном', 'SELECT jsonb_array_length(my_hub_fx()->''nbu'')::text', '4');
  PERFORM pg_temp.expect('mgrA', '(2) і це саме останній перед вікном', format('SELECT (my_hub_fx()->''nbu''->0->>''rate_date'')', ''), (today - 600)::text);
  -- повернутись до НБУ: той самий день → запис стає «НБУ з сьогодні»
  PERFORM pg_temp.must('mgrA', '(2) назад до НБУ', 'SELECT set_my_hub_fx_rate(''EUR'', NULL)::text');
  PERFORM pg_temp.expect('mgrA', '(2) знову НБУ', format('SELECT fx_rate_at({hubA}, ''EUR'', %L)::text', today), '50');
  PERFORM pg_temp.expect('mgrB', '(2) «до НБУ» без свого курсу нічого не пише', 'SELECT jsonb_array_length(set_my_hub_fx_rate(''EUR'', NULL)->''overrides'')::text', '0');
  RAISE NOTICE '✅ (2) свій курс діє з дня, коли поставлений; раніші оплати — за НБУ; чужу школу не зачіпає; «до НБУ» повертає';

  -- (3) хто не може
  PERFORM pg_temp.denied('tA', '(3) репетитор школи не ставить курс', 'SELECT set_my_hub_fx_rate(''EUR'', 10)::text');
  PERFORM pg_temp.expect('tA', '(3) репетитор школи не читає курси школи', 'SELECT coalesce(my_hub_fx()::text, ''∅'')', '∅');
  PERFORM pg_temp.denied('mgrA', '(3) курс не тієї валюти', 'SELECT set_my_hub_fx_rate(''UAH'', 1)::text');
  PERFORM pg_temp.denied('mgrA', '(3) курс поза межами', 'SELECT set_my_hub_fx_rate(''EUR'', 0)::text');
  PERFORM pg_temp.denied('mgrB', '(3) напряму в таблицю своїх курсів', 'INSERT INTO hub_fx_rates (hub_id, currency, valid_from, rate) VALUES ({hubA}, ''EUR'', current_date, 1) RETURNING id');
  PERFORM pg_temp.denied('mgrA', '(3) напряму в таблицю курсів НБУ', 'INSERT INTO fx_rates (currency, rate_date, rate) VALUES (''EUR'', current_date - 100, 1) RETURNING rate');
  PERFORM pg_temp.denied('mgrA', '(3) читання таблиці своїх курсів напряму', 'SELECT count(*) FROM hub_fx_rates');
  SELECT count(*) INTO n FROM hub_fx_rates WHERE hub_id = pg_temp.id('hubB');
  IF n <> 0 THEN RAISE EXCEPTION 'ПРОВАЛ (3): у школи Б зʼявились свої курси (%)', n; END IF;
  -- суперадмін у лінзі «всі школи»: уроки кількох шкіл, у кожної може бути свій курс —
  -- одна таблиця курсів на такий екран не їде (клієнт лишає суми по валютах)
  INSERT INTO platform_admins (user_id, view_mode) VALUES (pg_temp.id('mgrA'), 'all')
    ON CONFLICT (user_id) DO UPDATE SET view_mode = 'all';
  PERFORM pg_temp.expect('mgrA', '(3) лінза «всі школи» — таблиці курсів немає', 'SELECT coalesce(my_hub_fx()::text, ''∅'')', '∅');
  UPDATE platform_admins SET view_mode = 'own' WHERE user_id = pg_temp.id('mgrA');
  PERFORM pg_temp.expect('mgrA', '(3) лінза «своя школа» — курси є', 'SELECT (my_hub_fx() IS NOT NULL)::text', 'true');
  DELETE FROM platform_admins WHERE user_id = pg_temp.id('mgrA');
  RAISE NOTICE '✅ (3) курс ставить лише менеджер своєї школи; таблиці курсів клієнтам закриті; лінза «всі школи» — без однієї таблиці курсів';
END $$;

ROLLBACK;
