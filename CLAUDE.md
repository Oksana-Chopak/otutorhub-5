# oTutorHub — Project Context for Claude

## Project
- **Repo**: `Oksana-Chopak/otutorhub-5`
- **Prod**: `otutorhub.com`
- **Stack**: React + TypeScript + Tailwind + shadcn/ui + Supabase + i18next
- **Supabase project**: `kficbcjqcbhqhjimxfed`
- **Code generator**: Lovable (publishes to `main` branch)
- **Roles**: manager / tutor (hub) / tutor (independent) / student

> **START HERE → [`HANDOFF.md`](./HANDOFF.md)** — стан проєкту, шість пасток репозиторію,
> обовʼязковий ланцюг воріт, що вже закрито і що лишилось (з файлами й рядками).
> Читай його ДО першої правки. Цей файл (CLAUDE.md) — довідник по механіці; HANDOFF.md —
> що робити і чого не робити.

## Pre-release security/quality audit (2026-06-19) — fixes shipped, MUST be applied
Deep audit (37 agents) found 20 confirmed issues; all fixed in the repo. **Nothing is live
until Lovable applies/deploys it** (see Deploy model). Apply these in order:
- **DB migrations (ask Lovable to apply, in this order):** `20260621000000` (P0 isolation:
  managers↔independent), `20260622000000` (referral farming + notification spoofing/
  phishing), `20260623000000` (LOW: reward insert, definer read guards). Each is
  timestamped strictly above prior applied (ordering trap).
- **Edge functions (ask Lovable to redeploy):** `revenuecat-webhook` (tutor_id filter +
  subscription_until + referral bonus), `landing-find-tutor-quiz` (rate limit).
- **Frontend (ships via Publish):** `public/sw.js` (same-origin link), DashboardPage /
  PendingPaymentsCard / useStudentRewards / StudentProfilePage / chart i18n.
- **Verify after apply:** manager anon-key probe → `lessons?source=eq.independent` &
  `student_rates?source=eq.independent` return 0 rows (P0). Re-run the Lovable scan.
- **Known repo quirk (verified NO live gap):** duplicate migration VERSIONS exist —
  `20260617000000` (cancellation_rules + fix_ghost_role_carry) and `20260617000001`
  (student_tutor_notes + tutor_delete_student). Supabase records one version, so one of
  each pair was skipped, BUT: cancellation cols are live; merge_pending_profile is
  superseded by `20260617175401`; tutor_delete hardened by `20260617100003`; tutor_notes
  since dropped. Do NOT re-run the old files (would revert merge_pending_profile). Never
  reuse a timestamp — always unique + above latest.

## Critical Rules

### Git workflow
- Lovable publishes to `main` after every Publish — always `git pull` before editing
- After every commit: `npm run typecheck && npm run test && npm run build && node scripts/check-i18n.mjs && node scripts/check-ux.mjs`
- ⚠️ **NEVER use bare `npx tsc --noEmit` as the gate** (fixed 2026-09-01). The root
  `tsconfig.json` has `"files": []` and only `references`, so that command typechecks
  NOTHING and always prints 0 errors. `npm run build` is `vite build` — esbuild strips
  types without checking them. Together they let two `useEscapeKey` calls with no import
  reach `main`: the independent tutor's dashboard and the whole onboarding crashed into
  ErrorBoundary while every gate was green. Use `npm run typecheck`
  (`tsc -p tsconfig.app.json --noEmit`); it is also locked by
  `src/test/typecheck-gate.test.ts` so the suite fails if src stops compiling.
- Only push if ALL checks are green
- ⚠️ `npm run build` IS a required gate (added 2026-07-07 after a JSX-comment-after-`: (`
  in GroupsPage broke the store build but passed tsc+vitest — vitest only transforms
  files a test imports, and tsc's parser tolerated it; esbuild/vite did not. A
  `{/* */}` JSX comment is INVALID immediately after `? (` / `: (` in a ternary — it
  must be a `//` JS comment there. Always run the real build before pushing UI edits.
- After push — verify each changed page via Chrome extension before reporting done

### Deploy model — READ THIS (it has bitten the release twice)
Three independent channels — pushing to `main` does NOT deploy all of them:
- **Frontend code** (pages, components, hooks) → Lovable **Publish** ships it. Also visible in Lovable Preview immediately on git push, no Publish needed.
- **DB migrations** (`supabase/migrations/*.sql`) → NOT applied by Publish or by an external git push. They must be applied via Supabase (Dashboard SQL Editor, or ask Lovable chat to apply them). A migration sitting in the repo is NOT in prod until applied.
- **Edge functions** (`supabase/functions/*`) → same: NOT deployed by Publish/git push. Must be deployed via Supabase, AND must be listed in `supabase/config.toml` or they are skipped entirely.
- Verification trick: if a table/function/column shows up in `src/integrations/supabase/types.ts`, it IS in the live DB (Lovable regenerates types from the live DB after applying). If it's only in a migration file, it's NOT live yet.
- The old migrations/functions are in prod because they were originally run through the Lovable/Supabase pipeline — not because an external push applied them.

### FINANCE INVARIANTS — INVIOLABLE (added 01.08 after margin-zeroing bug)
- Hub margin (student_price − tutor_payout) is sacred. student_price and
  tutor_payout are INDEPENDENT values from INDEPENDENT sources
  (student_rates.price_per_lesson vs tutor_subject_rates/tutor_details rate).
- NEVER prefill/default one from the other in any UI or SQL. The PeoplePage
  add-subject prefill did exactly that and silently zeroed margins on prod.
- DISPLAY: money fields NEVER substitute for each other. If tutor_payout wasn't
  loaded, the payout row is NOT rendered — absent data renders as absent, never
  as the other field (the `tutor_payout ?? student_price` fallback showed
  'payout = student payment' to admins for weeks while the data was intact).
- WALLET: any credit into student_wallet_transactions AUTO-SETTLES the pair's
  unpaid lessons (trg_wallet_settle_after_credit). Prepayments never sit idle.
- RATES: saving a tutor's rate ALWAYS backfills their existing unpaid hub
  lessons (backfill_tutor_payouts_for_tutor) — both PeoplePage AND Assign flows.
- TUTOR RATE = ONE FORM (21.09, розрив у флоу, власниця): `TutorRateDialog` —
  єдина форма ставки репетитора. Вона САМА читає `tutor_details.subjects ∪
  tutor_subject_rates` (ставки поза subjects не губляться), додає предмет
  уроку, з якого прийшли (`presetSubject`), і після запису ЗАВЖДИ кличе
  backfill. Входи: олівець у «Людях», рядок-дія «Ставку не задано → Задати
  ставку» на картці уроку (`LessonCard.onSetRate`, менеджер, хабовий урок,
  `tutor_payout` 0/NULL) і в деталях уроку, кнопка «⚙️ Ставка» з дайджесту
  (`/people?open=<tutor>&rate=1&subject=…`). Другої копії форми (як стара
  інлайн у PeoplePage) бути не може — стереже `tutor-rate-action.test.tsx`.
- PAYOUT SELFHEAL (13.09, «пропала ставка у Петра Городного — всі нулі»): виплата
  на хабовому уроці НЕ лишається NULL/0, поки в репетитора є ставка. Єдиний вибір
  ставки — `pick_tutor_payout(tutor, subject)` (предмет без регістру → профіль →
  єдина ставка); `trg_lesson_details_autofill` спрацьовує на INSERT **і** на
  UPDATE OF tutor_payout (міграція `20260913200000`). Клієнт НІКОЛИ не пише
  «0, бо не знаю» у student_price/tutor_payout — суму пише людина або база
  (SchedulePage копія: поле йде в патч лише коли > 0). Стереже
  `payout-selfheal.test.ts`. Симптом класу: уроки після певної дати з порожньою
  виплатою при живих ставках.
  ⚠️ ПОРЯДОК ТРИГЕРІВ (24.09, «Самолюк — ставку не задано»): Postgres виконує
  кілька BEFORE-тригерів одної події ЗА АБЕТКОЮ ІМЕНІ. `trg_protect_lesson_
  details_payout_insert` (20.06: не-менеджер не вписує виплату сам → NULL) біг
  ПІСЛЯ `trg_lesson_details_autofill` і стирав щойно підставлену ставку — тому
  кожен урок, який репетитор ставив САМ, народжувався без виплати, а уроки від
  менеджера були в порядку. Тепер захист — `trg_00_protect_…` (стоїть першим) і
  лишає статус `'unpaid'`, не NULL (міграція `20260924160000`). Правило: новий
  BEFORE-тригер на `lesson_details` — спершу подивись, ПІСЛЯ кого він стане за
  абеткою. Стереже сценарій `60-payout-when-tutor-creates-lesson.sql`, який
  створює урок під ролью `authenticated` з JWT репетитора — сценарій, що біжить
  як postgres (`auth.uid()` = NULL), цього класу НЕ бачить.
- MANUAL PAID: marking a lesson paid by hand NEVER bypasses the wallet — if the
  pair holds prepaid credit and the lesson has no wallet history, the credit is
  charged automatically (trg_wallet_charge_on_manual_paid). Phantom balances
  (paid lessons + untouched credit) are structurally impossible.
- SUBJECTS are canonicalized AT WRITE TIME (trg_subject_canon on lessons,
  student_rates, tutor_subject_rates + subject_canon registry): casing/spacing
  variants of the same subject cannot exist, so string-matched pricing never
  misses on formatting. Distinct wordings remain distinct subjects by design.
- FORMS, стан 14.11 (друга хвиля, того ж дня): **канон полів і оболонка форми — спільні
  компоненти**, а не розміри, які кожна форма пише заново (саме так старі й нові розʼїхались):
  `src/components/form/canon.tsx` (`FieldLabel` 14/800 · `FIELD_CLASS` / `AREA_CLASS` — поле 48px,
  текст 16px, рамка 1.5px, кут 13 · `NativeSelect` — рідний вибір телефона · `ChoiceChips` — вибір
  кнопками 44px) і `src/components/form/FormSheet.tsx` (`FormSheet` — аркуш знизу / вікно по центру
  з ручкою, заголовком, хрестиком 44px і підвалом; `SheetButton` primary / secondary / danger, 50px).
  Переведено: фільтри розкладу, копія уроку, доступні години (обидва діалоги й вибір репетитора),
  запит учня на скасування / інший час, розгляд запиту репетитором, «Керуєте школою?», заявка на
  Pro, новий чат, контакти у профілі, фільтри «Фінансів» і «Людей», експорт; грошові — ставка
  репетитора, «Застосувати нову ціну», графік виплат (лише вигляд, запис без змін).
  **Нова форма = `FormSheet` + поля з канону; Radix `Select` у робочих екранах заборонений**
  (лишився тільки на службових сторінках суперадміна) — стереже `form-canon.test.ts`.
  `DateTimeField` — тих самих розмірів (48px, кут 13). Не переведено: анкета пошуку репетитора
  `FindTutorDialog` (вшиті світлі кольори — у темній темі не перевірена), `MyStudents` (форма
  учня самостійного), `WalletDialog`, `InviteLinkDialog`, форми адмінки.
- ТЕМНА ТЕМА, пастка 14.11: `background: on ? tealL : "#fff"` поруч із текстом із токена — у
  темній темі світлий напис на білому (необрані кнопки графіка виплат, днів, груп, домашка
  учня, поле у фокусі). Фон під текст із токена — лише `var(--ds-surface)` / `--ds-surface2`.
  Білий напис на бірюзовій заливці — 2.3:1; на бірюзі напис темний (`#0f0f1a`). Обидва —
  ратчети у `form-canon.test.ts`.
- FORMS GENERATION MAP (CORRECTED 20.08 — the earlier 58px-marker heuristic
  misclassified two NEW forms as old): NEW = QuickLessonDialog(3 variants),
  LessonDetailsDialog, OnboardingFlowB, RecordPaymentSheet, QuickAddStudent-
  Dialog. Remaining OLD on daily paths: People add-sheets (manager),
  MyStudents create/edit dialog (independent) — next commit; then student
  booking branch, group-create, SLA/TCRC wrappers, Wallet, Availability.
- OLD MAP (superseded): NEW 58px style = QuickLessonDialog
  (3 variants) + LessonDetailsDialog + OnboardingFlowB; EVERYTHING ELSE is old
  gen. Redesign waves in docs/UI-MERGE-PLAN.md; wave 2 = RecordPaymentSheet
  (FIRST commit of next session, fresh context — money form is never restyled
  at the tail of a long session).
- UI CANON — ONE component per concept (tripwires №8-№11): date/time =
  DateTimeField/DateField/TimeField; **lesson create = QuickLessonDialog ONLY**
  (рішення власниці 11.09) + OnboardingFlowB (перший урок) + lib/groupLessons.
  Стара інлайн-форма Schedule БІЛЬШЕ НЕ створює уроків із жодного шляху —
  ані сітка, ані FAB, ані порожній стан, ані `?create=1`; вона лишилась ЛИШЕ
  під «Копіювати» (переносить ставки й статуси). Посилання «Відкрити повний
  редактор» видалено разом із пропом `onWantFullForm`. Менеджер користується
  QuickLessonDialog у variant="manager" (свій вибір репетитора); кнопка
  «Додати учня» там веде в «Люди», бо `add_or_link_independent_student`
  завела б НЕЗАЛЕЖНОГО учня під менеджером, чого хабова модель не допускає.
  Стереже `carried-over-import.test.ts` → «урок створюється ТІЛЬКИ новою формою»; lesson view/edit
  = LessonDetailsDialog; payment = RecordPaymentSheet; student create =
  QuickAddStudentDialog (tutor) + People form (manager; StudentUpsertDialog =
  етап 2 плану); subjects = SubjectSelect/SubjectMultiSelect; lesson status =
  lib/lessonActions only; NotificationBell = AppLayout only. Нові поверхні
  ЗОБОВʼЯЗАНІ реюзати канон — паралельна копія = помилка збірки.
- LOCKFILE is COMMITTED IN SYNC on public npmjs URLs (root cause of the
  months-red CI: Lovable adds @lovable.dev/* to package.json without touching
  the lock → strict `npm ci` dies with EUSAGE everywhere). The old
  'checkout package-lock before commit' rule is RETIRED; after Lovable bumps
  package.json, re-sync the lock (`npm install`) and commit it.
- GATE CHAIN = `npm run gates` (scripts/gates.mjs, 22.09) — той самий список у CI. Окремі
  команди з нього (typecheck, eslint, vitest, build, check-*, playwright --list, esbuild усіх
  edge, db-replay) можна ганяти й поодинці (`--only=…`), але «зелено» = gates.mjs зелений.
- SCHEMA GATE (13.09): кожен `.from("t").select("…")` і `.rpc("fn")` у src/ і
  supabase/functions/ звіряється з `types.ts` скриптом `check-db-select.mjs`
  (+ `db-select-gate.test.ts` у vitest). Причина: чотири «полагодив одне —
  зламав повʼязане» були колонками, яких у базі нема (`lesson_details.currency`,
  `lessons.location`, `tutor_workspace_settings.user_id`, `lesson_participants.status`):
  PostgREST відповідає 400 на ВЕСЬ запит, екран мовчки порожніє. Колонка, яку
  ти «памʼятаєш», не існує, поки її нема в `types.ts`.
- GRANT GATE (27.10): колонка, яка ІСНУЄ в `types.ts`, ще не означає, що її
  МОЖНА прочитати. `StudentMaterials.tsx` читав `lesson_details.student_price`,
  а міграція `20260715000000` відкликала табличний SELECT і повернула назад усі
  колонки, КРІМ трьох грошових — Postgres відмовляє у ВСЬОМУ запиті (42501), і
  картка учня пів місяця віддавала «Не вдалося завантажити матеріали» КОЖНІЙ
  ролі, не лише учню. `types.ts` прав не показує, тож із файлів цей клас не
  перевіряється взагалі: права звіряються на ПРОГНАНІЙ базі —
  `scripts/db-replay/check-grants.mjs` питає `has_column_privilege` для тієї
  ролі, під якою код справді побіжить (`src/**` → `authenticated`,
  `supabase/functions/**` → `service_role`). Парсер при цьому один:
  `check-db-select.mjs --emit-json` віддає ті самі пари.
  **Гроші учня в клієнті беруться ЛИШЕ з `lessons_visible`** — вʼю сама вирішує,
  кому їх видно (менеджер школи · сам учень · незалежна репетиторка на своєму
  уроці), а хабовій віддає NULL. Правило грошей живе в базі, не в клієнті.
- EDGE READS PAGE (22.09): PostgREST віддає не більше max_rows (~1000) рядків
  БЕЗ помилки. Будь-який запит edge-функції «по всій платформі» (дайджести,
  нагадування, звіти) — лише через `_shared/fetchAll.ts` → `fetchAllRows` з
  `.order("id")` і `.range(a, b)`. Збій читання грошей НІКОЛИ не перетворюється
  на «✅ Всі оплати закриті» / «Сьогодні вільний день» — лише на чесний рядок
  «не вдалося перевірити». Стереже `fetch-all.test.ts`.
- PUSH DELETE RULE (22.09, скан Lovable): `send-push` видаляє веб-підписку ЛИШЕ
  на 404/410, нативний токен — ЛИШЕ на `UNREGISTERED`. 401/403, 5xx, тайм-аут —
  лишаємо (401/403 може бути нашою помилкою ключа, і тоді стерлись би підписки
  всім). Підписку зі СТАРИМ VAPID-ключем лікує сам браузер при відкритті
  застосунку: `healPushSubscription` (AppLayout). Стереже `push-self-heal.test.ts`.
- REMINDER LOG KEY (22.09): унікальний ключ `lesson_payment_reminders` =
  `(lesson_id, student_id, reminder_kind, channel)` (міграція 20260915100000).
  Кожен `onConflict` для цієї таблиці — ДОСЛІВНО цей набір; старий (без учня)
  Postgres відхиляє 42P10, і з 16.09 до 22.09 ручні нагадування так і не
  писались у лог. Історія про борг читається від НАЙСТАРІШОГО боргу, не
  фіксованим вікном (стеля «4 рази» інакше забувається).
- EDGE BUILD PROBE (22.09): стара й нова версія edge-функції ззовні відповідали
  однаково, тож «передеплой зроблено?» не перевірявся без власниці. Тепер функція
  пакета першим рядком обробника відповідає на `GET …/functions/v1/<fn>?version`
  міткою `{fn, build}` із `_shared/build.ts` (без даних, до перевірки доступу).
  Мітка — авто-штамп вмісту функцій (`_shared/version.ts`, `npm run stamp`;
  ворота `stamp-edge` падають без перештампування) — НЕ ручне число. Функція
  `version` віддає той самий штамп за весь пакет. Фронтенд несе хеш джерел у
  `/version.json` (Publish одразу після пушу може викласти СТАРУ збірку, якщо
  Lovable ще не підтягнув коміт — 22.09 так і сталось). Обидва штампи звіряє
  з репо робот `tests/prod` у CI після кожного пушу і щоранку, і пише власниці в
  Telegram, що саме застаріло. Стережуть `edge-build-probe.test.ts`, `guardian.test.ts`.
  Функції з `verify_jwt = true` у `config.toml` шлюз відкидає без JWT (401) ще до
  нашого коду — робот пробує їх з публічним anon-ключем (бере з секрету
  `PROD_SUPABASE_ANON_KEY` або з самої збірки сайту); без ключа це «не перевірити»,
  а НЕ «застаріло» (хибна тривога 23.09 про `remind-payment`). Збій на проді при
  зелених воротах — 🟠, не 🔴; у повідомленні є адреса, екран і збійні запити.
- RATE FORM SAFE SAVE (22.09): якщо `TutorRateDialog` не прочитав чинні ставки,
  зберігає ЛИШЕ введені суми — не перезаписує `tutor_details.subjects` і нічого
  не видаляє з `tutor_subject_rates` (видаляти невидиме не можна).
- GATES check EXIT CODES, never grep-presence (`cmd; [ $? -eq 0 ]`): три
  червоні пуші сталися, бо пайпи ковтали фейли.
- FS-GHOST: пісочниця інколи губить записи файлів — після КОЖНОГО write
  перечитувати файл і звіряти маркер перед батареєю/комітом.
- DEBT DEFINITION is SINGLE: isStudentDebtLesson / isPayoutDueLesson in
  src/lib/financials.ts. Every channel (Finances card, debts tab, telegram
  digest, any future report) MIRRORS them verbatim. Debt is PERIOD-LESS —
  month filters shape turnover views, never receivables.
- PROCESS (переписано 03.09): DB fixes reach prod ONLY via the owner pasting
  SQL into Lovable chat. Стан бази для БУДЬ-ЯКОГО агента — `docs/PROD-DB-SYNC.md`
  + `node scripts/check-db-sync.mjs` (водяний знак = останній хеш-файл Lovable;
  `LIVE-MARKER` звіряється з `types.ts`, живим дзеркалом схеми). Кожна нова
  міграція: таймстемп вище водяного знаку, ідемпотентна, з `LIVE-MARKER`,
  рядок у журналі. SQL власниці — у чат цілком, ніколи «скопіюй з репо».
  «Done» лише після `✅ live` у скрипті. (Старий `outputs/PROD-DB-SYNC.sql`
  ніколи не існував у репо — рядок був фантомом.)
  **Доказ змістом (06.10):** після вставки Lovable пише той самий SQL своїм хеш-файлом, і
  `check-db-sync` доводить міграцію нижче знаку постатейно (`scripts/db-replay/
  sql-statements.mjs`) — main більше не червоніє через відсталий журнал (02.10), а
  розбіжність хоч в одному statement називається поіменно. Тому паста для власниці несе
  ті самі statements, що й файл у репо: коментарі скорочувати можна, SQL — ні.
- Money math lives in pure libs (src/lib/financials*, src/lib/hubPricing.ts)
  and is locked by tests (financials.test.ts, lesson-financials-matrix.test.ts,
  hub-pricing-invariants.test.ts — includes a SOURCE tripwire against the
  prefill pattern). Tests green = release gate; changing money logic requires
  updating the business model here first, consciously.

### ВАЛЮТА: гроші учня — у валюті ПАРИ, виплата — у валюті ШКОЛИ (21.11, скарга власниці) — INVIOLABLE
«Мені в Telegram приходять борги від нової учениці 28 гривень, тоді як вона оплачує 14 євро за урок.»
У школі, де всі платили в гривні, зʼявилась учениця з ціною в євро — і поїхало все, що складало
гроші в одне число або дописувало «₴»: ранковий, тижневий і вечірній дайджести, нагадування про
оплату з кнопки (текст ішов батькам), лист-нагадування, штраф за скасування; у застосунку —
«Учні винні 28 ₴», «Прибуток 14 ₴», «Очікувані платежі 964 ₴», виплата репетиторці «€300».
- **Валюта уроку = валюта чинної ціни пари** (`student_rates.currency`; кілька цін — та, що на предмет
  уроку, інакше найновіша; учасник групи — валюта його рядка; нічого — UAH). Це правило вʼю
  `lessons_visible`; на сервері його дзеркалить `_shared/money.ts` → `loadCurrencies` / `pickCurrency`.
- **Виплата репетиторові школи — у валюті ШКОЛИ**, не учня: ставка виплати в базі — число без валюти.
  `PAYOUT_CURRENCY` (`src/lib/currency.ts` і `_shared/money.ts`, сьогодні UAH; тест звіряє, що вони
  однакові). Правило 27.09 «валюта виплати = валюта пари» було хибним для школи й скасоване.
  Коли зʼявиться школа з виплатами не в гривні — це колонка на `hubs`, а не валюта пари.
- **Різні валюти в одне число не складаються.** Сервер: `Money` (`text()` → «1 200 ₴ + 28 €»).
  Клієнт: `sumByCurrency` + `fmtCurList`; прибуток школи — `profitByCurrency` (виплати віднімаються
  лише від валюти школи: «7 600 ₴ + 28 €»). Одне число для змішаних валют можливе лише з курсом
  (з 28.11 він є — див. «КУРС ШКОЛИ» нижче); без курсу валюти лишаються окремо.
- **Жодного вшитого знака валюти в серверних функціях** — лише через `money()` / `Money`; ворота
  `check-currency` тепер дивляться і в `supabase/functions` (виняток — ціна підписки Pro, вона в
  гривні). Нагадування про оплату визначає валюту в самому ядрі (`sendPaymentReminder`), а не
  чекає її від того, хто кличе; не прочитало — суму не показує.
- **Аналітика школи, що порівнює оплату з виплатою** (націнка, «Маржа по репетиторах», тренд і
  тижнева динаміка прибутку у «Фінансах»), рахує лише уроки у валюті школи (`schoolCurBillable`):
  урок «14 € − 300 ₴» давав «маржа −2042 %». Уроки в іншій валюті туди не входять, і екран каже це
  словами (`finances.analyticsForeignNote`). Одне число з різних валют — лише з курсом.
- **Нагадування за розкладом** (`payment-reminders`) бере валюту тим самим каноном (`pickCurrency`:
  чинна ціна, спершу на предмет уроку; учасник групи — валюта його рядка), борг пари складає в
  `Money`; валюти не прочитались — число без знака, а не вигадана гривня.
- **КУРС ШКОЛИ (28.11, рішення власниці «А»: офіційний курс НБУ сам, з правом поставити свій).**
  Скарга: «коли школа отримує оплату в євро, а виплати йдуть у гривні, логіка не продумана» —
  «Дохід 12 000 ₴ + €28» не відповідає на питання «скільки заробила школа». Бізнес-правило:
  · учень бачить і платить ЛИШЕ у своїй валюті — борг «28 €», нагадування, сторінка оплати
    ніколи не перераховуються;
  · школа веде облік у валюті виплат (`PAYOUT_CURRENCY`): оплата в іншій валюті перераховується
    за курсом НА ДЕНЬ ОПЛАТИ (ще не оплачено — на день уроку, не пізніше сьогодні). Курс дня не
    змінюється, тож минулі місяці не «пливуть» і курс на оплаті зберігати не треба;
  · курс — офіційний НБУ (`fx_rates`, щодня дочитує edge `fx-rates-sync`: `fx_rates_needed` →
    НБУ → `fx_rates_upsert`); свій курс школи (`hub_fx_rates`, `set_my_hub_fx_rate`) діє з дня,
    коли поставлений, запис без числа повертає до НБУ з того дня;
  · ОДНА функція вибору — `fx_rate_at(школа, валюта, день)` (міграція `20261128120000`); клієнт
    дзеркалить її в `src/lib/fx.ts` (`FxTable.rateAt`, `fxDayOf`, `paidIncomeInBase`), день — у UTC
    з обох боків. Нове місце, що рахує «гроші школи одним числом», — лише через них;
  · курсу немає (НБУ ще не дочитався) → число НЕ вигадується: картки лишаються по валютах, урок
    не входить в аналітику, екран каже це словами (`fx_missing`, `finances.fxLineNone`).
  Де діє: «Фінанси» менеджера (дохід і прибуток одним числом — лише коли курс є на КОЖНУ оплату;
  смужка «1 € = 49,00 ₴ · курс НБУ / свій курс» з «Змінити курс» → `FxRateSheet`; аналітика рахує
  уроки в € перерахованими), «Мій день» менеджера (прибуток), `finances_period_totals`
  (`paid_income_base`, `fx_missing`; старі поля не змінено). Де НЕ діє свідомо: самостійний
  репетитор (у нього немає виплат — суми по валютах), дайджести й нагадування в Telegram (суми у
  валюті пари, як 21.11), суперадмін у лінзі «всі школи» (у кожної школи може бути свій курс — `my_hub_fx()` у цій лінзі нічого не віддає, суми лишаються по валютах).
  Таблиці курсів клієнтам закриті — читання лише через `my_hub_fx()` (менеджер своєї школи).
  Вихідний і свято: на сам день НБУ може не віддати рядка — `fx-rates-sync` питає до тижня назад
  (`nbuDaysBack`) і записує знайдений курс на ПОТРІБНИЙ день; валюту, якої в НБУ немає взагалі,
  у цьому запуску більше не питає. Звірка «база ↔ екран»: розбіжність ЛИШЕ в перерахованому доході
  спершу перечитує курси (`fxRetryRef` — курс дня міг приїхати, поки екран був відкритий) і лише
  потім стає тривогою.
  Стережуть: сценарій `84-fx-rates.sql`, `src/test/fx.test.ts`, крок 2в у `currency-walk.mjs`.
- **Звірка «база ↔ екран» у «Фінансах» порівнює ТЕ САМЕ з ТИМ САМИМ (28.11, скарга власниці
  «⚠️ Підсумки розійшлись»).** Було `|база − масив| > 1` на кожен рендер — дві хибні тривоги:
  (1) позначив оплату → екран змінився одразу (так і має бути), число з бази ще старе → банер на
  КОЖНУ оплату; (2) період «Все»: база рахувала весь час, екран читає останній рік → банер
  назавжди, щойно школі виповнюється рік. Тепер: знімок числа екрана на момент читання бази
  (`arrTotalsRef` → `snap`); уроки змінились, поки база відповідала, — звірки немає (`null`), не
  тривога; період, ширший за вікно екрана, звіряється другим читанням за вікном екрана
  (`loadedFromMs` — одна межа для читання уроків, дочитування старих боргів і звірки). Справжня
  розбіжність показує обидва числа й період (`finances.totalsParityDetail`) — рядок, який можна
  переслати. Нове порівняння «база ↔ екран» на рендер, без знімка, — регресія.
  Заодно: борг школи перед репетитором — теж без періоду; невиплачена виплата за урок, старший
  за рік, дочитується тим самим запитом, що й старі борги учнів (раніше зникала з «Винні репетиторам»).
- Перевірка: `scripts/local-stack/currency-walk.mjs` (у CI після кожного пушу: учениця з ціною
  14 € у школі проходів — екрани менеджерки й репетиторки школи звіряються з базою),
  `src/test/server-money.test.ts`. Серверні функції на стенді не запускаються — тексти дайджестів
  перевірено тестами на їхню грошову частину, не живим повідомленням.

### ОБʼЄМ І НАВАНТАЖЕННЯ (17.11, запит власниці «три користувачі не мають зʼїдати кредити») — INVIOLABLE
Виміряно на стенді й на посіяній школі (12 репетиторів, 150 учнів, 4 320 уроків — посів
`scripts/local-stack/big-school.sql`). Прохід `scripts/local-stack/volume-walk.mjs` сіє її, відкриває
«Мій день», «Розклад», «Фінанси» й «Люди» менеджерки на телефоні і звіряє цифри на екрані з базою —
у CI після кожного пушу (`walks.yml`). Підсумок — у доці проєкту «Перша школа», §9.
- **API віддає не більше 1000 рядків за запит і мовчить про обрізане** (`.limit(2000)` → 1000).
  На школі зі 150 учнів «Мій день» казав «0 уроків сьогодні» (було 30), «Розклад» починався з
  уроків через два тижні, «Фінанси» писали «Учні винні 0 ₴» при 270 950 ₴ у базі. Правила:
  (1) список, що може перерости 1000 рядків, читається `readAllPages` (`src/lib/pagedRead.ts`):
  запит будується НАНОВО на кожну сторінку, порядок стабільний (`.order(…).order("id")`), стеля
  `cap` явна, `truncated` показується людині словами; (2) «сьогодні й найближче» читається
  ОКРЕМИМ запитом від початку дня за зростанням — його не можуть витіснити далекі уроки
  (Dashboard, Schedule); (3) `.limit(N)` з N > 1000 у робочих екранах заборонений — ратчет у
  `src/test/volume.test.ts`; (4) стенд обрізає так само, як прод (`db-max-rows = 1000` в
  `scripts/local-stack/up.sh`) — без цього обʼємні дефекти на ньому невидимі.
  Відома стеля, НЕ знята: «Люди» й довідники (`profiles`, `user_roles`, `student_rates`) читаються
  одним запитом — школа понад ~900 людей побачить не всіх. До такої школи — перевести на
  `readAllPages`.
- **Однакові запити оболонки летять один раз:** `coalesce(key, fn, ttlMs)` (`src/lib/coalesce.ts`);
  ключ ОБОВʼЯЗКОВО містить id людини; «Вийти» → `forgetCoalesced()` (в `purgeLocalCaches`). Хук,
  що стоїть у кількох місцях оболонки (меню, шапка, нижня навігація), без `coalesce` множить
  запит на кожне відкриття екрана (було 591 запит на 19 екранів, стало 470).
- **Фонових опитувань у клієнті немає** (0 запитів, поки екран просто відкритий) — так і лишати:
  свіже приходить через realtime або при поверненні на екран, не таймером.
- **Крон «кожні N хвилин» не будить edge-функцію наосліп.** `cron_due('<job>')` (міграція
  `20261117120000`) — дешева перевірка в базі перед запуском: `… WHERE public.cron_due('…')`.
  Умова НЕ вужча за вікно, яким функція сама відбирає роботу першим запитом; чотири рази на
  добу запуск іде без умов («серцебиття» для нічного нагляду). Новий крон частіше ніж раз на
  10 хвилин без `cron_due` не приймається — сценарій `81-quiet-crons.sql`. Було 864 запуски
  edge-функцій на добу, майже всі «робити нічого».
- **Сповіщення за розкладом ставить база (pg_cron), не GitHub.** Розклад GitHub спізнюється на
  6–8 годин: ранкові не надсилались узагалі, вечірні приходили о 01:53. Воркфлоу
  `cron-notifications.yml` лишився запасним і нічого не надсилає, якщо спізнився.
- **Definer-вʼю не рахує дорогу перевірку на кожну колонку.** `lessons_visible` викликала
  `is_hub_scoped(l.tutor_id)` 9 разів на рядок; тепер раз — `LEFT JOIN LATERAL (SELECT … AS ok
  OFFSET 0) hs` (2,46 с → 0,31 с на 1000 уроків). Перевипуск вʼю звіряється зі старим текстом
  побайтово для кожної ролі — сценарій `77-school-launch.sql` (13).
- **Справжні цифри кредитів бачить лише власниця:** Lovable → проєкт → More → Usage → Run credits.
  Із репо видно причини (крони, запити), а не рахунок. Роботи CI ганяють стенд на машинах GitHub
  і Lovable не чіпають; у прод ходить лише робот `tests/prod` (4 входи на пуш і щоранку).

### ПОСИЛАННЯ ЗЗОВНІ — лише шлях усередині застосунку (17.11, знайдено на стенді) — INVIOLABLE
- Сповіщення з посиланням `/\example.com` виводило людину на чужий сайт: браузер читає зворотну
  риску як пряму, а стара перевірка «починається з / і не з //» її пропускала. Сповіщення іншій
  людині може створити будь-хто з акаунтом — це готова дорога для підробленої сторінки входу.
- Єдина перевірка — `isSafeInternalPath` / `safeInternalPath` (`src/lib/safePath.ts`): дзвіночок,
  `?next=` на вході, памʼять «куди йшла», посилання з пушу в застосунку. Будь-який новий
  `navigate(<щось із бази чи з адреси>)` — лише через неї; власна копія умови — помилка
  (`safe-path.test.ts`).
- У базі те саме правило стоїть на самій таблиці: тригер `trg_notifications_safe_link`
  (небезпечне посилання стає порожнім, сповіщення лишається) — сценарій `82`.

### СЕКРЕТИ В РЕПОЗИТОРІЇ — репозиторій ПУБЛІЧНИЙ (17.11) — INVIOLABLE
- До 17.11 у публічному репо лежали: пароль живого рецензентського акаунта (`docs/APP-REVIEW-NOTES.md`),
  пароль трьох демо-учнів (скрипт і SQL посіву), пароль keystore (`docs/RUNBOOK.md`). З файлів
  прибрано, але в ІСТОРІЇ git вони лишаються — тому всі три вважаються розкритими: демо-учням
  пароль зроблено випадковим міграцією `20261117120000`; рецензентський акаунт і keystore міняє
  власниця.
- Жодного пароля, ключа чи токена у файлах репо — навіть «тимчасово», навіть у доках для себе.
  Облікові дані живуть у секретах GitHub / Lovable або у власниці. Стереже `no-secrets.test.ts`
  (рядок `Password:` / `Пароль:` зі значенням у `docs/`, літерал пароля у `scripts/`).

### НІЧНИЙ БЕКАП — кожна таблиця з рішенням (17.11)
- Список 05.09 мав 26 таблиць; до 17.11 у базі їх стало 83, і вся модель школи, посилання й
  заявки на оплату в копію не потрапляли — а бекап щоночі звітував «успішно». Тепер кожна таблиця
  з `types.ts` — або в `TABLES`, або в `NOT_BACKED_UP` з причиною (`backup-coverage.test.ts`).
- Сторінки читаються за первинним ключем (`ORDER_KEY`, типово `id`) — без порядку таблиця понад
  1000 рядків копіювалась би з дублями й дірками; кількість рядків звіряється з базою, розбіжність
  лягає у файл і в лічильник `tables_mismatched` нічного нагляду.
- **Відновлення репетирується в CI після кожного пушу** (`node scripts/backup-restore.mjs drill`,
  крок у `walks.yml`, на базі стенда зі школою, уроками й грошима): читання шляхом нічної
  функції (API, сторінки по 1000 за ключем) → відновлення в чисту базу → кожна таблиця рядок у
  рядок → «стерли пів таблиці уроків» → повернуто лише її, решта не зачеплена → повторний
  запуск нічого не дублює. Той самий скрипт — справжній інструмент: `restore --file <копія>
  --db <база> [--only a,b] [--replace]` (типово лише додає рядки, яких бракує; тригери на час
  вставки вимкнені). Чого репетиція НЕ бачить: саму edge-функцію в проді й файл у сховищі
  (стенд без edge) і вхід людей — `auth.users` у копії свідомо немає. Числа в копії — як
  значення (`700.00` повертається як `700`). Порядок дій при аварії — `docs/RUNBOOK.md`.

### HUB MODEL — «школа = сутність» (07.09, рішення власниці 31.08) — INVIOLABLE
- `hubs` / `hub_managers` (один менеджер = одна школа) / `hub_members` (учні та
  pending-профілі школи) / `tutor_workspace_settings.hub_id` (школа репетитора;
  NULL = незалежний; привілейована колонка — колонковий REVOKE + гард).
  Повний опис і таблиця скоупів: `docs/SECURITY-ARMS.md`.
- Скоуп УРОКІВ/ГРОШЕЙ рахується від репетитора уроку: `is_hub_scoped(tutor_id)`.
  Скоуп ЛЮДЕЙ (profiles, contacts, roles, notes): `is_hub_member(user_id)`.
  Обидва включають суперадміна. Для RPC — `is_hub_manager_of(tutor)`; для
  edge під service role — `is_manager_of_tutor` / `is_manager_of_user`.
- НІКОЛИ не пиши нову manager-політику, RPC чи edge-гілку з голим
  `has_role(manager)` — тільки зі скоупом (ratchet `manager-policy-ratchet` +
  `hub-scope-sweep` тримають це в CI). Платформенне (розсилки, бот, реферали,
  словник предметів на UPDATE/DELETE) — `is_superadmin()`.
- DEFINER-в'ю (`lessons_visible`, `lesson_participants_visible`,
  `group_enrollments_visible`) мають ВЛАСНИЙ manager-арм — скани політик його
  не бачать; будь-який перевипуск цих в'ю мусить зберегти `is_hub_scoped`.
- Роль `manager` видає лише суперадмін через `create_hub` (адмінка «Школи»);
  `guard_user_roles_writes` блокує решту. Членство ставлять тригери (pending-
  профіль від менеджера, роль від менеджера, `student_rates source='hub'`), а
  `merge_pending_profile` переносить школу з pending-профілю на реальний акаунт.
- `default_hub_id()` повертає школу ЛИШЕ поки вона одна; жодного
  `ORDER BY user_id LIMIT 1` для «менеджера платформи».
- Етап D (`20260907130000_hub_scope_assert`) — чиста перевірка ЖИВОЇ бази:
  падає списком manager-армів без школи у pg_policies / pg_proc / pg_views.
  «Арм» = справжня `has_role(…, 'manager')`, не згадка слова; тригери поза
  перевіркою. Її можна перезапускати; після будь-якої нової manager-політики
  чи RPC — прогнати знову. Те, що вона знайшла на репліці, закрито
  доповненням `20260907125000` (звернення → суперадмін; групові RPC; предикати
  груп; `create_notification`: менеджер сповіщає лише свою школу, менеджера —
  лише його школа, суперадміна — будь-хто; `notify_managers` для незалежних
  іде до `platform_admins`).
- `has_role(<інший користувач>, role)` НЕ є опорою для дозволу: у проді вона
  працює лише з 20260602 (перф-міграція), а версія 20260422 повертала false для
  будь-кого, крім auth.uid(). Роль ЦІЛЬОВОГО користувача читай прямо з
  `user_roles` / `hub_managers` / `platform_admins` у DEFINER-функції.

### ПЕРША ЗОВНІШНЯ ШКОЛА (11.11) — що знайшов живий прохід і що тепер INVIOLABLE
Міграція `20261111120000_school_launch`, сценарій `77-school-launch.sql` (три школи + самостійна,
кожен запис — під роллю тієї людини, що робить його в застосунку), розтяжки
`src/test/school-launch.test.ts`, живий прохід у браузері `scripts/local-stack/school-walk.mjs`.
- **Власниця школи реєструється САМА** (на сайті це завжди «самостійний репетитор»,
  `independent_workspace = true`), а школу їй підключає суперадмін. Тому жодна політика чи гард
  не має права читати «самостійність» із прапорця простору без ролі: `independent_source_*_guard`
  так відбивали менеджеру КОЖЕН урок. Питати — `is_independent_tutor(auth.uid())` (роль + прапорець).
  `create_hub` знімає прапорець і відмовляє людині, яка вже веде власних учнів.
- **`source='independent'` пише лише самостійний репетитор.** Репетитор школи таким уроком
  ховав заняття з учнем школи від менеджера.
- **Злиття запрошеного профілю не має списку таблиць.** `merge_pending_profile_core` переносить
  кожну uuid-колонку, що посилається на людину (`person_ref_columns()`); нова таблиця з
  `tutor_id/student_id/user_id` покривається сама. Сценарій перевіряє, що старого id не лишилось
  НІДЕ. До 11.11 реєстрація запрошеного мовчки губила передоплати, групи, борг за групові уроки
  (каскадом), ставки за предметами, чати. Нову таблицю «один рядок на людину» (унікальність по
  людині) — додати і в список винятків, і в явну гілку злиття. Збій злиття пише в `error_log`.
- **Ставку виплати репетитору школи пише лише школа** (`tutor_subject_rates` — політика лише для
  самостійного; `tutor_details.rate_per_lesson` — гард `trg_guard_tutor_details_rates`).
- **Лінза суперадміна.** Суперадмін — ще й менеджер власної школи. `is_hub_scoped` / `is_hub_member`
  для нього більше НЕ «true»: вони питають `admin_lens_allows(hub)` — `own` (типово) · `hub` (обрана
  школа, і `caller_hub_id()` тоді вона ж — додані люди йдуть у неї) · `all`. Самостійні репетитори
  (hub NULL) видимі завжди. НІКОЛИ не повертати в ці предикати голе `OR is_superadmin()`: з другою
  школою власні «Фінанси» суперадміна змішають гроші всіх шкіл. Платформні екрани, яким потрібні
  всі школи, читають definer-RPC з явним `is_superadmin()` (`admin_hubs_overview`), не RLS-таблиці.
  Клієнт: `useAdminLens`, смужка `AdminLensBanner` над кожним екраном, перемикач у «Школах».
- **Виплата за групове заняття Є** (рішення власниці 11.11, міграція `20261111150000`): одна сума
  на заняття, зі ставки репетитора `tutor_details.group_rate_per_lesson` (поле «За групове заняття»
  у `TutorRateDialog`; колонка читається окремим терплячим запитом — поки її немає в базі, поля
  немає). Сума живе на `lesson_details` уроку (учням не видно), її підставляє
  `pick_tutor_payout_for_lesson`; індивідуальну ставку групі НЕ підставляти. Скрізь, де є виплата
  за індивідуальний, є й групова: `isPayoutDueLesson` (правила «не групи» більше немає — рядок
  учасника відсікає сума 0), «Фінанси» (рядок `kind: "groupPayout"` на урок — у доходи, борги учнів
  і аналітику не входить), `mark_tutor_payouts_paid`, `manager_debts_summary`,
  `finances_period_totals`, дайджест, кнопка `tpaid` у боті, картка уроку («ставку не задано» →
  форма ставки з `focusGroup`). Прибуток на ДАШБОРДІ групових не рахує взагалі (ні доходу, ні
  виплати) — повна цифра у «Фінансах».
- **Репетитор школи не бачить контактів учнів і жодних грошей школи** (рішення власниці 11.11).
  У базі: немає його політик на `profile_contacts` / `student_details`; передоплати, заявки
  «я оплатив», баланс гаманця, цифри пейволу — лише самостійному. Пари «учень — репетитор» клієнт
  ЧИТАЄ через `pairsRel()` (`src/lib/pairsRel.ts` → вʼю `student_pairs_visible`, ціна репетиторові
  школи NULL; вʼю немає — таблиця), ПИШЕ — в `student_rates` напряму. Нове читання пар —
  лише `.from(await pairsRel())`; `check-db-select` звіряє його з колонками таблиці. Нова
  політика «репетитор бачить щось про учня» — через `tutor_has_pair`, і лише не-гроші/не-контакти.
- **Учень, який уже має акаунт, потрапляє у школу лише за власною згодою** (міграція
  `20261111170000`): менеджер у «Додати учня» вводить пошту → `hub_invite_existing_student`
  (сповіщення людині, стеля 20/год) → учень бачить `SchoolInviteCard` і сам тисне «Приєднатись»
  (`resolve_hub_invite` ставить `hub_members`). Ніколи не додавати людину з акаунтом у школу
  «просто за поштою»: членство відкриває школі її контакти й уроки.
- **Підказки предметів — предмети СВОЄЇ школи** (`useSchoolSubjects`; порожньо → загальний список
  `GENERIC_SUBJECT_OPTIONS`). `SUBJECT_OPTIONS` (предмети школи власниці платформи) лишається лише
  там, де шукають репетитора саме в її школі (анкета лендінгу, онбординг учня).
- **Накладка уроків:** `QuickLessonDialog` попереджає («у репетитора вже стоїть урок»), не блокує.
- **«Керуєте школою?»** у профілі самостійного (`SchoolRequestCard`) → `feedback_submissions`
  з `category='school_request'` → власниці в Telegram наявним тригером → вона підключає в «Школах».
- **Прибуток на дашборді** рахує груповий урок цілком (оплати учасників − виплата) і лише коли
  оплати учасників прочитались — виплата без свого доходу в прибуток не входить.
- **Публічна сторінка школи `/s/<адреса>`** (міграція `20261111190000`, рішення «продовжуй» 11.11):
  вимкнена, доки менеджер не ввімкне її в профілі (`SchoolPageCard`); показує ЛИШЕ назву, опис і
  предмети (`hub_public_page` — без імен репетиторів, цін, учнів); заявка — `hub_public_lead`
  (анонім: стелі в базі 5/год з адреси і 40/год на школу, посилання з тексту вирізаються, акаунтів
  і профілів не створює) → `hub_leads` (без політик; менеджер читає лише `my_hub_public_page`) →
  сповіщення `hub_lead_<id>` менеджерам школи (дзеркалиться в Telegram через `ownerAlerts`).
  Нове поле на публічній сторінці = свідоме рішення, не «додати зручності».
- **Рядок «працює на oTutorHub»**: сторінка оплати дитини (`/?from=pay`), лист-запрошення
  (`from=invite`), лист-нагадування (`from=reminder`), сторінка школи (`from=school`); лендінг
  пише джерело в `landing_view` (закритий список).
- **Учень без акаунта — повноцінний учень школи.** Менеджер призначає репетитора, ціну й
  передоплату учневі, який «очікує реєстрації» (так починається КОЖЕН учень, і багато батьків не
  реєструються ніколи). Не ховати дії учня за `!is_pending`.
- **Шлях менеджера веде сам:** `SchoolSetupCard` на порожній школі → додав учня → «Далі:
  призначити репетитора і ціну» → «Запланувати урок» з уже обраними репетитором і учнем. Порожній
  стан форми уроку для менеджера має три різні причини й три тексти (немає репетитора · не обрано
  репетитора · учнів не прикріплено до цього репетитора) — не зводити до «додайте учня».
- **Роль `manager` у формі «Нова людина» не пропонується** — її видає лише `create_hub`.
- **Локальний стенд зі справжньою базою:** `bash scripts/local-stack/up.sh` (PostgREST + шлюз-
  двійник auth + vite поверх `db-replay --keep`), потім `node scripts/local-stack/school-walk.mjs`.
  На відміну від `demo/fake`, тут RLS, тригери й RPC справжні. Edge-функцій немає (501).
- **Робот «кожна кнопка» (13.11): `node scripts/local-stack/every-button.mjs`** (після обох проходів, які
  створюють людей). Проходи йдуть написаним шляхом і звіряють гроші — вони НЕ бачили, що колонка
  годин не гортається, що щойно доданого учня немає у формі уроку, що репетитор школи не може
  зберегти предмети. Робот шляху не знає: на кожному екрані кожної ролі тисне кожен елемент і все
  у вікні, що відкрилось, і після кожного дотику звіряє запити до бази, червоні повідомлення,
  «нічого не сталось», прокрутку колесом і накриті елементи. Після БУДЬ-ЯКОЇ зміни форми, діалогу,
  спливного вікна чи тригера на вставку — прогнати хоча б зачеплену роль (`EB_ONLY=manager`,
  `EB_ROUTES=/schedule`). Матриця потоків і звʼязків — у доці проєкту «Перша школа», §7.
  Повний прогін ≈ 1,5 год на шість ролей; більше двох ролей одночасно — вкладки падають від памʼяті.
- **Випадаючий список не блимає (14.11, мій дефект, скарга власниці) — INVIOLABLE.** Radix Select
  закривається на `resize` ВІКНА. 13.11 `keyboardInset` після кожного фокуса надсилав вікну
  `resize`, щоб спливні вікна перерахували місце, — і КОЖЕН список застосунку (12 екранів)
  відкривався й за 60 мс зникав. Правила: (1) з коду застосунку вікну НІКОЛИ не надсилається
  `resize` — перерахунок місця лише подією `scroll` і лише при зміні стану клавіатури;
  (2) на Android клавіатура, що ховається, дає справжній resize — `keyboardInset` гасить його для
  решти слухачів, якщо людина щойно вийшла з поля вводу і відкритий список («ввела ціну → тап по
  валюті»); (3) у формі, де поруч стоять поле суми і вибір, вибір — рідний `<select>` або кнопки,
  не Radix Select (форма пари «учень — репетитор» у «Людях» — зразок: репетитор і валюта рідним
  вибором, предмет кнопками). Стережуть `keyboard-inset.test.ts`, `school-launch.test.ts`,
  `every-button` (ознака «БЛИМНУЛО»: спливне відкрилось від дотику й саме закрилось) і
  воркфлоу `walks.yml` — проходи у браузері тепер біжать САМІ після кожного пушу (13.11 після
  останньої правки вони руками запущені не були, а ворота браузера не відкривають).
- **Екранна клавіатура не накриває форму (13.11, скарга власниці) — INVIOLABLE.** На телефоні
  клавіатура НЕ зменшує сторінку, а лягає поверх нижніх ~40% екрана; форма-аркуш притиснута до
  низу, тож поле й «Зберегти» були під клавіатурою. `src/lib/keyboardInset.ts` ставить
  `--kb-inset` / `--vvh` / `--vvtop` і клас `html.kb-open`; правила в кінці `index.css` підіймають
  і стискають усе з класами `kb-sheet` (базовий `DialogContent`), `kb-bottom` / `kb-side`
  (`SheetContent`), `kb-center` (`AlertDialogContent`), `kb-chat` (відкрита розмова) і ховають
  `kb-hide` (нижня навігація, «+»). Android зменшує сторінку сам (`interactive-widget=resizes-content`
  в `index.html`). **Нова форма — лише через базові Dialog / Sheet / AlertDialog**: власний
  `position: fixed; bottom: 0` з полями вводу клавіатури не знає. Перевірка —
  `node scripts/local-stack/keyboard-walk.mjs` (робот «відкриває клавіатуру» так, як її бачить
  сторінка на телефоні, стає в кожне поле кожної форми й звіряє, що поле, низ форми й кнопки
  підвалу над клавіатурою; до виправлення 69 із 72 полів були під нею) і та сама перевірка в
  `every-button` для кожного вікна. Справжню клавіатуру на справжньому телефоні робот не бачить.

### ЧАСОВИЙ ПОЯС — позначка всюди, де встановлюють час (14.11, питання власниці) — INVIOLABLE
«Не дуже зрозуміло, по якому часовому поясу я назначаю урок. Я в Стокгольмі, репетитор у
Києві, учень у Берліні.» Як є насправді: урок — МОМЕНТ часу (`timestamptz`), кожен пристрій
показує його за власним поясом.
- **Один компонент — `TimeZoneNote`** (`src/components/TimeZoneNote.tsx`, логіка в
  `src/lib/timeZone.ts`): «За твоїм часом: Стокгольм (GMT+1)», а там, де час стосується ще
  когось (`others`), — «· Кожен учасник побачить урок за своїм місцевим часом». Зсув рахується
  на ДАТУ уроку (літній / зимовий час), місто — мовою застосунку (`timeZone.cities.*`).
- **`DateTimeField` показує позначку сам** (`zoneNote`, типово `"self"`; `"others"` — для уроків;
  `false` — лише якщо форма показує `<TimeZoneNote>` поруч: темна картка часу у формі уроку,
  рядок перенесення в деталях уроку, заняття групи). Файл із `<TimeField>` або власним вибором
  годин зобовʼязаний мати `<TimeZoneNote>` (доступні години, онбординг, імпорт розкладу).
  Стереже `time-zone-note.test.ts` — нове місце з часом без позначки не збирається.
- **Час у тексті для ІНШОЇ людини** (сповіщення «новий урок», «пропоную інший час») пишеться на
  пристрої автора, тобто в його поясі, — тому несе хвостик `zoneSuffix()`: «о 15:00 (Стокгольм,
  GMT+1)». Голий час у сповіщенні іншій людині — помилка.
- **Пояс кожної людини зберігається** (рішення власниці 14.11, міграція `20261114120000`):
  `profiles.timezone` — пояс пристрою (IANA). Його пише сам застосунок при вході
  (`syncMyTimeZone` в `AppLayout` → RPC `set_my_timezone`), людина нічого не вводить. Читають:
  клієнт — `useTimeZones(ids)` → RPC `people_timezones` (SECURITY INVOKER: лише ті, кого людина
  й так бачить під RLS `profiles`); edge — `_shared/personTime.ts` → `loadTimeZones`. Пояс
  невідомий (людина ще не заходила, запрошений без акаунта) → НЕ вгадувати: клієнт лишає
  загальне речення, сервер бере київський час і каже це.
- **Позначка називає час ІНШОЇ людини поіменно:** `TimeZoneNote people={[{name, tz}]}` →
  «Ірина Коваль: 16:00 · Київ (GMT+2)» для кожного, в кого на годиннику інше; у кого той самий
  час — про того мовчимо; усі пояси відомі й однакові — другого рядка немає взагалі. Форма уроку,
  деталі уроку (`onlyIfDiffers`), копія, заняття групи, обидва запити на інший час.
- **Серверні повідомлення — на годиннику ЧИТАЧА** (`readerZone(zones, …ids)`): нагадування про
  урок (репетиторові — його час, кожному учневі — його), про оплату (учень → репетитор → Київ),
  штраф за скасування, ранковий дайджест. Позначка поясу (`zoneTail` / `zoneLineIfNeeded`) —
  лише там, де можна помилитись: читач НЕ за київським часом або його пояс невідомий; людині,
  про яку знаємо, що вона за Києвом, хвостик у кожному повідомленні — шум. Нове повідомлення з
  часом, відформатованим напряму за `Europe/Kyiv`, — помилка (`person-timezone-edge.test.ts`).
  Межі «сьогодні», тихі години й година розсилки дайджесту лишаються київськими — це розклад
  платформи, а не час у тексті. Таблиця міст в edge — копія `timeZone.cities` (тест звіряє).
- **Доступні години записані місцевим часом РЕПЕТИТОРА** (хвилини від півночі, без поясу).
  Той, хто дивиться з іншого поясу, бачить їх перерахованими на свій годинник —
  `slotsForViewer` у `lib/availability.ts` (рахує в часі репетитора, віднімає його зайняті
  уроки там само, переводить кожен слот у момент часу). Менеджер, що ВПИСУЄ години репетитора,
  вписує їх за часом репетитора (зазвичай переписує з його слів) — і форма каже яким:
  «Години — за місцевим часом репетитора: Київ (GMT+2)».
- Перевірка: `node scripts/local-stack/timezone-walk.mjs` (у CI після кожного пушу) — три
  браузери у трьох поясах на справжній базі, і шлях «учениця просить інший час → репетиторка
  погоджує → урок переїхав» до кінця (запит «на той самий час» і в минуле не надсилається); сценарій `79-person-timezone.sql`;
  `person-timezone.test.tsx`, `person-timezone-edge.test.ts`.

### ПРОХІД 15.11 — мінімум виборів, нуль тупиків, застосунок веде сам (запит власниці) — INVIOLABLE
Робот `scripts/local-stack/ux-clicks.mjs` (перший рівень, ліміт часу на екран; `UX_ONLY`, `UX_ROUTES`) і
`ux-census.mjs` (знімок 390×844 + скільки елементів усього / видно одразу / екранів гортання) пройшли
51 екран шести ролей, 713 дотиків. Матриця з парами знімків «було/стало» — артефакт «Матриця
взаємодій»; підсумок і рішення власниці — у доці проєкту «Перша школа», §8. Що тепер правило:
- **Гейміфікація — ОДИН вимикач** `src/lib/gamification.ts` → `GAMIFICATION_VISIBLE = false` (рада 26.10,
  рішення 01.11). Ним гейтяться дашборд (`SHOW_GAMIFICATION = GAMIFICATION_VISIBLE`), XP в онбордингу
  (`XpSticker`, `StepVictoryOverlay`, підсумок XP), рівні/серії/тости ачівок у кабінеті й профілі учня,
  «серія перервана» як головна дія учня, «Досягнення» в меню (`gamified: true` в `AppSidebar`). Маршрути
  `/achievements`, `/student/achievements` лишились. Нарахування в базі — без змін. Нова поверхня
  гейміфікації без цього вимикача — регресія.
- **Онбординг не тримає на зробленому кроці.** `firstUndoneStep` перестрибує кроки, закриті ділом
  (імпорт, школа поставила предмет, попередній візит); дашборд веде в майстер з `state: { auto: true }`,
  і тоді майстер, у якого все зроблено, сам ставить `onboarding_completed` і повертає назад. Хто відкрив
  майстер сам — бачить фінальний екран. «Назад» вимикає перестрибування до наступного «Далі».
  «Зроблю пізніше» памʼятається на пристрої (`deferOnboarding` / `onboardingDeferred`) — дашборд більше
  не тягне туди при кожному запуску; веде банер.
- **«Мій день» менеджера:** дії ведучого («Приєднатися», «Додати посилання», «Конспект для N уроків») —
  лише по СВОЇХ уроках (`DayBlock` → `isOwnLesson`); «Урок закінчився → Провів» — по всіх; поки в школі ще
  йдуть уроки — «🏫 У школі сьогодні ще N уроків».
- **Репетиторка школи:** чипа «Очікують оплати» в шапці немає (те саме число — на картці виплати; гроші
  учнів їй не показуємо). Слово — «школа», не «хаб»; підписи під числом — з `count`
  (`hubStudentsLabel`, `lessonsTodayLabel`).
- **Кабінет учня:** одна головна дія — `pickStudentNext` (чиста функція, той самий порядок, що й у блоці);
  плитка під нею з'являється лише коли число > 0 і НЕ є головною дією. «Я оплатив(ла)» — для кожного, кому
  учень винен, і без реквізитів (база сама адресує заявку менеджерам школи чи репетитору).
- **Жодної мертвої кнопки:** в учня без акаунта у «Моїх учнях» єдина дія рядка — «Запросити»
  (`PersonCard.onInvite`), а не сірий чат.
- **«Люди» відкриваються на учнях;** пігулки статусу — лише коли у вкладці ≥ 6 людей, є архів або фільтр
  уже ввімкнено (`showStatusPills`); фільтри «Людей» лишаються в аркуші за значком.
- **Гроші:** «Проведено» для уроку, що ще не почався, перепитує (`useLessonStatus.complete`, лише коли є
  `starts_at` у майбутньому) — інакше урок одразу ставав боргом і виплатою.
- **Сповіщення учневі** з `/schedule` ведуть у `/student/schedule` (`linkForReader` у `NotificationBell`).
- **Лендінг:** бульбашка підтримки — після прокрутки першого екрана або за 25 с, не поверх «Спробувати з
  прикладом».
- Стереже `src/test/ux-walk-1511.test.tsx`.

### РІШЕННЯ 21.11 — «1–5 так»: менше вікон, застосунок веде сам (власниця) — INVIOLABLE
Пʼять пропозицій проходу 15.11, які власниця прийняла. Стережуть `src/test/simplify-2111.test.tsx`,
сценарій `83-school-payment-details.sql`, крок 9 у `scripts/local-stack/school-walk.mjs`.
- **«Новий учень» — одна форма** (менеджер; було 4 вікна, 13 дотиків): імʼя, телефон/пошта, репетитор,
  предмет, ціна + галочка «Одразу поставити перший урок» (стоїть сама). Поля пари — ОДИН компонент
  `src/components/PairFields.tsx`; він же у формі «Додати репетитора до учня» (`idPrefix="add-tutor"` —
  на `#add-tutor-*` стоять проходи) і в «Новий учень» (`idPrefix="new-student"`). Другої копії вибору
  репетитора/предмета/ціни в «Людях» бути не може. Ціна учня ніколи не підставляється зі ставки.
  Застосунок обирає сам лише там, де вибору немає: репетитор у школі один → він; у репетитора лишився
  один предмет → він; заявка зі сторінки школи називає предмет (`?subject=`), який веде рівно один
  репетитор → він. **Репетитор, якого обрав застосунок, без ціни — НЕ рішення людини:** учень додається
  як раніше, а «Далі: призначити репетитора і ціну» відкриває форму пари з цим репетитором (вимагати
  ціну за вибір, якого людина не робила, — тупик). Пару перевіряємо ДО створення людини. Після
  збереження: лист-запрошення пішов і урок хочуть → одразу форма уроку (`/schedule?create=1&student&tutor`);
  інакше — запрошення, головна кнопка якого «Запланувати перший урок з …» (несе й репетитора).
- **Новий репетитор → одразу `TutorRateDialog`** (єдина форма ставки, з уже обраними предметами), запрошення —
  ПІСЛЯ неї, і тоді, коли форму ставки закрили без запису (`inviteAfterRateRef`). Кнопка — «Додати й задати ставку».
- **«Мій день» менеджера починається з грошей і людей:** найвище — заявки «я оплатив»
  (`PaymentClaimsCard onCount`); без них — ОДНА «Найважливіше зараз» (`pickManagerFocus` у
  `src/lib/managerFocus.ts`): борг → учень без репетитора (дотик = форма пари першого такого учня,
  `/people?assign=<id>`) → нова заявка зі сторінки школи (дотик = форма «Новий учень», уже заповнена) →
  запит на репетитора. Борг, про який нагадували за 3 доби, головною дією не стає. У списку «Що зробити
  далі» ця справа не повторюється. Нотатки — як і були, ОДРАЗУ під бульбашками.
- **Учень — один розклад.** `/schedule` для учня веде в `/student/schedule` з тими самими параметрами
  (`?lesson=`); загального розкладу учню більше не показуємо. «Попросити урок» — у його розкладі:
  вільні години репетитора кнопками по днях (44px, `TutorAvailabilityView onPickSlot`), «Попросити урок
  на інший час» (головна кнопка, коли годин немає) → `AskLessonSheet` → сповіщення репетитору
  `lesson_ask_<uuid>` (власний id — дедуп за добу не ковтає друге прохання) з часом і поясом автора
  (`zoneSuffix`) → дотик відкриває форму уроку з цим учнем і цим часом (`/schedule?create=1&student&at=<ISO>`;
  минулий чи зіпсований `at` → як FAB). Урок учень сам не створює.
- **Реквізити школи** (міграція `20261121120000`): `hubs.payment_details` (≤600), пише менеджер своєї школи
  (`set_my_hub_payment_details`, скоуп `caller_hub_id()`), картка «Реквізити для оплати» в профілі
  менеджера (`SchoolPaymentCard`). Учень читає `my_school_payment_details()` — лише школи своїх
  репетиторів; у «Оплатах» — «Школа «X» · Репетитор: …», реквізити пари важливіші за шкільні. Сторінка
  оплати дитини: реквізити пари → школи → будь-якої пари репетитора, плюс `school_name`; нагадування —
  `has_requisites` бачить реквізити школи, `school` веде підказку в профіль школи. Публічна сторінка
  школи реквізитів не показує. Клієнт кличе ці функції терпляче (`(supabase.rpc as any)`, помилка =
  картки/реквізитів немає), поки SQL не вставлено.

### CARRIED-OVER DEBT — імпорт «усе, що є» (07.09) — do not "fix"
- Перенесений з іншого обліку борг = рядок `lessons` зі `status='cancelled'`
  + `lesson_details.is_cancellation_fee=true` + `lessons.carried_over=true`
  (міграція `20260907150000`). Так він Є у грошах (модель боргу 04.09: штраф =
  борг) і СТРУКТУРНО відсутній у «проведено», серіях, бейджах, рівні, CRM.
  НЕ перетворювати на `completed` — це змусило б патчити десяток лічильників.
- Розклад/дашборд/історія учня ховають `carried_over` (фолбек-запит без
  колонки до міграції); Фінанси/Оплати учня підписують «перенесено».
- Запис — лише через RPC `import_student_bundle` (усередині канонічні
  add_or_link_independent_student / update_lesson_details_safe / wallet_topup);
  замок перевіряється і на сервері (`is_tutor_pro`): імена — завжди, гроші й
  розклад — лише з живим тріалом/підпискою.

### SECURITY INVARIANTS — student data surface
- Students must NEVER see fireflies_* columns (raw AI output). Student-facing
  views/queries expose only the curated `summary` the tutor copied. No fallback
  from summary to fireflies_summary — absent data renders as absent (guarded by
  src/test/security-invariants.test.ts).

### PRODUCT ANALYTICS & LOG MANAGEMENT (02.10)
- **Записи використання:** `app_open` (раз на сесію: роль, платформа) і `page_view` (раз на шлях
  за 5 хв, шлях без id) пише `AppLayout` через `src/lib/productTelemetry.ts`; ключові дії
  екрани пишуть самі (`logEvent`: student_added, lesson_created, students_imported, …).
  Нова важлива дія без `logEvent` — невидима у воронці.
- **Воронка й активність:** `admin_product_funnel(weeks)` (лише суперадмін) → адмінка
  (`src/components/admin/ProductHealth.tsx`): когорти за тижнем — зареєструвались → учень →
  урок → **AHA** (перша позначена оплата чи поповнення за 14 днів) → D7/D30 → платять →
  відвалились (14+ днів без активності); DAU/WAU/MAU за ролями; 14 днів активності.
- **Прапорці функцій:** `feature_flags` (enabled × rollout_pct за хешем людини × allow_users),
  клієнт — `useFeatureFlag(key, fallback=true)` з `src/lib/featureFlags.ts` (без бази —
  fallback, функція не зникає). Кожен прапорець мусить гейтити справжню функцію (зараз: таблиця,
  календар, посилання на лендінгу, AI-кнопка). Перемикачі — в адмінці.
- **Помилки:** кожна edge-функція-запит обгорнута `withErrorLog("<name>", handler)`
  (`_shared/errorLog.ts`: 5xx і винятки → `error_log`, 4xx і проби — ні); cron-функції —
  `withJob`; `mcp` — автогенерований плагіном Lovable на кожному build, його не обгортаємо. `error_groups(hours)` групує без id і позначає НОВІ; їх читають адмінка, ранковий
  дайджест суперадміна (🧯) і щоденна рутина `.github/workflows/errors-daily.yml` (06:15 UTC:
  Telegram-рядок; з `ANTHROPIC_API_KEY` у секретах — Claude Code відкриває PR із виправленням
  нових груп, ніколи не пушить у main і не чіпає міграції). Гейт:
  `src/test/product-analytics.test.ts`, сценарій `06-product-analytics.sql`.

### DEAD-MAN SWITCH — кожен cron-запуск лишає слід (27.09) — INVIOLABLE
- Кожна функція, яку кличе pg_cron/GitHub cron (дайджести, нагадування, бекап,
  telegram-poll, черга пошти, fireflies-auto-join, archive-old-chats), обгорнута
  `Deno.serve(withJob("<name>", handler))` (`_shared/jobRun.ts`) → рядок у `job_runs`
  (`job_run_record`, service_role). Ранковий дайджест суперадміна читає `job_health(26)`
  і показує: запуски/провали, останню помилку, лічильники, і **поіменно ті щоденні процеси,
  яких за добу не було** (`EXPECTED_DAILY_JOBS` у `tutor-daily-digest`). Нова cron-функція
  без `withJob` і без запису в `EXPECTED_DAILY_JOBS` (якщо щоденна) не приймається — гейт
  `src/test/job-runs.test.ts`, сценарій `98-job-runs.sql`.
- Лічильники в `job_runs.counts` беруться з JSON-відповіді функції: відповідай
  `{ sent: N, skipped: M, … }`, а не голим «ok» — інакше зведення не зможе показати
  «вчора 40, сьогодні 0».
- **ДВА СЕКРЕТИ, НЕ ОДИН (06.10).** `CRON_SECRET` у секретах edge-функцій = `CRON_SECRET` у
  GitHub Secrets — ним ходять воркфлоу (`ci-report`, `errors-report`, `scheduled-notifications`,
  перевірка `Deno.env.get("CRON_SECRET")`). `cron_shared_secret` у vault бази
  (`get_cron_shared_secret()`) — ним ходить pg_cron до нічних функцій. Вони НЕ збігаються.
  06.10 `errors-report` перевіряла лише vault, GitHub надсилав env → щоденна рутина отримала
  власний 403 замість звіту. Правило: функцію, яку кличе GitHub, перевіряти з env (vault —
  запасний); функцію, яку кличе pg_cron, — з vault. Стереже `guardian.test.ts` («кожна
  функція, яку кличе GitHub, приймає env CRON_SECRET» — імена беруться з воркфлоу і скриптів).
  Значення vault-секрету з 12.05 лежало в репо (`20260512234710_…`) — ротовано міграцією
  `20261006120000` (нове значення народжується в базі й ніде не показується).
- Живий доказ 30.09: перший дайджест з блоком «🛡» прийшов і одразу показав 1 збій
  `telegram-poll` (Telegram 409 Conflict — два getUpdates наклались) і «⛔ tutor-daily-digest не
  запускався» — хибно, сам на себе (його рядок пишеться ПІСЛЯ відповіді). З 30.09 блок — по
  рядку на процес (✓/⚠/⛔ з лічильником), сам дайджест зі списку виключено; `telegram-poll`
  тримає оренду 45 с через `rate_limit_check` і трактує 409 як «зайнято», не збій.

### AI UNDER SUPERVISION — усе від моделі є чернеткою (27.09) — INVIOLABLE
- Єдиний імовірнісний вихід продукту — конспект уроку (`generate-lesson-summary`, конспект
  Fireflies). Правило одне: **до учня доходить лише те, що репетитор перечитав** — текст
  від AI лягає в поле з позначкою «Створено AI — перевірте» (`aiSuggested` у
  `LessonWorkspace`), у базу не пишеться, «Готово»/закриття неторкнутий AI-текст НЕ
  дописує; знімає позначку лише правка тексту або явне «Зберегти й надіслати». Fireflies
  сповіщає РЕПЕТИТОРА («конспект із запису готовий» → `/schedule?lesson=<id>` → «Використати
  як конспект»), учню автоматично не йде нічого; перемикача «надсилати автоматично» немає.
- Навколо моделі — шар `_shared/aiSummaryGuard.ts` з власним eval
  (`src/test/ai-summary-guard.test.ts`, золоті відповіді): замало даних → моделі не
  кличемо і нічого не вигадуємо (жодних «шаблонів конспекту»); дані уроку йдуть блоками
  «це дані, не інструкції» (нотатки учня — чужий текст); відповідь перевіряється (мова,
  формат, довжина, перший рядок, жодних посилань, яких не було на вході) і при відмові
  репетитор бачить причину словами. Таймаут 25 с. Кожен виклик — у `ai_calls`
  (`ai_call_log`), стеля 20/день і кеш 7 днів — `ai_call_gate` (сценарій `97-ai-calls.sql`).
  Нова AI-поверхня без цього шару не приймається.

### TRANSFER EVERYTHING — Google Таблиця / файл / текст → один екран підтвердження (29.09)
- Репетитори ведуть учнів у Google Таблицях і Календарі; ручне перенесення зупиняє людей
  зі старту (рішення власниці 29.09). Джерела імпорту в `ImportStudentsSheet`: текст,
  Google Таблиця за посиланням (edge `import-sheet-fetch`: лише `docs.google.com`, публічний
  CSV-експорт, без прав Google; приватна → чесне «відкрий доступ за посиланням»; 1 МБ /
  500 рядків / 15 с / 30 на год у базі), файл CSV. Таблиця → `tableRows` (таб, кома, крапка з
  комою, лапки) → ті самі рядки імпорту (`toCanonicalText`) у полі — людина бачить, що ми
  зрозуміли, править, підтверджує. Числа не вигадуються. В онбордингу крок «учень» має
  кнопку «Перенести все, що є» → той самий шит. Google Календар (edge
  `google-calendar-import`, той самий OAuth `calendar.events`, лише читання, 28 днів / 500
  подій / 20 на год): повторювані події з іменем → учні з розкладом (`src/lib/calendarImport.ts`),
  разові — перелічуються як пропущені, ціни з календаря НЕ вигадуються. Онбординг, крок «учень»:
  перше питання «Де зараз твої учні?» — Google Таблиця / Google Календар / нотатки → імпорт із цим
  джерелом (`initialSource`), «Додам одного зараз» → форма. Лендінг: «Маєш Google Таблицю?
  Встав посилання» ще до реєстрації (той самий edge без акаунта: 5/год з адреси, 500/добу,
  200 рядків) → рядки в полі → цифри → естафета, як зі списком. Після імпорту з тексту/таблиці/
  файлу майбутні уроки без події йдуть у Google Календар репетитора, якщо він підключений
  (`backSyncImportedLessons`); імпорт ІЗ календаря назад не синхронізується (дублікати).
  Гейти: `import-sheet.test.ts`, `calendar-import.test.ts`.
- Lovable, коли його просять «передеплой edge», сам править `send-push` і `_shared/version.ts`
  (29.09: «Передеплой edge-функцій») — його штамп рахується інакше (84 файли проти 78), і
  ворота `stamp-edge` червоніють. Після такого коміту — `npm run stamp` у наступному пакеті.

### LOVABLE «SECURITY FINDINGS» — не приймати наосліп (29.09) — INVIOLABLE
- Автоматична «перевірка безпеки» Lovable забирає EXECUTE у SECURITY DEFINER-функцій, яких
  не розуміє: 26.09 — `is_pending_email` для anon (запрошені не реєструвались); 29.09 —
  «5 перевірок» → `confirm-pending-signup` («permission denied») і `telegram-poll` (збій
  щохвилини), у репо потрапив лише 1 рядок із 5. Правило для власниці: на пропозицію
  «виправити security findings» відповідати «ні»; якщо вже прийнято — вставити
  `20260929120000_reassert_edge_grants.sql` повторно (ідемпотентний). Права, від яких
  залежать edge-функції й реєстрація, тримає сценарій `05-edge-grants.sql`; після
  передеплою мовчазний збій крону видно в дайджесті («🛡»).

### RED TEAM — щомісяця, за списком, кожна знахідка стає сценарієм (27.09)
Атакувати власну систему так, як це робив би сторонній, і не лишати знахідку нотаткою:
кожна закривається міграцією + сценарієм у `scripts/db-replay/scenarios/` (червоний без
правки, зелений з нею) або статичним тестом у `src/test/`. Список, який пройдено 27.09 і
який повторюється щомісяця:
1. **Публічні функції** (`verify_jwt = false` у `supabase/config.toml`): що можна зробити без
   акаунта — створити, надіслати, перезаписати? ліміт у БАЗІ? (S: анкета, підтвердження
   реєстрації → сценарій 96).
2. **Реєстрація** — що переноситься на новий акаунт за поштою/телефоном без доказу доступу
   до скриньки? (S, S₂ → сценарії 96, 99).
3. **Чужі гроші між ролями** — менеджер ↔ незалежний ↔ учень: хто може позначити «оплачено»,
   виплатити, змінити ставку, побачити чужі суми (сценарії 40–60, `hub-scope-sweep`,
   `rls-permissions`, `security-invariants`).
4. **Платний продукт в обхід браузера** — кожна дія, яку клієнт ховає за пейволом, мусить
   мати серверний замок (W → сценарій 60b; імпорт — `import_student_bundle`).
5. **AI-поверхні** — чи може учень чи текст із запису «наказати» моделі; чи доходить до учня
   щось, чого репетитор не читав; стеля на виклики (T → `ai-summary-guard.test.ts`, сценарій 97).
6. **MCP-сервер** (`otutorhub-mcp`) — лише читання, RLS того, хто підключив; жоден інструмент не
   пише. (Черга: журнал викликів інструментів.)
7. **Крони й вебхуки** — підпис/секрет на кожному; мовчазний збій видно в дайджесті (U → 98).
8. **Секрети в репо** — `git ls-files | grep -iE 'env|key|secret'`: у `.env` лише публічні
   значення (anon key публічний за задумом).
Правило: знахідка без сценарію не вважається закритою.

**Прохід 20.10 (жовтень; 4 незалежні перевірки + звірка на репліці) — закрито міграцією
`20261020100000_redteam_october`, сценарієм `68-redteam-october.sql` (+ оновлений 96) і
`src/test/redteam-october.test.ts`. Інваріанти, які він додав:**
- **Fireflies = HMAC-тег у назві зустрічі.** Назву будує лише сервер:
  `oTutorHub [<lessonId>.<тег>]` (`_shared/firefliesTitle.ts`, секрет `FIREFLIES_WEBHOOK_SECRET`);
  вебхук приймає lessonId з назви ЛИШЕ зі справжнім тегом, старий `[uuid]` — лише для уроку з
  `fireflies_status='requested'`. Клієнтського `title` немає; предмет у назву не йде (вільний
  текст = обхід будь-якої регулярки). Було: `x [<чужий uuid>]` клав чужий транскрипт у чужий урок.
- **OAuth Google привʼязаний до браузера.** `google-calendar-auth` кладе одноразовий nonce у
  підписаний state І в cookie `oth_oauth` (лише шлях callback, HttpOnly, SameSite=Lax, 15 хв);
  callback пише токени лише за збігу (`session_mismatch` інакше). Адреси повернення — закритий
  список `_shared/appOrigins.ts`, НЕ `*.lovable.app`. Було: адресу згоди можна було переслати
  жертві, і її календар записувався під акаунтом нападника.
- **Злиття запрошеного профілю — лише з підтвердженою поштою** (`handle_new_user` при INSERT
  тільки якщо `email_confirmed_at` є; тригер `on_auth_user_email_confirmed` для решти).
  Побічно це полагодило fast path `confirm-pending-signup` (він перевіряє `is_pending_email`
  ПІСЛЯ signUp). `merge_pending_profile` — EXECUTE лише у тригерів, ніколи у клієнта.
- **Анкета лендінгу акаунтів не створює** (`landing-find-tutor-quiz`): заявка живе `lead_*`,
  акаунт — лише пошук `user_id_by_email`. Імена з анкети/запрошень — через
  `_shared/textSafety.ts` (без посилань і доменів: вони йдуть у ТЕМУ листа).
- **Стелі в базі:** `create_notification` (сторонній → адміну 10/год, чужим 300/год),
  `is_pending_email` (60/год з адреси, понад → false), `log_client_error` (єдиний шлях запису
  клієнтських помилок: 60/год на людину, адреса без query і `/pay|/join` токенів),
  `send-student-invite` (40/год, 150/добу на відправника), `meta-capi` (120/год з адреси).
- **Секрети не їдуть у браузер:** `liqpay_payments.card_token/raw_callback` і
  `google_calendar_tokens.access_token/refresh_token` — табличний REVOKE SELECT + колонковий
  GRANT (сценарій 68 стежить, щоб КОЖНА інша колонка мала SELECT — інакше клієнтський select
  упаде «порожнім екраном»); `tutor_workspace_settings.liqpay_card_token` більше не пишеться.
  Нова колонка в цих двох таблицях = рядок у GRANT тієї ж міграції.
- **Платформні екрани** (`/errors`, `/marketing`, `/feedback-inbox`, `/subscription-requests`,
  `/paywall-metrics`) — `superadmin` у маршруті й `superadminOnly` у сайдбарі;
  `approve_/reject_subscription_request` — лише `is_superadmin()`.
- **«Вийти» = чистий пристрій:** `purgeLocalCaches()` (кеш react-query у памʼяті й на диску,
  sessionStorage). Ключ персистера один — `RQ_PERSIST_KEY` у `src/lib/localCaches.ts`.
- **Агент щоденних помилок без права запису** (`errors-daily.yml`): 4 кроки — report →
  triage (Claude Code, `contents: read`, без git/gh/node, бачить лише нормалізовані підписи з
  `scripts/errors-agent-input.mjs`) → verify (ворота на патчі, теж read) → open_pr (write, але
  жодного коду з патча не виконує). Патч детерміновано без `.github/`, міграцій,
  `config.toml`, `package*.json`. `seed-demo.yml` — лише з `main`.
- **RevenueCat:** події з `environment != PRODUCTION` і анонімні `app_user_id` ігноруються
  (стенд: `REVENUECAT_ALLOW_SANDBOX=1`).

### PUBLIC DOORS — публічні edge-функції (27.09) — INVIOLABLE
- Ліміт частоти для функції з `verify_jwt = false`, що створює акаунти, шле листи
  чи пише в базу від імені аноніма, живе ЛИШЕ в базі: `rateLimit(admin, scope, key,
  max, windowSeconds)` з `_shared/rateLimit.ts` → RPC `rate_limit_check`. Лічильник у
  памʼяті ізолята — не ліміт (обнуляється з кожним холодним стартом). Ключ «IP+пошта»
  — не ліміт (кожна нова пошта = новий ліміт). Мінімум два виміри: адреса + пошта/платформа.
  Без бази двері не навстіж: запасний лічильник + рядок в `error_log`.
- Анонім з лендінгу НІКОЛИ не пише в профіль зареєстрованої людини (телефон, імʼя):
  його дані живуть лише в самій заявці. Акаунт за поштою шукається RPC `user_id_by_email`
  (service_role), не `listUsers` (перші 200).
- Злиття запрошеного профілю при реєстрації (`merge_pending_profile`): пошта збігається →
  переносимо; лише телефон → переносимо ТІЛЬКИ коли в запрошеного пошти немає; контакти
  чужих людей зі спільним номером не чіпаємо. `protect_lesson_fields` пускає перенесення
  `student_id`/`tutor_id` лише під прапорцем `app.pending_profile_merge` (без нього
  кожен запрошений з уроками реєструвався порожнім з 05.05 по 27.09).
  Гейт: `src/test/public-doors.test.ts` + сценарій `96-public-doors.sql`.
- Підтвердження пошти запрошеного БЕЗ листа Supabase (`confirm-pending-signup`) — лише з
  одноразовим ключем із листа-запрошення (`&invite=`, `issue_invite_token` /
  `consume_invite_token`, сценарій `99-invite-token.sql`). Доказ доступу до скриньки —
  ключ, який прийшов у скриньку; «знаю пошту» доказом не є. Без ключа — звичайний лист.

### Theme & colors — INVIOLABLE (added 01.08 after repeated dark-theme bugs)
- **11.09 — ХВИЛЯ КОНТРАСТУ + ЛАГОДЖЕННЯ ДАРКУ (стояча згода власниці на косметику).**
  Колір БРЕНДУ і колір ТЕКСТУ — різні речі. `#2BBFAA` як заливка кнопки бездоганний,
  як колір напису дає 2.30:1 — за ТЗ доступності (зір ~80%, робота на сонці) такі
  написи зникають. Тому є окремі ТЕКСТОВІ токени, визначені в ОБОХ темах:
  `--teal-text` · `--success-text` · `--warning-text` · `--danger-text` · `--violet-text`.
  Заливки, крапки, акценти, градієнти лишаються брендовими — темнішає ЛИШЕ напис.
  Утиліти `.text-primary/.text-success/.text-warning/.text-destructive` перевизначені
  в `@layer utilities` на ці токени (112+75 вживань полагоджено однією правкою).
  **Системна пастка, через яку дарк ламався роками:** 55 місць писали
  `var(--txt,#0f0f1a)`, `var(--bg,#F5F4F0)`, `var(--surface,#fff)` — а цих змінних
  НЕ ІСНУВАЛО, тож в ОБОХ темах бралась світла підстраховка з дужок (чорний текст
  на темній картці, 1.04:1). Тепер вони визначені як псевдоніми `--ds-*` і
  перемикаються самі. Так само вшиті світлі підкладки `#f6f5f1` / `#f0fdf9` / `#fff`
  переведені на `--ds-surface3` / `--teal-l` / `--ds-surface`.
  Стереже `contrast-gate.test.ts` (токени ≥4.5:1 у світлій І темній + псевдоніми
  визначені + ратчет teal-літералів ≤11). Перевірено роботом у ОБОХ темах на
  390×844 по чотирьох персонах: 0 порушень контрасту.
- **11.09, повторний аудит по кожному екрану/формі/ролі — ЛЕНДІНГ і ФОРМИ.**
  Лендінг має ВЛАСНУ палітру в `.landing-root` (`--l-accent` тощо), тож хвиля
  контрасту в index.css його не торкнулась — і він лишався найгіршою сторінкою
  застосунку: білий напис на кнопці 2.41:1, акцент як текст 2.23:1,
  плейсхолдери калькулятора 2.53:1. Тепер там та сама логіка: `--l-accent`
  лишається брендовою ЗАЛИВКОЮ, а `--l-accent-btn` (білий напис 4.97:1) і
  `--l-accent-text` (5.85:1) несуть усе читабельне; `--l-muted`/`--muted2`/
  `--l-warning-text`/`--l-success-text` — так само. Ховер кнопок більше не
  міняє колір (лишився підйом + тінь), інакше напис падав би назад у 2.4:1.
  Стереже блок «лендінг — власна палітра» в `contrast-gate.test.ts`.
  Форми (робот відкрив кожну по кожній ролі): чипи предметів 31px → 40,
  поле власного предмета 14px → 15px (14px змушує iOS ЗУМИТИ всю форму),
  перемикач режиму в ГРОШОВІЙ формі 32 → 44, вимикач дня 24 → 44 зони дотику
  (вигляд 43×24 збережено), поле майстра груп тепер `alignSelf: stretch` —
  воно виглядало на 64px, а дотик ловив лише свій рядок у 30px.
  **Пастка СТЕНДА, що ховала перевірку:** `demo/fake` вважав «видом» усе, для
  чого `viewOf` повертав новий масив — тобто і справжні таблиці зі скоупом.
  Запис у `lessons` мовчки падав із 42809, і стенд НІКОЛИ не проходив
  створення уроку до кінця. Тепер список видів явний (`REAL_VIEWS`).
- NEVER hardcode text/background hex in components. Use theme tokens:
  text-foreground / text-muted-foreground / bg-card / bg-secondary /
  border-border / bg-primary+text-primary-foreground, or hsl(var(--token)) in CSS.
- Raw hex is allowed ONLY for brand art (gradients, icons) and MUST come with an
  explicit dark: variant when it colors text.
- Before every commit that touches UI, reason for BOTH themes: for each text
  node ask "what is its background in light? in dark?" Token pairs make the
  answer automatic; hardcoded hex is how we got white-on-white and
  dark-on-dark bugs three times.

### Матеріали та історія учня (12.09, питання власниці) — do not "simplify"
- Картка в `StudentMaterials` показує дату **І ЧАС** і статус-чип. Причина не
  косметична: власниця спитала «наступний урок сьогодні о 12:30, а домашку
  показує ніби з учорашнього — це я наплутала?». Ні: домашку нормально писати
  НАПЕРЕД, і тоді майбутній урок стоїть першим у списку — але картка показувала
  лише дату, без часу й без ознаки «вже було / ще буде», тож виглядала як запис
  про минуле. Ніколи не прибирати час або чип заради компактності.
- Стан рахує ЧИСТА `lessonStateOf(status, startsAt)`: cancelled → «Скасовано»,
  completed → «Проведено», майбутній scheduled → «Заплановано», **минулий і досі
  scheduled → «Не позначено»** (це і є урок, що чекає відмітки). Статус у базі
  важливіший за час: проведений майбутній лишається проведеним.
- Дві вкладки: «Матеріали» = лише уроки, де щось Є; «Історія» = УСІ уроки з
  оплатою. Історія НЕ фільтрує по вмісту — інакше вона перестає бути журналом.
- Згортання дворівневе: картка складається в ОДИН рядок (найсвіжіша відкрита,
  решта згорнуті + «Розгорнути/Згорнути всі»), а довгі конспект, домашка й
  нотатка всередині мають власне «показати повністю ↔ згорнути». Домашка
  раніше не згорталась узагалі й займала екран — це була скарга власниці.
- Гроші в «Історії» — лише коли ціна СПРАВДІ є (інваріант «відсутнє рендериться
  як відсутнє»). Перенесені борги (`carried_over`) в обидві вкладки не входять.
- Стереже блок «матеріали: коли саме був урок і чи він уже був» в a11y-ratchet.

### Груповий урок збирається у формі уроку (12.09, скарга власниці) — do not revert
- Скарга дослівно: «у груповому уроці не виводить список усіх моїх учнів і я можу
  обрати лише одного, додавати теж не можу». Список був не винен: перемикач
  «👥 Груповий» рендерився під умовою `groups.length > 0`, тобто репетиторка, яка
  ЖОДНОЇ групи ще не має, бачила в формі уроку звичайний список учнів із вибором
  рівно одного — і ніякого натяку, що груповий урок узагалі можливий. Зібрати
  групу можна було тільки так: піти в «Групи» → майстер → додати учасників →
  повернутись у розклад. У самій формі про це не було ні слова.
- Тепер: перемикач видно ЗАВЖДИ (крім хабового — групи школи заводить менеджер);
  у режимі «Груповий» є «➕ Нова група» з МНОЖИННИМ вибором учнів, полем назви і
  «+ Додати учня»; якщо груп ще немає, збирання відкривається одразу, без зайвого
  дотику. Після створення група одразу обрана — урок ставиться тим самим дотиком.
- Запис групи — ОДИН канон: `src/lib/groups.ts` → `createGroupWithStudents()`.
  Ним користуються І майстер на `GroupsPage`, І форма уроку. Другої копії
  `insert into lesson_groups` у застосунку бути не може.
- **ЦІНА в групі свідомо лишається NULL.** Індивідуальна ставка учня — ІНША
  величина (групова зазвичай нижча), і підставити її означало б тихо виставити
  неправильну суму. Інваріант «відсутнє рендериться як відсутнє» діє і тут: ціну
  ставлять на пігулці учасника в «Групах», а до того урок чесно потрапляє в
  задачу «уроки без ціни».
- Стереже блок «груповий урок збирається у самій формі» в a11y-ratchet
  (перемикач без умови на groups.length · множинний вибір · один канон запису ·
  ціна не підставляється · авто-відкриття без груп).

### Відеоінструкція для репетиторів (12.09) — як її перезняти
- Замовлення власниці: екранна інструкція для САМОСТІЙНИХ репетиторів, мобілка,
  з підписами, стрілками й підсвіткою «що за чим натискати». Рішення: 6 коротких
  кліпів (Мій день · поставити урок · груповий урок · Мої учні · домашка й конспект ·
  гроші) + склейка з них у повну інструкцію; без голосу, бо телефон дивляться без
  звуку, плюс окремий текст із таймкодами, щоб власниця начитала своїм голосом.
- Знімалось на стенді аудиторки (`demo/`, некомічений) роботом Playwright:
  контекст 390×844 @2 (`recordVideo` 780×1688), персона `?persona=ind`, згода на
  куки ставиться в `localStorage` ДО показу, щоб банер не ліз у кадр. Шар підказок
  (підпис · кільце · затемнення навколо · стрілка · дотик) інжектиться
  `addInitScript` і живе в `<html>` ПОЗА React-коренем. Готове — mp4 H.264 yuv420p,
  ~1 МБ на кліп, без звукової доріжки.
- **Дві пастки, на яких це ламалось — не повторювати:**
  (1) ініт-скрипт біжить ДО того, як існує `<html>`, тож усе, що чіпляється до DOM,
  мусить чекати `DOMContentLoaded` — інакше `window.__vid` мовчки не створюється і
  підказок у кадрі немає;
  (2) координати цілі треба міряти ПІСЛЯ `scrollIntoViewIfNeeded`. Клік сам гортає
  сторінку, тож заміряне до прокрутки кільце лишається світити в порожнє місце,
  поки підпис розповідає про інше. Саме так вийшов брак у кліпі про групу.
- Зйомка — це ще й аудит: робот проходить справжні шляхи й показує те, чого не
  видно на скріншотах. Так знайдено дефект, полагоджений у `a136eba7` (кнопка
  збирання групи стояла під згином).
- Файли віддано в `~/Desktop/oTutorHub-відео/`. Якщо інтерфейс на цих екранах
  змінився — кліп треба перезняти, інакше інструкція вчить неіснуючого.

### Protect (уточнено 03.09 рішенням власниці: нульова толерантність до помилок)
- `LessonCard.tsx` — його ДИЗАЙН і поведінка недоторкані (used across
  Dashboard/Schedule). Виправлення дефектів, знайдених аудитом (мертвий код,
  несправні фолбеки, a11y), дозволені, якщо рендер лишається побайтово тим самим.
  ⚠️ ВИНЯТОК, рішення власниці 11.09: імʼя учня на картці — ПОСИЛАННЯ в його
  матеріали. Не «відновлювати» звичайний `<div>` з титулом. Адресу дає проп
  `studentHref`, який рахує СТОРІНКА (Dashboard/Schedule), бо тільки вона знає
  тип репетитора: у ХАБОВОГО сторінки учня немає взагалі — `/my-students`
  відкидає його на дашборд, тож там проп = null, як і в учня та на групах.
  `stopPropagation` на посиланні обовʼязковий: сама картка відкриває УРОК, і без
  нього дотик по імені робив би обидва жести. Стережуть «імʼя учня веде в
  матеріали» (critical-tutor-flows) + три розтяжки в a11y-ratchet.
  ⚠️ ВИНЯТОК 2, рішення власниці 21.09: рядок «Ставку не задано» на картці
  МЕНЕДЖЕРА — кнопка «✎ Задати ставку ›» (проп `onSetRate`), що відкриває
  `TutorRateDialog` напряму; без пропа лишається написом (інші ролі/сторінки
  побайтово ті самі). Причина: з Telegram «ставку не задано» → застосунок →
  картка → дотик вів у деталі уроку, де ставки НЕМАЄ. Не «спрощувати» назад
  у напис і не вести цей дотик у LessonDetailsDialog.
- Supabase queries and hooks — не переписувати «бо так краще». Але якщо аудит
  показав дефект (наприклад, хук ковтає помилку і показує «0» замість збою) —
  виправляти. Аудит переважає над цим списком.
- Routing — не міняти маршрути без рішення власниці.
- i18n keys (only add, never rename).

---

## Design System

### CSS variables (src/index.css)
```css
:root {
  --teal: #2BBFAA;
  --teal-d: #25a896;
  --teal-l: #f0fdf9;
  --dark: #0f0f1a;
  --dark-m: #1a1a2e;
  --bg: #F5F4F0;
  --surface: #ffffff;
  --txt: #0f0f1a;
  --sub: #9398b0;
  --muted: #b0b4c8;
  --border: #f0f1f5;
}
```

### Typography
- Page h1: `text-[22px] font-extrabold` (mobile), `sm:text-2xl`
- Section labels: `text-[13px] font-bold uppercase tracking-[0.08em]` color `var(--sub)` (13px is the FLOOR — see below)
- Body: `text-[14px]–text-[15px]`
- Inputs: `text-[15px]` — prevents iOS auto-zoom (critical)

> **🔒 INVARIANT — Accessibility: minimum font size 13px (binding ТЗ, has regressed repeatedly):**
> The owner's users have ~80% vision and often use the app **outdoors in sunlight**. **NO readable text may be below 13px** — this applies to BOTH Tailwind `text-[Npx]` classes AND inline `style={{ fontSize: N }}` (most of this app sizes text inline, which is how tiny fonts kept creeping back). Never "compact" a layout by shrinking text below 13px. Enforced as a **hard error** by `scripts/check-ux.mjs` (rule "font < 13px") — the build fails on any sub-13 font, inline or class. When in doubt, go bigger, not smaller.
> ⚠️ **`text-xs` = 12px = VIOLATION** (use `text-[13px]`+). check-ux used to scan ONLY `text-[Npx]` + inline `fontSize`, so named classes like `text-xs` slipped through "green" gates repeatedly (the recurring regression). The gate now flags `text-xs` too (2026-06-19), but a passing gate is NOT proof — grep your changed files for `text-xs` yourself. `text-sm`=14px is OK.

### Inputs (base component already updated)
- `rounded-xl border-[0.5px] border-input h-11 text-[15px]`
- Focus: `border-[#2BBFAA] ring-[#2BBFAA]`
- Labels: `text-sm font-medium`

### Buttons
- Primary: `h-11 rounded-[12px] bg-[var(--teal)] text-white font-semibold`
- Submit (full-width in forms): `h-[50px] w-full rounded-[14px] text-[16px] font-semibold`
- Minimum touch target: **44px** (h-11) everywhere — no h-9 on interactive elements
- Exception: compact inline controls (view toggles, payment status selects in card footer) can be smaller

### Cards
- Border radius: `rounded-[16px]` — never `rounded-lg`
- Border: `border-[0.5px] border-[var(--border)]`
- Background: `bg-white`
- Stat cards: `rounded-[16px]`
- Profit dark card: `background: linear-gradient(135deg, #0f0f1a, #1a1a3e)`, `border-radius: 18px`

### Forms
- Always **bottom sheet** on mobile: `rounded-t-[20px] rounded-b-none sm:rounded-[20px]`
- On desktop: `sm:top-[50%] sm:translate-y-[-50%]`
- Progressive disclosure (contacts hidden by default, toggle to show)
- Drag handle at top of sheet: `h-1 w-9 rounded-full bg-border mx-auto mt-2.5`

---

## Layout — every page

### Header (top of every page)
```
[Page Title h1]          [🔔 Bell] [☰ Burger]
```
- Bell: `NotificationBell` component (golden radial-gradient, h-11 w-11 rounded-full)
- Burger: AppSidebar toggle — `fixed top-4 right-4 z-50 h-11 w-11 rounded-[14px] bg-[var(--teal)]`
  Opens sidebar nav. Does NOT navigate to /profile.

### FAB (+)
- `PageFAB` component on every page
- `fixed bottom-[78px] right-4 z-50 h-[52px] w-[52px] rounded-full bg-[var(--teal)]`
- Every page has ONE primary action via FAB — no duplicate header buttons
- Schedule: create lesson | People: add person | Groups: new group
- Chats: new chat (manager only) | Finances: record payment | Dashboard: quick actions

### AppSidebar
- Desktop: collapsible `w-64` ↔ `w-[68px]` via ChevronLeft/Right toggle at bottom
- Nav icons: each in `h-9 w-9 rounded-[10px] bg-rgba(255,255,255,0.06)` volumetric box
- Active item: `bg-[#2BBFAA22]` + icon `color: var(--teal)`
- Mobile burger: `fixed top-4 right-4` (NOT bottom-40)

---

## Pages

### DashboardPage
**Mobile layout (top → bottom):**
1. Hero: `linear-gradient(135deg, #0f0f1a, #1a1a3e)` — greeting + bell + (no burger)
2. Profit dark card + stat cards (the "bubbles") (mobile only — lg hides it, lg shows 4-col grid)
3. **TutorNotesCard — see the INVARIANT below**
4. NeedsMarkingCard
5. SmartTasks (colored left borders: warn=#f59e0b, info=#3b82f6, muted=#d0d3e0)
   - One action button max per task + arrow › on right — NO "Переглянути" duplicate
6. Today's lessons — `LessonCard` unchanged (same as SchedulePage)
7. FAB

> **🔒 INVARIANT — TutorNotesCard position (binding ТЗ, has regressed twice):**
> The notes card renders **directly under that role's stat "bubbles" (profit card + metric/stat cards), ALWAYS, and NOWHERE else.** It must NOT drift below NeedsMarkingCard, pending-payments, or the lessons list. There are exactly **three** gated renders in `DashboardPage.tsx`, each immediately after that role's bubbles:
> - **Independent tutor** — after the independent profit/stat grid (`{isIndependentTutor && …}`).
> - **Manager** — immediately after the manager profit+stat grid, BEFORE NeedsMarkingCard / pending payments (`{isManager && …}`).
> - **Hub tutor** — INSIDE the hub block, immediately after the payout card + the two stat tiles, BEFORE the «Pro активний» chip.
> Never collapse these into one render placed after the marking/payments sections — that is the regression. Verify all three roles after any DashboardPage edit.

**Desktop (lg):**
- 4 metrics in ONE row: Profit (dark) + Tutors + Students + Lessons today
- Two-column layout: left=lessons (60%), right=tasks (40%)
- Hero: no dark background (transparent on lg), text adapts to dark foreground

**Manager pending payments section:**
- Shows LessonCard list with full extraActions + footer (same as SchedulePage)
- Empty state: `☀️ Так тримати! Усі уроки оплачені — все під контролем 🎉`

**Role guards:**
- `loadData()` blocked until `authLoading=false` AND `roles.length > 0`
- New users with no roles see empty state, not other orgs' data

### PeoplePage
**Header:** h1 + bell + teal burger (44px, 14px radius)

**Tabs:** Репетитор N / Учень N / Менеджер N — відкривається на «Учень» (15.11)
- Active: `border-bottom 2px var(--teal)`, color teal, font-weight 600

**Status pills** (horizontal scroll; 15.11 — лише коли у вкладці ≥ 6 людей, є архів або фільтр увімкнено):
`Всі` / `✅ Активні` / `⚠️ Борг` / `⏳ Очікують реєстрації` / `📦 В архіві`
- Active: `bg-[#E1F5EE] border-teal color-[#0F6E56]`

**Card (collapsed):**
- Avatar 46px + color status dot (bottom-right 12px):
  green=active / red=debt / gray=archived / yellow=pending
- Name 15px/600
- Subject · rate (NOT email) for tutors/students; email only for pending
- Chat circle button 30px right side

**Tap on card → bottom sheet:**
- Drag handle
- Header: avatar 52px + name + role | [🗄 archive][🗑 delete][✏️ edit][✕ close]
  Archive/delete small icons (subtle). **✏️ edit (`openEditFor`) opens the ONE
  canonical `PersonEditSheet` for EVERY role** (the SF_A «Один потік» form: avatar +
  name, role section, contacts, 🔒 manager note). Binding ТЗ (PEOPLE-HANDOFF: ✏️ →
  форма). **🔒 INVARIANT: never reintroduce a separate per-role edit dialog** (the old
  `ContactEditDialog`/`StudentEditSheet` split was the divergence the owner flagged —
  both retired from People). Role section inside `PersonEditSheet`:
  student → read-only gold per-tutor rates summary (rates stay per-tutor, edited in
  the rate rows / RatePropagation — one price field would misrepresent the hub's
  multi-tutor model); tutor → editable subjects + payout (bank/card); manager →
  identity + contacts only.
- Phone row + copy icon
- Email row + copy icon
- Subject · rate row + pencil (opens RatePropagationDialog)
- Onboarding progress bar "X з 9 кроків" (tutors, manager view)
- Manager private notes
- **Student actions**: [Репетитор] [Гаманець] [Ставка] — 3-col grid teal/gray
- **Pending**: [Нагадати (teal)] [Видалити (red)] — NOT "Запросити"

**All forms as bottom sheet:**
- `PersonEditSheet`: SF_A bottom sheet — the single ✏️ edit form for ALL roles on People (manager)
- `ContactEditDialog`: retired from People; remains ONLY for self-profile contacts on `ProfilePage` (editing your own profile ≠ a manager editing a person, so it keeps its own contacts editor)
- `InviteLinkDialog`: bottom sheet, teal send button
- `RatePropagationDialog`: bottom sheet, teal confirm
- `WalletDialog`: already bottom sheet, teal submit

### SchedulePage
- Bell + burger in header (right side of existing filters row)
- "Створити урок" header button removed — FAB handles it
- LessonCard unchanged (source of truth for lesson card design)

### FinancesPage
- Tabs: underline style `border-b-2 border-[#2BBFAA]` active, `bg-transparent`
- "Записати оплату" header button removed — FAB handles it

### GroupsPage, ChatsPage
- Bell + burger in header (right side)
- Create buttons removed from header — FAB handles them (incl. Chats new-chat:
  mobile = bottom-right PageFAB on the list view; desktop = list-header button)
- Skeleton loading (not Loader2 spinner)

### Group lessons & billing (multi-phase, in progress 2026-06-18)
**Pricing model (owner decision): each student in a group has their OWN price** for
group lessons ("своя ціна для кожного учня в групі"). Data model:
- `group_enrollments.price_per_lesson` (+ currency) = the configured per-student
  group rate (analogous to `student_rates` for individual).
- `lesson_participants.student_price` / `student_payment_status` / `student_paid_at`
  = per-(group lesson, student) SNAPSHOT + payment status
  (analogous to `lesson_details` for individual, but ONE ROW PER PARTICIPANT, since a
  group lesson has `lessons.student_id = NULL` and links students via
  `lesson_participants`).
- Foundation migration: `20260618160000_group_lesson_billing.sql` — **must be applied
  via Lovable**. RLS unchanged (tutor-of-group + manager already FOR ALL; student
  SELECTs own). ⚠️ **NEVER put tutor_payout / hub-margin on group_enrollments or
  lesson_participants** — students can SELECT their own rows there, so any payout
  column leaks the hub margin (caused a critical; removed in 20260618170000). Hub
  group payout must live on a manager/service-role-only surface.

### Security: tutor_workspace_settings is privilege-escalation-sensitive
The 7 columns independent_workspace / subscription_status / subscription_until /
current_plan / liqpay_recurring_active / liqpay_card_token / **trial_until** must be
unwritable by tutors (else they self-promote / self-extend trials). Protected by BOTH
a BEFORE UPDATE trigger (`guard_tutor_workspace_settings_update`) AND a column-level
GRANT lock (latest: `20260618170001`). Legitimate writes go via SECURITY DEFINER RPCs
(`grant_pro_days` — sets `app.allow_grant_pro_days`; `set_own_independent_workspace`)
or the service-role LiqPay callback. NEVER add trial_until/subscription cols back to
the tutor GRANT or drop them from the guard. (Lovable's apply pipeline once mangled a
lock migration's newlines into an inert comment — after asking Lovable to apply a
security migration, VERIFY it actually took via the Security panel re-scan.)
**Status 2026-06-18: group findings #1/#2 RESOLVED + confirmed LIVE.**
Lovable re-applied 170000+170001 cleanly as `20260618171843…` (real newlines this time):
trigger blocks all 7 cols, `REVOKE UPDATE … GRANT UPDATE (safe cols only)` excludes all
7. Verified live via types.ts: `group_enrollments`/`lesson_participants` no longer have
any `tutor_payout*` column; students SELECT only their own row on both group tables, so
no price/margin leak. Residual accepted note: `lesson_details_student` "Security Definer
View" — documented exception.

**Status 2026-06-19: workspace self-grant criticals — write path re-architected
(`20260618190000`).** The scanner is POLICY-based: it kept flagging the trigger+GRANT
approach because the tutor still had a row-level UPDATE *policy* on a table containing
the 7 cols. Fix: **dropped ALL tutor INSERT/UPDATE policies** on tutor_workspace_settings;
tutors now write safe settings ONLY through SECURITY DEFINER RPC
`update_my_workspace_settings(_patch jsonb)` (strips the 7 privileged keys, applies a
fixed safe-column whitelist via jsonb_populate_record). Tutors keep SELECT-own; the
columns did NOT move, so reads / billing webhooks / grant_pro_days / expiry cron are
untouched. The trigger + GRANT lock stay as defense-in-depth. **INVARIANT: never re-add a
tutor INSERT/UPDATE policy on tutor_workspace_settings — all tutor writes go via the RPC.
All 3 frontend writers (useWorkspaceSettings, AutoCompletePromptDialog,
AutoCompleteLessonsCard) call the RPC, not `.upsert`.** Same migration reset every
non-active tutor to a fresh 30-day trial (they registered during development, never used
it). Two other scanner items fixed alongside: dropped orphan `student_details.tutor_notes`
(`20260618180000`); RevenueCat webhook now filters `tutor_id` not `user_id`.

**Status 2026-06-19 (round 2): remaining findings (`20260619000000`).** After the above,
the scanner still flagged trial self-extension + a realtime channel:
- **Trial:** `trial_until` is written only by `grant_pro_days()` (adds N days/call). It's
  reachable ONLY via the SECURITY DEFINER referral/streak flows (run as owner), managers,
  service role — NO frontend/edge calls it. Re-asserted `REVOKE EXECUTE … FROM PUBLIC,
  anon, authenticated` on it + re-asserted the column UPDATE lock (trial_until + 6
  billing cols never directly writable). **INVARIANT: grant_pro_days must NOT be
  EXECUTE-grantable to authenticated — it's an unbounded trial/Pro granter.**
- **Realtime:** the `lesson-details:<id>` broadcast topic is UNUSED anywhere in the app
  (no sender/subscriber) but its policy let students subscribe to a channel that could
  carry tutor_payout/Fireflies. Restricted "Lesson details realtime" policy to the
  lesson's tutor + managers only.
- RevenueCat `tutor_id` fix was redeployed by Lovable ("Applied 2 migrations &
  redeployed", `20260619071130`); clears on rescan.

**Status 2026-06-19 (round 3): the trial fix didn't apply — MIGRATION ORDERING TRAP
(`20260620000000`).** Multi-agent audit found `20260619000000` has a timestamp BELOW the
already-applied Lovable hash `20260619071130`, so Supabase's runner **silently skipped
it** (it runs only versions > the recorded high-water mark). So the trial column-lock /
grant_pro_days revoke / realtime fix never applied via the normal path, and the live
column GRANT still exposed `trial_until` (the scanner reads LIVE DB state — proven by the
RevenueCat finding reading the deployed fn). Migrations `20260618150000`/`150457` had
`trial_until` INSIDE their GRANT-back block = the live source. Fix re-issued as
`20260620000000` (timestamp > `071130`, guaranteed to run): explicit
`REVOKE UPDATE(trial_until + 6 billing cols) FROM authenticated, anon, PUBLIC` + safe-col
GRANT + grant_pro_days EXECUTE revoke + realtime restriction. Adversarially verified (3
reviewers PASS). **INVARIANT: every new migration must be timestamped strictly ABOVE the
latest applied (incl. Lovable hash files) or it is silently skipped.** RevenueCat: code is
correct (`tutor_id`); only needs the function redeployed.

**Phases (ALL DONE 2026-06-18):** ✅(1) per-student price on enrollment + invite
unregistered students on enroll (InviteLinkDialog) · ✅(2) schedule group lessons from
manager/hub + independent via `createGroupLesson()` (src/lib/groupLessons.ts) writing
per-participant price + notifying each participant · ✅(3) students SEE group lessons
(StudentSchedulePage/Dashboard via `studentLessonsOrFilter`; StudentPaymentsPage via
direct `lesson_participants` read) + notify on create AND cancel/delete
(`notifyGroupLessonCancelled`, wired into Dashboard/Schedule status→cancelled + every
delete site) · ✅(4a) per-participant payment marking (`GroupLessonParticipants` in
`LessonDetailsDialog` for group lessons) · ✅(4b) group money on all surfaces:
StudentPaymentsPage + dashboard pending-count include group participations; FinancesPage
flattens each participant into its own income row (payment writes route to
`lesson_participants`, payout/profit show "—" since no group payout is tracked) + a
"group" tag. Group lessons also get an honest `groupLessons.cardLabel` on tutor/manager
cards (student_id is NULL).
**Invariants:**
- Anything reading group lessons goes through `lesson_participants` (NOT
  `lessons.student_id`, which is NULL for groups).
- ⚠️ `lesson_details_student` handles group *visibility of homework/summary*, but its
  price/payment columns come from `lesson_details`, which has NO row for group lessons —
  so for per-student group PRICE/PAYMENT you MUST read `lesson_participants` directly
  (createGroupLesson writes no lesson_details row). Do not "reuse the view" for money.
- A group lesson has no shared `lesson_details` row → quick-pay toggles on
  Schedule/Dashboard are guarded to no-op for groups (mark per-participant in the dialog).

### Student pages (`/pages/student/`)
- All empty states use positive framing (see below)
- Consistent with main design system

### MyStudentsPage (independent tutor)
- Bell in header
- FAB → add student

---

## Empty States — MANDATORY positive framing
**Rule: ZERO "Немає X" patterns. Always warm and positive.**

| Key | Value (uk) |
|-----|-----------|
| noUpcoming | ☀️ Вільний час — насолоджуйся! |
| noLessons | Поки тихо. Час запланувати урок 📅 |
| noDebts | 🎉 Чисто! Всі оплатили. |
| noDebtsDesc | Жодних заборгованостей — так тримати! 💪 |
| noData | Ще немає даних — зʼявляться після першого уроку ✨ |
| noStudents | Час познайомитись з першим учнем! Додайте його — і вперед 🚀 |
| noLessonsTitle | Перший урок ще попереду ✨ |
| notifications.empty | Все під контролем! 🎉 |
| notifications.emptyDesc | Жодних сповіщень — можна спокійно дихати. |
| dashboard.allPaidTitle | Так тримати! |
| dashboard.allPaidDesc | Усі уроки оплачені — все під контролем 🎉 |

---

## Skeleton Loading
- `PageSkeletons.tsx`: `DashboardSkeleton`, `ScheduleSkeleton`, `FinancesSkeleton`, `StudentsSkeleton`, `PeopleSkeleton`, `GroupsSkeleton`, `ChatsSkeleton`
- Replace ALL `Loader2 animate-spin` full-page spinners with skeletons
- Inline spinners (form submit, send button) stay as Loader2

---

## UX Polish
- `useHaptic` hook: `tap(10ms)` / `success([15,50,30])` / `error([50,30,50])` — applied to
  lesson-complete, FinancesPage mark/bulk-paid, CloseDayDialog batch-close, RecordPaymentSheet,
  homework-done, NeedsMarkingCard. Wire it into every new "win"/"task done"/"error" tap.
> **🔒 INVARIANT — Marking a payment must give INSTANT feedback (binding ТЗ, regressed):**
> Any "mark paid / received" action MUST update the UI OPTIMISTICALLY first (so the tap is
> seen instantly), fire `haptic.success()`, and show a confirmation toast — THEN await the
> DB and revert on error. NEVER `await` the DB write before the visual change: that gives a
> dead ~1–2s hang, then a confusing blink as the card flips + drops out of a filtered list,
> leaving the owner unsure whether anything happened. Canonical good pattern:
> `FinancesPage.togglePayment` (optimistic → haptic → warm "💰 …" toast → await → revert).
> `DashboardPage.updatePayment` regressed to await-first (fixed 2026-06-19). Re-check this
> on every payments/finances/dashboard edit. See memory
> requirements-remember-and-recheck-every-iteration.
- `usePullToRefresh` — Dashboard renders a real indicator driven by `pullProgress`
  (`pullToRefresh.pull` / `.release`), not just the bare reload.
- `burstConfetti` lives in `src/lib/confetti.ts` (reuses the `confetti-pop` keyframe). Use it
  for every celebration — do NOT re-copy the inline version. `joinPulse` keyframe is in index.css.
- Celebrations: per-lesson complete (confetti+haptic+toast, first-ever lesson gets an escalated
  one-time milestone), FinancesPage bulk debt-clear (confetti), DayClosedCelebration + CloseDay
  batch-close (haptic+confetti).
- `OfflineBanner` — fixed top, dark bg, auto-hides 3s after restore — in AppLayout (all pages)

### Student core actions (loud + time-aware)
- Join: labeled «Приєднатися» on Student dashboard **and** schedule; goes glowing
  «Приєднатися зараз» (`joinPulse`) from 15 min before start through lesson end, with a
  «через X хв» / «йде зараз» status; never-empty «Посилання зʼявиться перед уроком» fallback.
- Homework: per-card «Позначити виконаним» completion toggle. Local per-device checklist in
  `src/lib/homeworkDone.ts` (students read the read-only `lesson_details_student` view, so there's
  no server flag). Marking done celebrates; dashboard homework count subtracts done items.

### Student first-value path (do not regress)
- A self-signup student's tutor request lives in `tutor_referral_requests` (RLS lets a
  student insert their own; managers see all on `/referrals` + the Dashboard smart-task;
  `AssignTutorDialog` fulfils it → writes `student_rates` source='hub' → `hasTutor` flips).
- The in-app request path is `FindTutorDialog` (writes `tutor_referral_requests`). It is the
  student dashboard's no-tutor CTA (empty state + Block 6). The onboarding quiz
  (`StudentOnboarding`) ALSO creates a request on submit — that's why its "manager received
  your request" copy is honest. Don't revert these to the old quiz-relaunch button.
- Managers are notified via `notify_managers(_type,_title,_body,_link)` (SECURITY DEFINER) —
  a student can't read `user_roles` to enumerate managers under RLS, so the fan-out MUST go
  through that RPC, not a client-side `user_roles` query (which silently returns nothing for
  non-managers). Call it best-effort via `notifyManagers()` in `src/lib/notifications.ts`.

### ПРАВИЛО ДОСТАВКИ нагадувань і «Я оплатив(ла)» → Telegram (01.11, пакет «Правда») — INVIOLABLE
- Нагадування про оплату «надіслане» лише коли комусь прийшло: `telegram`, `email`,
  `webpush` або (для того, хто МАЄ акаунт) дзвіночок. Учню без акаунта (pending-профіль)
  дзвіночок не ставиться взагалі; нікому не прийшло → у лог `lesson_payment_reminders`
  лягає рядок `channel='undelivered'` (дедуп тримає), а РЕПЕТИТОРЦІ йде сповіщення
  `reminder_undelivered` (→ `/finances?tab=debts&remind=<учень>` відкриває аркуш
  «Нагадати») і, якщо підключений, її Telegram із готовим текстом від її імені й коротким
  посиланням — один дотик «Переслати» у Viber/Telegram. Одне ядро для всіх шляхів:
  `_shared/paymentReminder.ts` (кнопка, бот) і `deliver()` у `payment-reminders` (крон).
  `tutor_reminder_stats` рахує лише `telegram/email/webpush/share:*`. Лічильник, що рахує
  дзвіночок, — регресія.
- Текст нагадування — від ПЕРШОЇ особи репетиторки, заголовок «💳 Повідомлення від {імʼя}»,
  один список уроків, одна сума, коротке посилання `/p/<код>`.
- Передоплата ≠ післяплата: пара, що хоч раз вносила передоплату (`student_wallet_transactions`
  kind='topup'), при вичерпаному кредиті отримує нагадування ДО наступного уроку
  («передоплата закінчилась»), а не після нього — навіть якщо репетитор у налаштуваннях
  тримає «після уроку».
- «Я оплатив(ла)» → `payment_claim_insert` створює сповіщення типу `payment_claim_<id>`
  (НЕ сталий `payment_claim`: дедуп (user, type) ковтав другу заявку за день);
  `send-push` дзеркалить його в Telegram з кнопками `pc:ok:<id>` / `pc:no:<id>`; бот кличе
  `resolve_payment_claim_as(_id,_confirm,_actor)` (service_role; ставить JWT-претензії
  актора локально й викликає ту саму `resolve_payment_claim` — права й гроші перевіряє вона).
  Сторінка дитини (`payment_link_view`) віддає `last_claim` і сама перепитує кожні 20 с,
  поки заявка в очікуванні.
- Коротке посилання: `payment_links.short_code` (8 знаків, абетка без 0/o/1/l/i), одне на
  пару, термін подовжується на 180 днів при кожному видаванні/перегляді. `payment_link_for_pair`
  повертає КОД; `payment_link_lookup` приймає і код, і старий 64-hex токен; маршрути `/p/:token`
  і `/pay/:token` — одна `PayLinkPage`. Клієнт будує адресу через `payLinkUrl(origin, short_code || token)`.
- Пейвол = цифри людини (`tutor_value_stats` → `ValueNumbers`), без цифр — `ValueEmpty`
  (в онбординг), замок — ДО відкриття форми уроку (`QuickLessonDialog`), місячний план за
  замовчуванням. Гейміфікація вимкнена одним вимикачем на весь застосунок
  (`GAMIFICATION_VISIBLE` у `src/lib/gamification.ts`, 15.11; нарахування в базі лишається). Автолист мамі при додаванні учня
  (`QuickAddStudentDialog`, `OnboardingFlowB`) НЕ йде — запрошення надсилається з діалогу,
  де видно текст.
- Стережуть: сценарій `73-pravda.sql` (короткий код, тип заявки, кнопка бота, лічильник,
  цифри), `pay-link.test.tsx`, `remind-everywhere.test.ts`.

### Власниці / менеджеру в Telegram: заявки (26.10) — do not regress
- Запит на репетитора, заявка на Pro і відгук народжують сповіщення **в базі**
  (тригери `trg_notify_on_*`, міграція `20261026120000_owner_alerts`), не в клієнті:
  тип = `<kind>_<id заявки>` (`tutor_request_…`, `pro_request_…`, `feedback_new_…`),
  одержувачі — менеджери школи автора, інакше `platform_admins` (відгук і Pro — лише
  адміни, не автор). Далі наявний `trg_send_push_on_notification` → `send-push`, який
  **лише ці типи** дублює в Telegram (`_shared/ownerAlerts.ts`, `isOwnerAlertType` —
  суворий збіг «префікс_uuid»; голий `tutor_request` зі старої збірки чи
  `tutor_request_cancelled` у Telegram не йдуть).
- Клієнт (`FindTutorDialog`, `StudentOnboarding`, `SubscriptionRequestDialog`) народжує
  `requestId = newRequestId()` ДО вставки, кладе його і в рядок заявки, і в
  `notify_managers(requestNotificationType(kind, requestId))` — це запасний шлях, що
  дедуплікується з тригером. **Сталий тип (`"tutor_request"`) повертати не можна:**
  `create_notification` дедуплікує за (user, type) на 24 год, і другий запит за день
  ковтався мовчки — саме так було до 26.10. Іконку дзвіночка дає `iconForType` за основою.
- Стеля в базі (`owner_alert_allowed`): 5/год на автора, 60/год на платформу; понад —
  заявка є, сповіщення нема. Тригери загорнуті в EXCEPTION → WARNING: сповіщення ніколи
  не ламає вставку заявки. Нічного режиму для заявок немає свідомо.
- Стережуть `src/test/owner-alerts.test.ts` і сценарій `72-owner-alerts.sql`.

### Role-aware dashboard FAB & onboarding (do not regress)
- The Dashboard `AddFab` is role-aware: managers route to the canonical `/schedule?create=1`,
  `/people?add=student`, `/finances`. Never point a manager at QuickLessonDialog/
  QuickAddStudentDialog — those query only the tutor's own `source:'independent'` rows.
- `tutor_details` is keyed on `user_id` (there is NO `tutor_id` column) — never write/read `tutor_id`.
- Onboarding is `OnboardingFlowB` (route `/onboarding`). `OnboardingContent`/`OnboardingDialog`
  are retired (banner + sidebar both navigate to `/onboarding`).

---

## Notifications (NotificationBell)
- Always golden: `radial-gradient(circle at 35% 30%, #ffd04a, #f59e0b 60%, #d97706)`
- `h-11 w-11 rounded-full`
- Same style on EVERY page — no plain/gray variant

---

## Referral Flow
- Bonus: **21-day Pro trial** for the referred friend + **1 month Pro** for the referrer (per friend who subscribes)
- JoinPage: dark hero gradient + teal CTA button — matches app design
- No `?role=tutor` forced in signup URL
- Share text: uses `referralWidget.shareText` i18n key (not hardcoded Ukrainian)
- Claim logic: fires on SIGNED_IN, reads from localStorage, removes after claim

---

## i18n Rules
- 3 locales: `uk.ts` (primary), `en.ts`, `sv.ts`
- All 3 must be in sync — `check-i18n.mjs` validates
- Never use hardcoded UI strings — always i18n keys
- After adding keys: verify count matches across all 3 locales

---

## Monetization & Business Model — READ FIRST (do not re-ask the owner)

There are **two separate revenue models** depending on tutor type. Conflating them
causes critical errors. Both are already implemented — verify against the code
fields below before building anything money-related.

### Hub tutors (school with a manager)
- The hub has its own tutors. **Students pay the HUB; the hub pays the tutor.**
- Prices are **fixed per pair** (student × tutor × subject) in `student_rates.price_per_lesson`.
- Per lesson, `lesson_details` holds BOTH sides:
  - `student_price` — what the student owes the hub (+ `student_payment_status`, `student_paid_at`)
  - `tutor_payout` — what the hub owes the tutor (+ `tutor_payout_status`, `tutor_paid_at`)
- **Hub margin = `student_price − tutor_payout`** per lesson. The manager Finances
  page already computes this: `totalIncome = Σ student_price`,
  `totalExpense = Σ paid tutor_payout`, `profit = income − expense`
  (see `FinancesPage.tsx` ~lines 509–519).
- The hub tutor does NOT pay a subscription — they receive payouts FROM the hub.
  `PayoutScheduleCard` (manager side, in the tutor dialog on People) sets WHEN the
  manager pays the tutor (weekly / biweekly / monthly via
  `payout_frequency/weekday/monthday`).
- So: revenue for the hub comes from the **per-lesson margin**, not a subscription.

### Independent tutors
- Manage their OWN students, set their OWN prices, collect payments **directly**
  (no hub in the middle, no `tutor_payout` margin to a hub).
- Monetization here is the **subscription**: unlimited students on Free; Pro is **249 ₴/mo**
  (owner decision 2026-07-01). The old "5 students free, then 145 ₴/mo" model was retired —
  there is NO student-count paywall in code (`useWorkspaceSettings` keeps the counter for
  stats only). `SubscriptionPage.PRO_PRICE_MONTHLY = 249` is the source of truth for price.
- This is the only place the "Pro / subscription / trial" concepts apply.
- **Server-side lock (27.09):** the client `coreLocked` is UX (paywall BEFORE the action); the
  DB is the truth — `trg_00_core_lock` on `lessons` (source='independent') and
  `student_wallet_transactions` (kind='topup') raises `SUBSCRIPTION_REQUIRED` for an
  independent tutor writing for themselves without a live trial/subscription (same predicate
  as `import_student_bundle`: `is_independent_tutor` + `is_tutor_pro`). Managers, students,
  service writes and hub lessons are untouched. The client maps the error to the paywall via
  `isSubscriptionRequiredError` (useCoreLock). Scenario `60b-server-core-lock.sql`.
- **Organic trial EXISTS (don't re-conclude it doesn't):** `handle_new_user` (live body =
  `20260521180319`) bootstraps every new TUTOR's workspace row with
  `subscription_status='trial', trial_until = now() + 30 days` — the landing's «30 днів
  безкоштовно» is true. The CHECK constraint allows 'trial' since `20260424125121`.
  A referred friend gets **+21 days on top** via claim_referral → grant_pro_days
  (extends trial_until), i.e. ~51 days total. AuthPage passes
  `independent_workspace: role === "tutor"` in signup metadata.

> **🔒 INVARIANT — DEBT model (owner decision 2026-09-04; REPLACES the 06.07
> «prepayment debt» rule — do not resurrect it from old docs/commits):**
> - **Student debt** = **CONDUCTED and unpaid only**: `status='completed'`,
>   price > 0, unpaid (cancelled only with `is_cancellation_fee`). Predicate:
>   `isStudentDebtLesson` in `src/lib/financials.ts`. FUTURE scheduled unpaid
>   lessons are NOT debt — they are **expected payments**
>   (`isExpectedPaymentLesson`), shown as a forecast figure, NEVER summed with
>   debt. Both hub DB functions mirror this (migration `20260904100000`).
> - **Tutor payout due** = **CONDUCTED lessons only** (completed or already started),
>   payout > 0, never group rows. Predicate: `isPayoutDueLesson` — it must mirror the
>   `mark_tutor_payouts_paid` RPC EXACTLY, so the shown sum always equals what the pay
>   button flips. NEVER compute payout-due with `isBillableLesson` (its student-prepaid
>   shortcut admits future lessons → "виплачено, але уроки висять" bug).
> Locked by financials.test.ts. Every channel (Finances, dashboard reminders,
> People «⚠️ Борг», telegram digest, CSV) mirrors these predicates verbatim.

### Don't mix them
- "Pro / subscription / 249 ₴/mo / trial" → **independent tutors only**.
- "student_price vs tutor_payout / margin / payout schedule" → **hub only**.
- A hub tutor screen must show hub payouts (what the hub owes them), NOT a
  subscription. An independent tutor screen must never show `tutor_payout`/margin.

- Referral: 21-day trial (friend) + 1 month Pro (referrer) — independent side.
- Payments are **implemented**: LiqPay on web (`liqpay-create-payment`/`liqpay-callback`),
  RevenueCat store-billing (IAP) on native via `src/lib/iap.ts`. On **native** builds
  (iOS+Android) the SubscriptionPage shows the IAP card only (LiqPay hidden) — store policy
  (Apple 3.1.1 / Play) forbids external payment for digital subscriptions.
- `TrialCountdownBanner`: only shows if `trial_until` was set AND expired. (Note: since
  `20260521180319` every new tutor HAS `trial_until` set at signup — the old "new
  registrations have trial_until=null" premise is obsolete.)

---

## Known Pending Work (DONE items removed — were stale)
Already implemented (do NOT re-build): LiqPay + RevenueCat IAP scaffolding, onboarding
(3 steps + confetti), weekly/daily digest functions, dynamic SPOTS_LEFT, account deletion,
TrialCountdownBanner.

**UX backlog:** the full deep UX/flow audit lives in `docs/UX-AUDIT.md` (79 findings).
The 4 highest-leverage packages (manager FAB/onboarding/chats bugs, loud student actions,
hub-tutor + manager accents, delight propagation) are DONE — see the remediation tracker at the
top of that file. The remaining MED/DELIGHT items there are the next UX backlog.

**Real remaining work = release/ops, mostly owner-side (see docs/RELEASE-GUIDE.md):**
- iOS native project not yet created (`npx cap add ios` on a Mac) — App Store blocker.
- Store-billing config (owner): RevenueCat keys (`VITE_REVENUECAT_IOS_KEY`/`_ANDROID_KEY`),
  App Store Connect + Play products, deploy `revenuecat-webhook`.
- Android signing keystore; store screenshots; demo/review account; privacy/support URLs.
- Apply digest migrations (`telegram_*_digest` cols + cron not yet live).
- Apply `20260618130000_notify_managers_rpc.sql` (manager bell-ping when a student requests a
  tutor). Depends on `create_notification` (should already be live — notifications work app-wide).
  Until applied, requests still surface via `/referrals` + the dashboard task.
- Native push (`@capacitor/push-notifications` + APNs/FCM) — Web Push hidden on native for now.
- `uk.ts.new` cleanup.

---

## Мутаційне тестування грошей (щотижня, `.github/workflows/mutation.yml`)
- Stryker ламає `src/lib/{financials,hubPricing,currency}.ts` і дивиться, чи тести це
  помічають; ганяє лише поведінкові тести з `vitest.mutation.config.ts` (ратчети, що
  читають файли репо, у пісочниці падають хибно). Стеля 85 % (`stryker.config.json`);
  27.09 було 61.6 % (currency 31 %, financials 73 %) → 90 % після `money-mutants.test.ts`.
  Локально: `npm i --no-save @stryker-mutator/core@8 @stryker-mutator/vitest-runner@8 && npx stryker run`
  (у package.json його НЕМАЄ навмисно — не чіпати lockfайли Lovable). Вердикт — рядок у
  Telegram через `ci-report` (`scripts/mutation-notify.mjs`). Нова грошова функція без
  тесту, який убиває її мутантів, знижує відсоток — це видно в неділю.

## CI Checks (run after every commit) — ОДНА команда, той самий список у CI
```bash
npm run gates        # scripts/gates.mjs: typecheck · eslint · vitest · build · i18n · ux · hardcode ·
                     # currency · db-sync · db-select · stamp-edge · esbuild усіх edge · playwright --list ·
                     # db-replay (потрібен Postgres: bash scripts/db-replay/local-pg.sh)
npm run gates:fast   # без бази — ворота ЖОВТІ; лише для правок без SQL і без нових запитів
npm run stamp        # після БУДЬ-ЯКОЇ зміни в supabase/functions/** — інакше stamp-edge червоні
npm run db:replay    # після БУДЬ-ЯКОЇ міграції: історія → схема = types.ts → onConflict → сценарії
```
СТОРОЖ (22.09): CI (`.github/workflows/ci.yml`) виконує рівно `scripts/gates.mjs` на кожен пуш,
плюс робот `tests/prod` на живому проді (після пушу і щоранку 08:30 Києва) і один рядок власниці
в Telegram (edge `ci-report`). Список воріт у двох місцях не існує — стереже `guardian.test.ts`.
Ніколи не правити `.github/workflows/*.yml` без `node scripts/gates.mjs --only=workflows`:
дубльований ключ 25.08 зробив CI мертвим на 287 комітів, і всі «ворота зелені» після цього були
локальними. Нова edge-функція = рядок у `supabase/config.toml` + `npm run stamp`. Нова міграція =
сценарій у `scripts/db-replay/scenarios/` (або доповнення наявного), інакше тригер живе на слово.

## Process Rules
1. `git pull` before every edit session (Lovable may have published)
2. Never report done until Chrome extension confirms page works
3. After every push → check each changed page via Chrome extension
4. Fix runtime errors immediately — don't wait for user report
5. Missing imports (Menu, Link, X etc.) = crash — always verify imports after adding JSX

## Quality bar & no-regression (READ — the owner has flagged repeated sloppy/regressed work)
Do it RIGHT the first time. A task is not done until ALL of the below hold — verify
regressions with the SAME diligence as verifying changes reached prod:
1. **Build it to the binding ТЗ.** The approved design handoffs + the invariants in
   this file are the spec, not suggestions. If the code diverges from the design,
   fix the code to the design and adjust the flow — don't leave a half-match.
2. **Trace ALL interdependent logic, across every role.** A change to a shared
   component/flow (dashboard, People, groups, payments, notifications) must be
   checked for manager / hub-tutor / independent-tutor / student. Hub model:
   managers don't own `student_rates`; students link to hub tutors via
   `student_rates` source='hub'; logic written only for the independent-tutor case
   is the #1 source of these bugs (manager FAB, group student-picker, etc.).
3. **No regressions of documented invariants.** Before finishing a DashboardPage /
   People / layout edit, re-check the 🔒 invariants in this file (e.g. notes
   directly under the bubbles) for every role. Skim the diff for anything that moved
   a pinned element.
4. **Empty-state / message text must match the code's actual logic.** A placeholder
   that says something the query doesn't do (e.g. "all students already have tutors"
   on a list that filters by tutor) is a bug, not just copy.
5. **Run all gates green** (tsc 0 · vitest · check-i18n · check-ux · check-hardcode)
   AND eyeball the affected pages per role before reporting done.
