import { GAMIFICATION_VISIBLE } from "@/lib/gamification";
import { onboardingDeferred } from "@/lib/onboardingSteps";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAwardBadges } from "@/hooks/useAwardBadges";
import { priceLabel } from "@/lib/pricing";
import { ErrorState } from "@/components/ErrorState";
import { isNativeApp } from "@/lib/platform";
import { bumpDataVersion, useDataVersion } from "@/lib/dataBus";
import { logEvent } from "@/lib/analytics";
import { maybeAutoStartFireflies } from "@/lib/aiNotes";
import { DayBlock } from "@/components/DayBlock";
import { setLessonStatus } from "@/lib/lessonActions";
import { useLessonStatus } from "@/hooks/useLessonStatus";
import { getLocale } from "@/lib/locale";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { DashboardSkeleton } from "@/components/PageSkeletons";
import { Button } from "@/components/ui/button";
import { FindTutorDialog } from "@/components/FindTutorDialog";
import { TelegramLinkCard } from "@/components/TelegramLinkCard";
import { supabase } from "@/integrations/supabase/client";
import { updateLessonDetailsSafe } from "@/lib/lessonDetailsSafe";
import { useAuth } from "@/hooks/useAuth";
import { useWorkspaceSettings } from "@/hooks/useWorkspaceSettings";
import { useRoleFlags } from "@/hooks/useRoleFlags";
import { canSee } from "@/lib/roleCapabilities";
import { startManagerChat, managerChatPath } from "@/lib/managerChat";
import { studentMaterialsPath } from "@/lib/roleCapabilities";
import { usePaywallTracking } from "@/hooks/usePaywallTracking";
import { useOnboardingProgress } from "@/hooks/useOnboardingProgress";
import { TutorWelcomeBanner } from "@/components/TutorWelcomeBanner";
import { MonthlySummaryCard } from "@/components/MonthlySummaryCard";
import { StudentWalletCard } from "@/components/StudentWalletCard";
import { WalletDialog } from "@/components/WalletDialog";
import { AiNotesDialog } from "@/components/AiNotesDialog";
import { CloseDayDialog, type CloseDayRow } from "@/components/CloseDayDialog";
import { QuickAddStudentDialog } from "@/components/QuickAddStudentDialog";
import { LessonDetailsDialog } from "@/components/LessonDetailsDialog";
import { TutorRateDialog } from "@/components/TutorRateDialog";
import { GraduationCap, Sparkles, X, Wallet, CheckCircle2 , Banknote } from "lucide-react";
import { QuickLessonDialog } from "@/components/QuickLessonDialog";
import { useTutorGamification } from "@/hooks/useTutorGamification";
import { useBadgeUnlockToasts } from "@/hooks/useBadgeUnlockToasts";
import { LessonCard } from "@/components/LessonCard";
import { useGroupNames } from "@/hooks/useGroupNames";
import { AddFab } from "@/components/AddFab";
import { TutorNotesCard } from "@/components/TutorNotesCard";
import { SchoolSetupCard } from "@/components/SchoolSetupCard";
import { useMyHub } from "@/hooks/useMyHub";
import { PaymentClaimsCard } from "@/components/PaymentClaimsCard";
import { pickManagerFocus, remindedWithin } from "@/lib/managerFocus";
import { AfterLessonSheet, type QueueLesson } from "@/components/AfterLessonSheet";
import { ActionItemsCard } from "@/components/ActionItemsCard";
import { StreakCard } from "@/components/StreakCard";

import { RecordPaymentSheet, type PairOption, type UnpaidLessonOption } from "@/components/RecordPaymentSheet";
import { PageFAB } from "@/components/PageFAB";
import { SkeletonHero, SkeletonList, SkeletonStatCards } from "@/components/SkeletonCard";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { lessonSourceTint } from "@/components/SourceBadge";
import { EmptyState } from "@/components/EmptyState";
import { formatPrice, PAYOUT_CURRENCY } from "@/lib/currency";
import { useHubFx } from "@/hooks/useHubFx";
import { paidIncomeInBase } from "@/lib/fx";
import { readAllPages } from "@/lib/pagedRead";
import { isBillableLesson, isStudentDebtLesson, isPayoutDueLesson, paidIncome, paidExpense, paidProfit, sumByCurrency, countLessonsMissingPrice, moneyReadIsPartial, DASHBOARD_LESSONS_CAP, DASHBOARD_MONEY_CAP, DASHBOARD_OLD_DEBT_CAP } from "@/lib/financials";
import { syncLessonToGoogleCalendar } from "@/lib/googleCalendarSync";
import { burstConfetti } from "@/lib/confetti";
import { useHaptic } from "@/hooks/useHaptic";
import { insertNotification } from "@/lib/notifications";
import { notifyGroupLessonCancelled } from "@/lib/groupLessons";
import { isPayoutDueToday, nextPayoutDate, daysSinceLastPayoutDay, type PayoutSchedule } from "@/lib/payoutSchedule";
import { getRandomEmoji, type RewardTheme } from "@/lib/rewardThemes";
import { DayClosedCelebration } from "@/components/DayClosedCelebration";
import { TopTutorBadge } from "@/components/TopTutorBadge";
import { useCoreLock } from "@/hooks/useCoreLock";
import { RemindDebtButton } from "@/components/RemindDebtButton";
import { useLastReminders } from "@/hooks/useLastReminders";
import {
  CalendarDays,
  Users,
  TrendingUp,
  Loader2,
  Video,
  AlertTriangle,
  Inbox,
  Crown,
  MessageSquare,
  UserX,
  Tag,
  CalendarPlus,
  StickyNote,
  Plus,
  HandHeart,
  Clock,
  ChevronRight,
  Bell,
  Menu,
  UserCircle,
  RefreshCw,
} from "lucide-react";
import { pairsRel } from "@/lib/pairsRel";
import { useIsSuperadmin } from "@/hooks/useIsSuperadmin";

type LessonStatus = "pending" | "scheduled" | "completed" | "cancelled";
type PaymentStatus = "paid" | "unpaid";

interface LessonRow {
  id: string;
  tutor_id: string;
  student_id: string;
  subject: string;
  starts_at: string;
  duration_minutes: number;
  status: LessonStatus;
  student_price: number;
  tutor_payout: number;
  student_payment_status: PaymentStatus;
  tutor_payout_status: PaymentStatus;
  meeting_url: string | null;
  homework: string | null;
  summary: string | null;
  student_notes: string | null;
  source: "hub" | "independent";
  /** Скасований урок зі штрафом = борг (модель 04.09) — без цього поля
   *  предикат isStudentDebtLesson «не бачить» штрафів. */
  is_cancellation_fee?: boolean;
  /** Перенесений з іншого обліку борг (імпорт 07.09): у гроші входить, у списки уроків — ні. */
  carried_over?: boolean;
  /** Груповий урок: student_id порожній, учні — в lesson_participants. */
  group_id?: string | null;
}

interface ProfileRow {
  id: string;
  first_name: string;
  last_name: string;
}


type ProfitPeriod = "all" | "month" | "week";

export default function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const haptic = useHaptic();
  const { user, roles, loading: authLoading } = useAuth();
  const { isIndependent, settings, loading: wsLoading, isTrial, isPro, trialDaysLeft, trialUntil, updateSettings } = useWorkspaceSettings();
  const coreLock = useCoreLock();
  // Важіль 2: «нагадано сьогодні о 14:20» — щоб не питати себе, чи вже нагадувала.
  const { lastRemindedAt, markReminded } = useLastReminders();
  const isManager = roles.includes("manager");
  const isTutor = roles.includes("tutor");
  const isStudent = roles.includes("student");
  const { trackPaywallClick } = usePaywallTracking();
  const [openingManagerChat, setOpeningManagerChat] = useState(false);

  // "Менеджер хабу" — open (or create) the hub tutor ↔ manager support chat,
  // using the existing chat system (start_manager_chat resolves the single
  // manager + ensures the thread; ChatsPage selects it via ?with=).
  const openManagerChat = async () => {
    trackPaywallClick("hub_manager_chat", "dashboard");
    setOpeningManagerChat(true);
    const managerId = await startManagerChat();
    setOpeningManagerChat(false);
    if (!managerId) {
      toast.error(t("dashboard.hubManagerFailed"));
      return;
    }
    navigate(managerChatPath(managerId));
  };
  const isIndependentTutor = isTutor && !isManager && isIndependent;
  // 11.09: імʼя учня на картці уроку веде в його матеріали (рішення власниці).
  // Адресу дає roleCapabilities: у хабового репетитора такої сторінки НЕМАЄ.
  const { flags } = useRoleFlags();
  // Hub tutor = tutor who belongs to a hub (not a manager, not independent).
  const isHubTutor = isTutor && !isManager && !isIndependentTutor;

  // Student-only users belong on /student-dashboard. Redirect them out of
  // the tutor/manager dashboard immediately to avoid mixed UI.
  useEffect(() => {
    if (isStudent && !isManager && !isTutor) {
      navigate("/student-dashboard", { replace: true });
    }
  }, [isStudent, isManager, isTutor, navigate]);

  // First-session redirect: new tutor (independent OR hub) → /onboarding.
  // Source of truth: Supabase onboarding_completed field. The onboarding flow itself
  // renders the role-appropriate subset of steps (hub tutors get a lighter set).
  // sessionStorage prevents repeated redirects within the same browser session
  // but a new device/browser will always redirect until onboarding is done.
  useEffect(() => {
    if (wsLoading || !user || !isTutor || isManager || !settings) return;
    if (settings.onboarding_completed) return;
    const sessionKey = `onboarding_redirected_${user.id}`;
    if (sessionStorage.getItem(sessionKey) === "1") return;
    // 15.11: людина вже сказала «Зроблю пізніше» на цьому пристрої — не тягнемо її в майстер
    // при кожному новому запуску (у застосунку з телефона sessionStorage живе до закриття,
    // тож раніше майстер вискакував щоразу). Дашборд і далі веде туди банером.
    if (onboardingDeferred(user.id)) return;
    // A12: ключ ставить сам онбординг при прибутті. `auto` — майстер знає, що людина
    // не просила його відкрити: якщо всі обовʼязкові кроки вже зроблені (хабовій предмет
    // ставить школа), він тихо завершиться й поверне на дашборд, без зайвого «Завершити →».
    navigate("/onboarding", { replace: true, state: { auto: true } });
  }, [wsLoading, user?.id, isTutor, isManager, settings, navigate]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [lessons, setLessons] = useState<LessonRow[]>([]);
  // 11.11: репетитор школи бачив на плашці «Хаб «oTutorHub»» — вшиту назву замість своєї школи
  const { hub: myHub } = useMyHub();
  const groupNames = useGroupNames(lessons); // 11.11: груповий урок підписуємо назвою групи
  // Money-only rows for the profit card / payout figures: 6 calendar months back
  // (the main `lessons` window is 30d back / 14d fwd — mid-month that hides most
  // of "last month", so mom-% and the 6-month bars were fabricated-low).
  const [moneyLessons, setMoneyLessons] = useState<LessonRow[]>([]);
  // Group lessons (student_id NULL) carry payment per-participant on lesson_participants,
  // not on the lesson row — track which ones still have an unpaid participant.
  const [groupUnpaidLessonIds, setGroupUnpaidLessonIds] = useState<Set<string>>(new Set());
  // Оплачений дохід групового уроку (сума оплат учасників) — для прибутку на дашборді.
  const [groupPaidIncome, setGroupPaidIncome] = useState<Map<string, number>>(new Map());
  const [payoutSchedules, setPayoutSchedules] = useState<Array<{ user_id: string; name: string; payout_frequency: string | null; payout_weekday: number | null; payout_monthday: number | null; payout_anchor: string | null }>>([]);
  const [payingTutor, setPayingTutor] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Record<string, string>>({});
  const [tutorCount, setTutorCount] = useState(0);
  const [studentCount, setStudentCount] = useState(0);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [tutorReferralRequestCount, setTutorReferralRequestCount] = useState(0);
  const [supportRequestCount, setSupportRequestCount] = useState(0);
  const [feedbackNewCount, setFeedbackNewCount] = useState(0);
  const { isSuperadmin } = useIsSuperadmin();
  const [studentsWithoutTutor, setStudentsWithoutTutor] = useState(0);
  // 21.11 (рішення власниці п. 3): «учень без репетитора» — одним дотиком у форму пари
  const [firstStudentWithoutTutor, setFirstStudentWithoutTutor] = useState<string | null>(null);
  // заявки зі сторінки школи (`my_hub_public_page`), ще не опрацьовані
  const [schoolLeads, setSchoolLeads] = useState<Array<{ id: string; name: string; contact: string; subject: string | null }>>([]);
  // заявки «я оплатив» (картка сама їх читає; тут — лише чи вони є)
  const [claimsCount, setClaimsCount] = useState(0);
  const [studentTutorCount, setStudentTutorCount] = useState(0);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [walletPair, setWalletPair] = useState<{ tutor_id: string; student_id: string; tutor_name: string; student_name: string } | null>(null);
  // 21.09: «ставку не задано» на картці — дія, а не напис: форма ставки репетитора
  // з цим репетитором і предметом уроку; після збереження список перечитується.
  const [rateFor, setRateFor] = useState<{ tutorId: string; subject: string | null; group?: boolean } | null>(null);
  const setRateOf = (lesson: { tutor_id: string; subject?: string | null; source?: string | null; group_id?: string | null }) =>
    isManager && lesson.source !== "independent"
      // груповий урок веде в поле «за групове заняття», а не в ставку за предмет
      ? () => setRateFor({ tutorId: lesson.tutor_id, subject: lesson.group_id ? null : lesson.subject ?? null, group: !!lesson.group_id })
      : undefined;
  /* Аудит шляхів 24.09 (§4): у самостійного репетитора урок без ЦІНИ УЧНЯ не був
     позначений ніяк. Ціна живе в його формі учня, тож дія веде туди —
     `/my-students?open=<учень>&price=1` відкриває саму форму, а не аркуш. */
  const setPriceOf = (lesson: { student_id: string | null; source?: string | null }) =>
    /* Право рахується матрицею (`ownStudents` = «свої учні й свої ціни»), а не
       голим прапорцем: сторінка /my-students відкрита лише самостійному, і
       менеджера вона однаково відкинула б на дашборд. */
    canSee("ownStudents", flags) && lesson.student_id && lesson.source === "independent"
      ? () => navigate(`/my-students?open=${lesson.student_id}&price=1`)
      : undefined;
  const [aiNotesOpen, setAiNotesOpen] = useState(false);
  const [closeDayOpen, setCloseDayOpen] = useState(false);
  const [paymentSheetOpen, setPaymentSheetOpen] = useState(false);
  const [paymentPairs, setPaymentPairs] = useState<PairOption[]>([]);
  const [paymentUnpaid, setPaymentUnpaid] = useState<UnpaidLessonOption[]>([]);
  // Pending-payment cards currently animating OUT (marked paid) — kept rendered briefly
  // so the manager SEES them leave instead of an instant vanish.
  const [exitingPay, setExitingPay] = useState<Record<string, any>>({});
  const [openLessonId, setOpenLessonId] = useState<string | null>(null);
  // Default to THIS MONTH — the profit bubble is a "this month" metric, not lifetime
  // ("За весь час" misread as monthly). Applies to every role's profit card.
  const [profitPeriod, setProfitPeriod] = useState<ProfitPeriod>("month");
  const [myStudentCount, setMyStudentCount] = useState<number | null>(null);
  // Hub tutor (source "hub", in a hub): own payout schedule + own per-lesson rate
  // + count of hub students. PRIVACY: never load/derive student_price or hub margin.
  const [hubPayoutSchedule, setHubPayoutSchedule] = useState<PayoutSchedule | null>(null);
  const [hubRate, setHubRate] = useState<number | null>(null);
  const [hubStudentCount, setHubStudentCount] = useState<number | null>(null);
  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [quickLessonOpen, setQuickLessonOpen] = useState(false);
  const [showDayClosed, setShowDayClosed] = useState(false);
  const [dayClosedCount, setDayClosedCount] = useState(0);
  const [topPercentile, setTopPercentile] = useState<number | null>(null);
  // №14 (ідеї 01.09): учні, чия серія уроків триває ЗА межами 14-денного вікна
  // дашборда — для них задачу «серія закінчується» не показуємо.
  const [seriesBeyondIds, setSeriesBeyondIds] = useState<Set<string>>(new Set());

  const [defaultMeetingUrls, setDefaultMeetingUrls] = useState<Record<string, string>>({});
  const [pairCurrency, setPairCurrency] = useState<Record<string, string>>({});
  /* 06.11 — «не прочитав» ≠ «нічого немає» (правило 22.09), тепер і на «Мій
     день». Обидва грошові запити мають стелю; якщо в неї впертися, борг на
     екрані МЕНШИЙ за справжній, і дашборд розходиться з «Фінансами» — власниця
     вже ловила це на живому: «у базі 850 ₴, у застосунку 500 ₴». Мовчки
     показувати менше — не можна; «Усі оплачені ☀️» при неповному читанні —
     тим паче. */
  const [debtPartial, setDebtPartial] = useState(false);

  // 01.11 (Рада 26.10, п. 5; рішення власниці): серії днів, «рятівники», рівні й
  // афірмації на головному екрані репетиторки ВИМКНЕНО — людина з 19
  // неоплаченими уроками не хоче бачити «0 рятівники». Нарахування лишається в
  // базі (бейджі/серії дають дні Pro), з екрана прибрано лише показ.
  // 15.11: прапорець один на весь застосунок (онбординг, кабінет учня, меню) — src/lib/gamification.
  const SHOW_GAMIFICATION = GAMIFICATION_VISIBLE;
  // Gamification: badge unlock toasts + streak card + referral nudge counters
  const gamification = useTutorGamification();
  const { badges, loading: gamificationLoading, streak, level } = gamification;

  // Onboarding bonus progress for "Що зробити далі" section
  const obProgress = useOnboardingProgress();
  // A10/C4: «прибрані» плитки живуть у ПРОФІЛІ (dismissed_tasks) — синк між
  // пристроями. localStorage читається один раз як міграція старих дісмісів.
  const [skippedTasks, setSkippedTasks] = useState<string[]>([]);
  useEffect(() => {
    const db: string[] = (((settings as any)?.dismissed_tasks ?? []) as string[]);
    let legacy: string[] = [];
    try { legacy = JSON.parse(localStorage.getItem("ob_skipped_dashboard") ?? "[]"); } catch { legacy = []; }
    const merged = Array.from(new Set([...db, ...legacy]));
    setSkippedTasks(merged);
    if (legacy.length) {
      if (merged.length !== db.length) void updateSettings({ dismissed_tasks: merged } as any);
      localStorage.removeItem("ob_skipped_dashboard");
    }
  }, [(settings as any)?.dismissed_tasks]);
  const skipTask = async (action: string) => {
    const prev = skippedTasks;
    const next = Array.from(new Set([...prev, action]));
    setSkippedTasks(next); // оптимістично
    const err = await updateSettings({ dismissed_tasks: next } as any);
    if (err) setSkippedTasks(prev); // тихий реверт — плитка повернеться
  };

  // Pull-to-refresh on mobile
  const dataVersion = useDataVersion(); // C3
  const { isPulling, pullProgress } = usePullToRefresh(() => loadData());
  useBadgeUnlockToasts(badges, gamificationLoading);

  // №2 (ідеї 01.09): видача ачівок. До цього в репозиторії не існувало ЖОДНОГО
  // запису в tutor_badges — сітка /achievements була порожня в усіх назавжди.
  // RPC ідемпотентний (ON CONFLICT DO NOTHING), тож смілива стратегія: кличемо
  // при кожному відкритті дашборда і після кожної зміни даних (dataVersion —
  // завершення уроку, оплата). Чекаємо, поки перший список бейджів завантажиться:
  // useBadgeUnlockToasts спершу синхронізує «бачене», і аж потім свіжий бейдж
  // прилітає як приємний тост, а не ковтається як «старий».
  useAwardBadges(!!user && isTutor && !isManager && !gamificationLoading, gamification.refresh);

  // "Сьогодні день X твоєї серії" — once per day greeting
  useEffect(() => {
    if (!SHOW_GAMIFICATION) return;
    if (!streak || !user || !isTutor || gamificationLoading) return;
    if ((streak.current_streak ?? 0) <= 0) return;
    const todayKey = `streak_greeted_${user.id}_${new Date().toDateString()}`;
    if (localStorage.getItem(todayKey)) return;
    localStorage.setItem(todayKey, todayKey);
    const count = streak.current_streak;
    toast(t("tutorDelight.streakDayToast", { count }), {
      description: count >= 7
        ? t("tutorDelight.streakDayDesc7plus")
        : t("tutorDelight.streakDayDesc"),
      icon: "🔥",
    });
  }, [streak?.current_streak, user?.id, isTutor, gamificationLoading]);
  /* 21.11 (рішення власниці п. 3): нова заявка зі сторінки школи — одна з головних дій
     «Мого дня» менеджера (досі її було видно лише в профілі й у дзвіночку). Функції може
     ще не бути в базі — тоді заявок просто немає. */
  useEffect(() => {
    if (!user || !isManager) return;
    let alive = true;
    void (supabase.rpc as any)("my_hub_public_page").then(({ data, error }: { data: { leads?: unknown } | null; error: unknown }) => {
      if (!alive || error || !data) return;
      const leads = Array.isArray(data.leads) ? (data.leads as Array<{ id: string; name: string; contact: string; subject: string | null; status: string }>) : [];
      setSchoolLeads(leads.filter((l) => l.status === "new").map(({ id, name, contact, subject }) => ({ id, name, contact, subject })));
    }, () => {});
    return () => { alive = false; };
  }, [user?.id, isManager, dataVersion]);

  const [referralInvitedCount, setReferralInvitedCount] = useState(0);
  useEffect(() => {
    if (!user || !isIndependentTutor) return;
    supabase
      .from("referrals")
      .select("id", { count: "exact", head: true })
      .eq("referrer_id", user.id)
      .then(({ count }) => setReferralInvitedCount(count ?? 0));
  }, [user?.id, isIndependentTutor, dataVersion]);

  // Announce the monthly recap card on the 1st-7th of each month.
  // Without this, tutors often never notice the "Твій <місяць>" share-card.
  useEffect(() => {
    if (!user || !isIndependentTutor) return;
    const today = new Date();
    if (today.getDate() > 7) return;
    const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const seenKey = `monthly_recap_announced_${monthKey}`;
    if (localStorage.getItem(seenKey) === "1") return;
    const months = t("dashboardExtra.months").split(",");
    const prevMonthIdx = today.getMonth() === 0 ? 11 : today.getMonth() - 1;
    import("sonner").then(({ toast }) => {
      toast(t("monthlySummaryExtra.readyToast", { month: months[prevMonthIdx] }), {
        description: t("dashboardExtra.monthlySummaryDesc"),
        action: {
          label: t("dashboardExtra.monthlySummaryBtn"),
          onClick: () => {
            const el = document.getElementById("monthly-summary-anchor");
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          },
        },
      });
    });
    localStorage.setItem(seenKey, "1");
  }, [user?.id, isIndependentTutor, dataVersion]);

  // FIX (2026-07-28): the big loadData() runs only on [user?.id] and races
  // useWorkspaceSettings — on first run isIndependent is still false, so the
  // independent tutor's student-count query resolved as a noop and the "Учні"
  // dashboard bubble showed 0 forever (state stayed null; the effect never
  // re-ran when the role flag settled). Load role-scoped numbers here, keyed on
  // the SETTLED flags. Queries mirror the loadData batch exactly.
  useEffect(() => {
    if (!user || wsLoading) return;
    if (isIndependentTutor) {
      // Рахуємо РІВНО те, що бачить вкладка «Активні» на /my-students:
      // унікальні учні, source='independent', без archived_at. Рядки (кілька
      // предметів = кілька рейтів) і архівні сюди не потрапляють.
      supabase
        .from("student_rates")
        .select("student_id, archived_at")
        .eq("tutor_id", user.id)
        .eq("source", "independent")
        .then(({ data }) => {
          const ids = new Set((data ?? []).filter((r: any) => !r.archived_at).map((r: any) => r.student_id));
          setMyStudentCount(ids.size);
        });
    } else if (isHubTutor) {
      void pairsRel().then((rel) => supabase
        .from(rel)
        .select("student_id", { count: "exact", head: true })
        .eq("tutor_id", user.id)
        .neq("source", "independent")
        .then(({ count }) => setHubStudentCount(count ?? 0)));
    }
  }, [user?.id, wsLoading, isIndependentTutor, isHubTutor]);

  const openPaymentSheet = async () => {
    if (!user) return;
    setPaymentSheetOpen(true);
    // Load the tutor's student pairs (all sources) + unpaid billable lessons.
    const [{ data: rates }, { data: details }] = await Promise.all([
      supabase
        .from(await pairsRel())
        .select("tutor_id, student_id, price_per_lesson, currency, archived_at")
        .eq("tutor_id", user.id),
      // Read via lessons_visible (security_invoker view): for a HUB tutor it returns
      // student_price = NULL and student_payment_status = NULL, so the unpaid filter
      // matches nothing — a hub tutor never receives the hub's student_price here.
      supabase
        .from("lessons_visible")
        .select("id, starts_at, subject, student_id, tutor_id, status, student_price, student_payment_status")
        .eq("tutor_id", user.id)
        .eq("student_payment_status", "unpaid")
        // Модель боргу 04.09: скасоване ЗІ ШТРАФОМ — теж борг (сюди ж лягають
        // перенесені борги з імпорту, 07.09). Просте «не cancelled» їх губило.
        .or("status.neq.cancelled,is_cancellation_fee.eq.true")
        .neq("status", "pending")
        .limit(200),
    ]);

    const activeRates = (rates ?? []).filter((r: { archived_at: string | null }) => !r.archived_at);
    const studentIds = Array.from(new Set(activeRates.map((r: { student_id: string }) => r.student_id)));
    // Fetch any names we don't already have cached in `profiles`.
    const missing = studentIds.filter((id) => !profiles[id]);
    const nameOf: Record<string, string> = { ...profiles };
    if (missing.length) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, first_name, last_name")
        .in("id", missing);
      (profs ?? []).forEach((p: { id: string; first_name: string | null; last_name: string | null }) => {
        nameOf[p.id] = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim() || "—";
      });
    }

    const rateByStudent = new Map<string, number>();
    const currencyByStudent = new Map<string, string>();
    activeRates.forEach((r: { student_id: string; price_per_lesson: number | null; currency?: string | null }) => {
      if (!rateByStudent.has(r.student_id)) rateByStudent.set(r.student_id, Number(r.price_per_lesson ?? 0));
      if (r.currency && !currencyByStudent.has(r.student_id)) currencyByStudent.set(r.student_id, r.currency);
    });

    const pairs: PairOption[] = studentIds
      .map((sid) => ({
        tutor_id: user.id,
        student_id: sid,
        tutor_name: nameOf[user.id] ?? "",
        student_name: nameOf[sid] ?? "—",
        rate: rateByStudent.get(sid),
        currency: currencyByStudent.get(sid),
      }))
      .sort((a, b) => a.student_name.localeCompare(b.student_name, "uk"));
    setPaymentPairs(pairs);

    const unpaid: UnpaidLessonOption[] = ((details ?? []) as Array<{
      id: string; starts_at: string; subject: string; student_id: string; tutor_id: string; student_price: number | null;
    }>).map((d) => ({
      id: d.id,
      subject: d.subject,
      starts_at: d.starts_at,
      student_price: Number(d.student_price ?? 0),
      student_id: d.student_id,
      tutor_id: d.tutor_id,
      currency: currencyByStudent.get(d.student_id),
    }));
    setPaymentUnpaid(unpaid);
  };

  const markPaymentLessonPaid = async (lessonId: string) => {
    // B3: раніше результат ігнорувався — урок зникав зі списку неоплачених,
    // а оплата в БД могла не записатись. Тихий фальшивий успіх на грошах.
    const { error } = await updateLessonDetailsSafe(lessonId, {
      student_payment_status: "paid",
      student_paid_at: new Date().toISOString(),
    });
    if (error) {
      haptic.error();
      toast.error(t("dashboardExtra.paymentFailed"));
      return; // рядок лишається в списку — правда важливіша за красу
    }
    setPaymentUnpaid((prev) => prev.filter((l) => l.id !== lessonId));
    loadData();
  };

  const loadData = async () => {

    setLoadError(false);
    // Wait for auth to finish — prevents new users from seeing stale/other users' data
    if (!user || authLoading) return;
    // New user with no roles yet — don't load — show empty state
    if (roles.length === 0) { setLoading(false); return; }

    let listCut = false;
    const [
      { data: lessonsData, error: lessonsError },
      { data: profilesData },
      { data: rolesData },
      { data: requestRows },
      { data: ratesData },
      { data: defaultsData },
      { data: ratesCurrencyData },
      { data: moneyLessonsData },
      { data: oldDebtsData },
    ] = await Promise.all([
      (async () => {
        // Перенесені борги (carried_over, 07.09) — залишки старого обліку, не
        // уроки: у списках і лічильниках дашборда їх немає (гроші беруться з
        // moneyLessonsData нижче). До міграції колонки немає — фолбек без неї.
        const run = (withCarried: boolean) => {
          let q = supabase
            .from("lessons_visible")
            .select(("id, tutor_id, student_id, group_id, subject, starts_at, duration_minutes, status, student_price, tutor_payout, student_payment_status, tutor_payout_status, meeting_url, homework, summary, student_notes, source, is_cancellation_fee" + (withCarried ? ", carried_over" : "")) as any)
            ;
          if (isManager) q = (q as any).neq("source", "independent");
          return q;
        };
        /* 17.11, обʼємна перевірка (школа на 150 учнів, 180 уроків на тиждень): одне читання
           «−30…+14 днів, перші 150 від найстарішого» віддавало уроки місячної давності, а до
           сьогоднішніх не доходило — «Мій день» казав «0 уроків сьогодні · вільний день» при 30
           уроках у розкладі. Тепер два читання: СЬОГОДНІ Й НАЙБЛИЖЧІ (від початку дня вперед,
           найближчий перший) і НЕДАВНІ МИНУЛІ (найсвіжіший перший). Сьогоднішній день
           потрапляє в перше читання за побудовою, скільки б уроків не було позаду. */
        const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
        const both = async (withCarried: boolean) => {
          const [up, past] = await Promise.all([
            run(withCarried)
              .gte("starts_at", dayStart.toISOString())
              .lte("starts_at", new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString())
              .order("starts_at", { ascending: true }).order("id")
              .limit(DASHBOARD_LESSONS_CAP),
            run(withCarried)
              .gte("starts_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
              .lt("starts_at", dayStart.toISOString())
              .order("starts_at", { ascending: false }).order("id")
              .limit(DASHBOARD_LESSONS_CAP),
          ]);
          // список уперся у стелю — лічильники, що рахуються з нього («Очікують оплати»), неповні
          listCut = (up.data ?? []).length >= DASHBOARD_LESSONS_CAP || (past.data ?? []).length >= DASHBOARD_LESSONS_CAP;
          return { data: [...((up.data ?? []) as any[]), ...((past.data ?? []) as any[])], error: up.error ?? past.error };
        };
        const res = await both(true);
        if (!res.error) return { ...res, data: res.data.filter((l) => l.carried_over !== true) };
        return both(false);
      })(),
      // 17.11: було «перші 300 людей» — у школі більшій за це імена решти зникали
      readAllPages<any>((from, to) => supabase.from("profiles").select("id, first_name, last_name").order("id").range(from, to), { cap: 5000 }),
      supabase.from("user_roles").select("user_id, role"),
      isManager
        ? supabase.from("availability_requests").select("id").eq("status", "open")
        : Promise.resolve({ data: [] as any[] }),
      isManager
        ? supabase.from(await pairsRel()).select("student_id")
        : Promise.resolve({ data: [] as any[] }),
      supabase
        .from("tutor_student_defaults")
        .select("tutor_id, student_id, default_meeting_url"),
      supabase
        .from(await pairsRel())
        .select("tutor_id, student_id, currency"),
      (() => {
        // Money-only window: from the 1st of the month 5 months ago (6 calendar
        // buckets for the bars + a full "last month" for mom-%) to +14d.
        const mStart = new Date();
        mStart.setMonth(mStart.getMonth() - 5, 1);
        mStart.setHours(0, 0, 0, 0);
        const until = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
        return readAllPages<any>((from, to) => {
          let q = supabase
            .from("lessons_visible")
            .select("id, tutor_id, student_id, starts_at, status, student_price, tutor_payout, student_payment_status, tutor_payout_status, source, is_cancellation_fee, student_paid_at, currency")
            .gte("starts_at", mStart.toISOString())
            .lte("starts_at", until);
          if (isManager) q = (q as any).neq("source", "independent");
          return q.order("starts_at", { ascending: false }).order("id").range(from, to);
        }, { cap: DASHBOARD_MONEY_CAP });
      })(),
      (() => {
        // 01.11 (Рада 26.10, п. 3 — «три правди про борг»): «Мій день» дивився лише
        // на −30/+14 днів і при 10 200 ₴ боргу казав «Усі уроки оплачені 🎉».
        // Борг не має періоду (модель 04.09): дочитуємо ВСІ неоплачені проведені
        // (і штрафи, і перенесені) старші за вікно — та сама правда, що у «Фінансах».
        let q = supabase
          .from("lessons_visible")
          .select("id, tutor_id, student_id, group_id, subject, starts_at, duration_minutes, status, student_price, tutor_payout, student_payment_status, tutor_payout_status, meeting_url, homework, summary, student_notes, source, is_cancellation_fee, carried_over")
          .lt("starts_at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString())
          .in("status", ["completed", "cancelled"])
          .neq("student_payment_status", "paid")
          .limit(DASHBOARD_OLD_DEBT_CAP);
        if (isManager) q = (q as any).neq("source", "independent");
        return q.order("starts_at", { ascending: false }).order("id");
      })(),
    ]);

    if (lessonsError) {
      // Аудит 01.09: був лише тост, який зникав за 4 секунди, а екран лишався
      // з «Прибуток 0 ₴» і «Репетиторів 0» — тобто впевнено брехав нулями.
      setLoadError(true);
      setLoading(false);
      return;
    }

    const currencyMap: Record<string, string> = {};
    ((ratesCurrencyData ?? []) as Array<{ tutor_id: string; student_id: string; currency: string | null }>).forEach((r) => {
      currencyMap[`${r.tutor_id}:${r.student_id}`] = r.currency ?? "UAH";
    });
    setPairCurrency(currencyMap);


    const profileMap: Record<string, string> = {};
    (profilesData as ProfileRow[] | null ?? []).forEach((profile) => {
      profileMap[profile.id] = `${profile.first_name} ${profile.last_name}`.trim() || t("shared.noName");
    });

    const defaultsMap: Record<string, string> = {};
    ((defaultsData ?? []) as Array<{
      tutor_id: string;
      student_id: string;
      default_meeting_url: string | null;
    }>).forEach((d) => {
      if (d.default_meeting_url && d.default_meeting_url.trim()) {
        defaultsMap[`${d.tutor_id}:${d.student_id}`] = d.default_meeting_url.trim();
      }
    });
    setDefaultMeetingUrls(defaultsMap);

    const roleRows = (rolesData ?? []) as Array<{ user_id: string; role: string }>;
    const tutorIds = roleRows.filter((r) => r.role === "tutor").map((r) => r.user_id);
    const studentIds = roleRows.filter((r) => r.role === "student").map((r) => r.user_id);
    setTutorCount(tutorIds.length);
    setStudentCount(studentIds.length);
    setPendingRequestCount((requestRows ?? []).length);

    setProfiles(profileMap);
    const uniqueLessons = Array.from(
      new Map([...((lessonsData ?? []) as LessonRow[]), ...((oldDebtsData ?? []) as LessonRow[])].map((l) => [l.id, l])).values()
    ).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    setLessons(uniqueLessons);
    setMoneyLessons(((moneyLessonsData ?? []) as any[]) as LessonRow[]);
    setDebtPartial(listCut || moneyReadIsPartial({ money: (moneyLessonsData ?? []).length, oldDebts: (oldDebtsData ?? []).length }));
    const groupLessonIds = uniqueLessons.filter((l) => !l.student_id).map((l) => l.id);
    /* 11.11: прибуток на дашборді не рахував групові уроки взагалі — ні оплат учасників,
       ні виплати репетитору, тож «Мій день» і «Фінанси» показували різний прибуток тій
       самій школі. Дохід групового живе по учасниках; дочитуємо оплачене за те саме
       грошове вікно. Збій читання → груповий урок у прибуток не входить зовсім (як було),
       а не входить однією виплатою без доходу. */
    void (async () => {
      const ids = ((moneyLessonsData ?? []) as any[]).filter((l) => !l.student_id).map((l) => l.id as string);
      const sums = new Map<string, number>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await (supabase.from("lesson_participants_visible" as any) as any)
          .select("lesson_id, student_price")
          .in("lesson_id", ids.slice(i, i + 200))
          .eq("student_payment_status", "paid");
        if (error) { setGroupPaidIncome(new Map()); return; }
        ((data ?? []) as any[]).forEach((p) => sums.set(p.lesson_id, (sums.get(p.lesson_id) ?? 0) + Number(p.student_price ?? 0)));
      }
      ids.forEach((id) => { if (!sums.has(id)) sums.set(id, 0); });
      setGroupPaidIncome(sums);
    })();

    // ONE follow-up round-trip: these role-gated queries are mutually independent —
    // they used to run as 4-6 serial awaits, so a manager's first paint paid every
    // network latency in sequence. Skipped roles resolve to an inert placeholder.
    const noop = Promise.resolve({ data: null, error: null, count: null } as any);
    const [trCountRes, srCountRes, fbCountRes, myRatesRes, gPartsRes, schedRes, myCountRes, hubTdRes, hubCountRes] =
      await Promise.all([
        isManager
          /* 24.10: дашборд рахував open + in_progress («5 запитів»), а сторінка
             «Запити на репетиторів» у заголовку — лише open («4 нових запити»).
             Два екрани про те саме з різними числами. Текст задачі обіцяє
             «учні залишили заявку — підберіть фахівця», тобто саме ті, що ЩЕ
             чекають підбору: беремо open, і числа збігаються. */
          ? supabase.from("tutor_referral_requests").select("id", { count: "exact", head: true }).eq("status", "open")
          : noop,
        isManager
          ? supabase.from("subscription_requests").select("id", { count: "exact", head: true }).in("status", ["new", "in_progress"])
          : noop,
        isManager
          ? supabase.from("feedback_submissions").select("id", { count: "exact", head: true }).eq("status", "new")
          : noop,
        isStudent && !isManager && !isTutor
          ? supabase.from(await pairsRel()).select("tutor_id").eq("student_id", user.id)
          : noop,
        // Group lessons have no shared lesson_details row; their pending state lives on
        // lesson_participants — flag loaded group lessons with ≥1 unpaid participant.
        groupLessonIds.length
          ? (supabase.from("lesson_participants_visible" as any) as any).select("lesson_id, student_payment_status").in("lesson_id", groupLessonIds).eq("student_payment_status", "unpaid")
          : noop,
        isManager
          ? supabase.from("tutor_details").select("user_id, payout_frequency, payout_weekday, payout_monthday, payout_anchor").not("payout_frequency", "is", null)
          : noop,
        isIndependentTutor
          ? supabase.from(await pairsRel()).select("student_id", { count: "exact", head: true }).eq("tutor_id", user.id).eq("source", "independent")
          : noop,
        // Hub tutor: own payout schedule + own rate (tutor_details is keyed by user_id
        // and holds ONLY the tutor's own data — no student_price / hub margin here).
        isHubTutor
          ? supabase.from("tutor_details").select("rate_per_lesson, payout_frequency, payout_weekday, payout_monthday, payout_anchor").eq("user_id", user.id).maybeSingle()
          : noop,
        isHubTutor
          ? supabase.from(await pairsRel()).select("student_id", { count: "exact", head: true }).eq("tutor_id", user.id).neq("source", "independent")
          : noop,
      ]);

    if (isManager) {
      setTutorReferralRequestCount(trCountRes.count ?? 0);
      setSupportRequestCount(srCountRes.count ?? 0);
      setFeedbackNewCount(fbCountRes.count ?? 0);
      const linkedStudentIds = new Set<string>();
      ((ratesData ?? []) as Array<{ student_id: string }>).forEach((r) =>
        linkedStudentIds.add(r.student_id)
      );
      const unassigned = studentIds.filter((id) => !linkedStudentIds.has(id));
      setStudentsWithoutTutor(unassigned.length);
      setFirstStudentWithoutTutor(unassigned[0] ?? null);
    }

    if (isStudent && !isManager && !isTutor) {
      const lessonRows = ((lessonsData ?? []) as LessonRow[]).filter((l) => l.student_id === user.id);
      const fromLessons = new Set(lessonRows.map((l) => l.tutor_id));
      ((myRatesRes.data ?? []) as any[]).forEach((r: any) => fromLessons.add(r.tutor_id));
      setStudentTutorCount(fromLessons.size);
    }

    setGroupUnpaidLessonIds(
      new Set((((gPartsRes.data ?? []) as Array<{ lesson_id: string }>)).map((p) => p.lesson_id))
    );

    if (isManager) {
      const sched = (schedRes.data ?? null) as any[] | null;
      // schedRes.error covers the schedule columns not existing yet — degrade quietly.
      if (!schedRes.error && sched && sched.length) {
        const ids = sched.map((r) => r.user_id);
        const { data: profs } = await supabase.from("profiles").select("id, first_name, last_name").in("id", ids);
        const nameMap: Record<string, string> = {};
        (profs ?? []).forEach((pr: any) => { nameMap[pr.id] = `${pr.first_name ?? ""} ${pr.last_name ?? ""}`.trim() || t("roles.tutor"); });
        setPayoutSchedules(sched.map((r) => ({ ...r, name: nameMap[r.user_id] ?? t("roles.tutor") })));
      } else {
        setPayoutSchedules([]);
      }
    }

    if (isIndependentTutor) {
      setMyStudentCount(myCountRes.count ?? 0);
    }

    if (isHubTutor) {
      const td = hubTdRes.data as any;
      if (hubTdRes.error) {
        // Колонки графіка ще не створені — тихо пропускаємо.
        setHubPayoutSchedule(null);
      } else if (td) {
        setHubRate(td.rate_per_lesson != null ? Number(td.rate_per_lesson) : null);
        setHubPayoutSchedule({
          payout_frequency: td.payout_frequency ?? null,
          payout_weekday: td.payout_weekday ?? null,
          payout_monthday: td.payout_monthday ?? null,
          payout_anchor: td.payout_anchor ?? null,
        });
      }
      setHubStudentCount(hubCountRes.count ?? 0);
    }

    // №5 (ідеї 01.09): перцентиль рахує БД, а не телефон. Старий код тягнув
    // уроки «всіх» репетиторів — але під RLS бачив ЛИШЕ свої (tutorsAbove
    // завжди 0), а user_roles повертав тільки власну роль (totalTutors=1),
    // тож бейдж не показувався нікому ніколи. RPC — SECURITY DEFINER і рахує
    // чесно по всій платформі, одним викликом замість трьох запитів.
    if (isTutor && !isManager) {
      const now = new Date();
      const [{ data: ms, error: msErr }, beyondRes] = await Promise.all([
        supabase.rpc("get_tutor_monthly_summary", {
          _tutor_id: user.id, _year: now.getFullYear(), _month: now.getMonth() + 1,
        }),
        // №14: чи є в пари уроки ДАЛІ, ніж бачить вікно дашборда (+14 днів).
        supabase.from("lessons_visible").select("student_id")
          .eq("status", "scheduled")
          .gt("starts_at", new Date(Date.now() + 14 * 86400000).toISOString())
          .limit(500),
      ]);
      if (!msErr && ms) {
        const pct = (ms as any).top_percentile;
        const active = Number((ms as any).total_active_tutors ?? 0);
        // «Топ-10%» має сенс лише коли є з ким порівнюватись (5+ активних).
        setTopPercentile(typeof pct === "number" && active >= 5 ? pct : null);
      }
      if (!beyondRes.error) {
        setSeriesBeyondIds(new Set(
          ((beyondRes.data ?? []) as Array<{ student_id: string | null }>)
            .map((r) => r.student_id).filter(Boolean) as string[],
        ));
      }
    }

    setLoading(false);
  };

  const { complete: flowComplete, cancel: flowCancel } = useLessonStatus();
  const updateStatus = async (lessonId: string, newStatus: LessonStatus) => {
    const lesson = lessons.find((l) => l.id === lessonId);
    if (!lesson) return;
    if (newStatus === "completed") {
      const completedBefore = lessons.filter((l) => l.status === "completed").length;
      const firstKey = user ? `first_lesson_done_${user.id}` : "";
      const isFirstLesson = !!firstKey && completedBefore === 0 && !localStorage.getItem(firstKey);
      const canMarkPay = lesson.student_payment_status !== "paid" &&
        (isManager || (lesson.tutor_id === user?.id && lesson.source === "independent"));
      const ok = await flowComplete(lesson as any, {
        canMarkPay,
        onMarkPaid: () => updatePayment(lessonId, "student_payment_status", "paid" as PaymentStatus),
        streakCount: streak?.current_streak ?? null,
        onXp: () => gamification.refresh(),
        firstLesson: isFirstLesson,
      });
      if (!ok) return;
      if (isFirstLesson && firstKey) localStorage.setItem(firstKey, "1");
      obProgress.refetch(); // A16
    } else if (newStatus === "cancelled") {
      const ok = await flowCancel(lesson as any);
      if (!ok) return;
    } else {
      const { error } = await setLessonStatus(lessonId, newStatus as import("@/lib/lessonActions").LessonStatus);
      if (error) { toast.error(t("dashboardExtra.statusChangeFailed")); return; }
    }
    const updatedLessons = lessons.map((l) => (l.id === lessonId ? { ...l, status: newStatus } : l));
    setLessons(updatedLessons);

    // Day-closed celebration — check if all today's lessons are done
    if ((newStatus === "completed" || newStatus === "cancelled") && isTutor && user) {
      const todayStr = new Date().toDateString();
      const storageKey = `day_closed_${user.id}_${todayStr}`;
      if (!localStorage.getItem(storageKey)) {
        const todayLessons = updatedLessons.filter((l) => {
          const lessonTutor = isTutor && !isManager ? l.tutor_id === user.id : true;
          return new Date(l.starts_at).toDateString() === todayStr && lessonTutor;
        });
        const allDone =
          todayLessons.length > 0 &&
          todayLessons.every((l) => l.status === "completed" || l.status === "cancelled");
        if (allDone) {
          localStorage.setItem(storageKey, "1");
          const completedCount = todayLessons.filter((l) => l.status === "completed").length;
          setDayClosedCount(completedCount);
          setShowDayClosed(true);
        }
      }
    }
  };

  const updatePayment = async (
    lessonId: string,
    field: "student_payment_status" | "tutor_payout_status",
    value: PaymentStatus,
  ) => {
    // Замок 05.09: позначення оплат — ядро, лише з підпискою/тріалом.
    if (coreLock.locked) { coreLock.openPaywall(); return; }
    // Group lessons have no shared lesson_details row — per-participant payments are
    // marked in the lesson dialog (lesson_participants). Never write a bogus shared row.
    const lesson = lessons.find((l) => l.id === lessonId);
    // 13.11: мовчазний return робив «💼 … До виплати» на груповому уроці мертвою кнопкою.
    // Виплата за групове — на уроці (11.11), позначаємо її; оплати учасників — у картці уроку.
    if (!lesson) return;
    if (!lesson.student_id && field === "student_payment_status") { setOpenLessonId(lessonId); return; }
    const paidAtField = field === "student_payment_status" ? "student_paid_at" : "tutor_paid_at";
    // OPTIMISTIC + HAPTIC FIRST so the tap is felt and seen INSTANTLY (no dead ~2s wait
    // while the DB round-trips, then a confusing blink). Revert if the write fails.
    const prevLessons = lessons;
    const prevMoney = moneyLessons; // B7: бабл «Прибуток» живе з цього масиву
    setLessons((prev) => prev.map((l) => (l.id === lessonId ? { ...l, [field]: value } : l)));
    setMoneyLessons((prev) => prev.map((l) => (l.id === lessonId ? { ...l, [field]: value } : l)));
    if (value === "paid") haptic.success();
    else haptic.tap();
    const { error } =
      field === "student_payment_status"
        ? await updateLessonDetailsSafe(lessonId, {
            student_payment_status: value,
            student_paid_at: value === "paid" ? new Date().toISOString() : null,
          })
        : await supabase.rpc("set_lesson_tutor_payout_status", { _lesson_id: lessonId, _status: value });
    if (error) {
      setLessons(prevLessons); // revert the optimistic change
      setMoneyLessons(prevMoney);
      haptic.error();
      toast.error(t("dashboardExtra.paymentFailed"));
      return;
    }
    // Аудит 05.09: зняття позначки — окрема подія, не друга «оплата» в метриці
    logEvent(value === "paid" ? "payment_marked" : "payment_unmarked", { field }); // C6
    bumpDataVersion(); // C3
    obProgress.refetch(); // A16: оплата впливає на чекліст
    if (value === "paid" && field === "student_payment_status" && lesson) {
      if (lesson.student_price > 0) {
        const firstName = profiles[lesson.student_id]?.split(" ")[0] ?? t("shared.student");
        const currency = pairCurrency[`${lesson.tutor_id}:${lesson.student_id}`] ?? "UAH";
        toast.success(
          t("dashboardExtra.paymentReceivedToast", {
            amount: formatPrice(lesson.student_price, currency, { decimals: 0 }),
            name: firstName,
          }),
          {
            description: t("dashboardExtra.paymentCheckFinances"),
            // 04.09: дія тосту — «Скасувати», не «Фінанси». Відкликати помилкове
            // позначення важливіше за перехід; у фінанси є меню.
            action: {
              label: t("dashboardExtra.undo"),
              onClick: () => { void updatePayment(lessonId, field, "unpaid" as PaymentStatus); },
            },
            duration: 8000,
          }
        );
      }
    }
    if (value === "paid" && field === "tutor_payout_status" && lesson?.tutor_id) {
      // 21.11: виплата — у валюті школи, не у валюті учня (учениця платить у євро → «€300» репетиторові)
      const amount = formatPrice(lesson.tutor_payout, PAYOUT_CURRENCY, { decimals: 0 });
      insertNotification({
        userId: lesson.tutor_id,
        type: "payout_confirmed",
        title: t("notifications.payoutConfirmedTitle", { amount }),
        link: "/finances",
      });
      // 04.09: виплата репетитору — теж із «Скасувати». Помилковий тап на виплаті
      // раніше не мав дороги назад із того ж екрана.
      const tutorFirst = profiles[lesson.tutor_id]?.split(" ")[0] ?? "";
      toast.success(t("dashboardExtra.payoutMarkedToast", { amount, name: tutorFirst }), {
        action: {
          label: t("dashboardExtra.undo"),
          onClick: () => { void updatePayment(lessonId, field, "unpaid" as PaymentStatus); },
        },
        duration: 8000,
      });
    }
  };

  // Mark a pending-payment card paid WITH a visible exit: keep it on screen ~600ms with a
  // slide-out animation (so the manager sees it leave + reads the toast), then drop it.
  const markPendingPaid = (lesson: any) => {
    setExitingPay((e) => ({ ...e, [lesson.id]: lesson }));
    void updatePayment(lesson.id, "student_payment_status", "paid" as PaymentStatus);
    window.setTimeout(() => {
      setExitingPay((e) => {
        const n = { ...e };
        delete n[lesson.id];
        return n;
      });
    }, 600);
  };

  const markPayoutPaid = async (tutorId: string) => {
    setPayingTutor(tutorId);
    // Optimistic UI + instant haptic FIRST (binding invariant), then the RPC; revert on error.
    const prevLessons = lessons;
    setLessons((prev) => prev.map((l) => (l.tutor_id === tutorId && l.tutor_payout_status === "unpaid" ? { ...l, tutor_payout_status: "paid" as PaymentStatus } : l)));
    haptic.success();
    const { data, error } = await supabase.rpc("mark_tutor_payouts_paid" as any, { _tutor_id: tutorId });
    setPayingTutor(null);
    if (error) {
      setLessons(prevLessons);
      haptic.error();
      toast.error(t("dashboardPageExtra.payoutMarkFailed"), { description: error.message });
      return;
    }
    // Tell the tutor they've been paid — the per-lesson toggle already bells them,
    // but this batch path (the payout-schedule smart task) marked ALL their unpaid
    // payouts silently. Sum from the same lessons we optimistically flipped.
    const paidSum = prevLessons
      .filter((l) => l.tutor_id === tutorId && l.tutor_payout_status === "unpaid" && l.status !== "cancelled")
      .reduce((s, l) => s + Number(l.tutor_payout ?? 0), 0);
    insertNotification({
      userId: tutorId,
      type: `payout_confirmed_${new Date().toISOString().slice(0, 10)}`,
      title: t("notifications.payoutConfirmedTitle", { amount: formatPrice(paidSum, "UAH") }),
      link: "/finances",
    });
    toast.success(t("dashboardPageExtra.payoutMarked"), { description: t("dashboardPageExtra.payoutMarkedDesc", { count: data ?? 0 }) });
  };

  useEffect(() => {
    setLoading(true);
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Аудит-🔴2: toISOString = UTC — між 00:00 і 03:00 Києва «сьогодні» ще вчора.
  const localKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  // A6: nowMs через тикер (як у DayBlock:53), а не Date.now() у тілі рендера —
  // інакше всі useMemo із залежністю nowMs ніколи не влучали в кеш, а
  // closeDayRows отримував нову ідентичність щорендеру і CloseDayDialog
  // скидав галочки користувача. Бонус: після півночі todayKey оновлюється сам.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const i = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(i);
  }, []);
  const todayKey = localKey(new Date(nowMs));

  const todayLessons = useMemo(
    () => lessons.filter((lesson) => localKey(new Date(lesson.starts_at)) === todayKey),
    [lessons, todayKey]
  );

  // Кінець тріалу: персональні цифри місяця для банера
  const trialStats = useMemo(() => {
    const now = new Date();
    const mStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let done = 0, earned = 0;
    lessons.forEach((l) => {
      const ts = new Date(l.starts_at).getTime();
      if (ts < mStart) return;
      if (l.status === "completed") done += 1;
      if (l.student_payment_status === "paid") earned += Number(l.student_price) || 0;
    });
    return { done, earned };
  }, [lessons]);
  const [trialBannerHidden, setTrialBannerHidden] = useState(false);
  const trialBannerKey = user ? `trial_banner_${user.id}_${todayKey}` : "";
  const showTrialBanner =
    isIndependent && isTrial && trialDaysLeft <= 5 && !trialBannerHidden &&
    !!trialBannerKey && !localStorage.getItem(trialBannerKey);

  // «Закрити день»: сьогоднішні минулі уроки, що досі в статусі "заплановано"
  /* Важіль 1 (аудит шляхів 24.09): черга «після уроку». Ті самі уроки, що й у
     пакетному закритті дня (проведені за часом, але не позначені), тільки тут
     їх проходять ПООДИНЦІ — з конспектом, домашкою й оплатою в одному аркуші.
     Гроші беремо з уже завантажених рядків: у хабового вони замасковані базою,
     і сам аркуш оплату йому не показує. */
  const [queueOpen, setQueueOpen] = useState(false);
  const afterLessonQueue: QueueLesson[] = useMemo(
    () =>
      lessons
        .filter((l) => l.status === "scheduled" && new Date(l.starts_at).getTime() <= nowMs
          && new Date(l.starts_at).getTime() > nowMs - 7 * 24 * 3600_000
          && (isManager || l.tutor_id === user?.id))
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        .map((l) => ({
          id: l.id,
          subject: l.subject,
          starts_at: l.starts_at,
          duration_minutes: Number((l as any).duration_minutes ?? 60),
          student_id: l.student_id,
          source: l.source,
          student_price: l.student_price,
          student_payment_status: l.student_payment_status,
          currency: pairCurrency[`${l.tutor_id}:${l.student_id}`] ?? "UAH",
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessons, nowMs, isManager, user?.id, pairCurrency],
  );

  /* Аудит шляхів 24.09 (§4, незалежний репетитор): «Закрити день» бачив ЛИШЕ
     сьогоднішні минулі уроки — забутий вчорашній лишався поштучним. А
     непозначений урок — це невидимі гроші: він не в боргах, не в «проведено»,
     не в сумі. Тепер джерело одне для діалогу, для лічильника в блоці дня і
     для черги «після уроку»: минулі непозначені уроки за останні 7 днів,
     від найстарішого. Тиждень, а не «усе»: старіше — це вже робота для
     розкладу з фільтром, а не для щоденного закриття. */
  const UNCLOSED_WINDOW_DAYS = 7;
  const closeDayRows: CloseDayRow[] = useMemo(
    () =>
      lessons
        .filter(
          (l) =>
            l.status === "scheduled" &&
            new Date(l.starts_at).getTime() <= nowMs &&
            new Date(l.starts_at).getTime() > nowMs - UNCLOSED_WINDOW_DAYS * 24 * 3600_000 &&
            (isManager || l.tutor_id === user?.id)
        )
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        .map((l) => ({
          id: l.id,
          student_id: l.student_id,
          name: l.student_id ? (profiles[l.student_id] ?? t("pendingPayments.studentFallback")) : t("groupLessons.cardLabel"),
          time: new Date(l.starts_at).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" }),
          starts_at: l.starts_at,
          subject: l.subject,
          duration_minutes: (l as any).duration_minutes ?? null,
          source: l.source,
          tutor_id: l.tutor_id,
          price: Number(l.student_price) || 0,
          currency: pairCurrency[`${l.tutor_id}:${l.student_id}`],
          paid: l.student_payment_status === "paid",
          // Group lessons (student_id NULL) have NO shared lesson_details row — the
          // paid-write would land in the wrong table and "succeed" while every
          // participant stays unpaid. Close the status only; payments are marked
          // per participant in the lesson dialog.
          showPay: !!l.student_id && (isManager || l.source === "independent"),
        })),
    [lessons, nowMs, isManager, user?.id, profiles, pairCurrency]
  );

  const upcomingAll = useMemo(
    () =>
      lessons
        .filter((lesson) => new Date(lesson.starts_at).getTime() >= nowMs - 60 * 60 * 1000)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
    [lessons, nowMs]
  );
  const todayPlusTomorrowLessons = useMemo(() => {
    const tmr = new Date();
    tmr.setDate(tmr.getDate() + 1);
    const tmrKey = localKey(tmr);
    // B3: «Сьогодні» = ВСІ сьогоднішні (з візуальним станом проведених/скасованих),
    // «завтра» — лише заплановані; лічильник у заголовку бере ЦЕЙ же масив.
    // Незалежний: заголовок «Сьогодні (N)» — усі сьогоднішні зі станами (B3).
    // Менеджер/хабовий: заголовок «Найближчі уроки» — тож ЛИШЕ ті, що ще не
    // закінчились. Урок об 11:00 о 19:00 у «найближчих» — помилка (04.09).
    // Незакритий минулий урок живе в блоці «Закрити день», не тут.
    const endMs = (l: (typeof lessons)[number]) =>
      new Date(l.starts_at).getTime() + (Number((l as any).duration_minutes) || 60) * 60_000;
    const todayAll = lessons.filter((l) =>
      localKey(new Date(l.starts_at)) === todayKey &&
      (isIndependentTutor || (endMs(l) >= nowMs && l.status !== "cancelled" && l.status !== "completed")));
    const tmrScheduled = lessons.filter((l) => localKey(new Date(l.starts_at)) === tmrKey && l.status === "scheduled");
    return [...todayAll, ...tmrScheduled].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  }, [lessons, todayKey, isIndependentTutor, nowMs]);
  const upcomingLessons = showAllUpcoming ? upcomingAll : todayPlusTomorrowLessons;
  const dayBlockTomorrow = useMemo(() => {
    const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    const tmrKey = localKey(tmr);
    const scope = lessons.filter((l) =>
      localKey(new Date(l.starts_at)) === tmrKey && l.status === "scheduled" &&
      (isManager ? true : l.tutor_id === user?.id));
    const first = scope.slice().sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
    return {
      count: scope.length,
      firstTime: first
        ? new Date(first.starts_at).toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" })
        : null,
    };
  }, [lessons, isManager, user?.id]);

  // ===== Profit (with period) =====
  const periodStart = useMemo(() => {
    const d = new Date();
    if (profitPeriod === "month") {
      return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    }
    if (profitPeriod === "week") {
      const day = (d.getDay() + 6) % 7;
      const ws = new Date(d);
      ws.setDate(d.getDate() - day);
      ws.setHours(0, 0, 0, 0);
      return ws.getTime();
    }
    return 0;
  }, [profitPeriod]);

  /* Рядки для прибутку: індивідуальні уроки як є, груповий — одним рядком «оплати
     учасників − виплата репетитору» (11.11). Груповий входить лише коли його оплати
     прочитались: виплата без свого доходу занизила б прибуток. «До виплати» нижче
     рахується з moneyLessons і групові враховує завжди. */
  const profitLessons = useMemo(
    () =>
      moneyLessons.flatMap((l) => {
        if (l.student_id) return [l];
        const paid = groupPaidIncome.get(l.id);
        if (paid === undefined) return [];
        return [{ ...l, student_price: paid, student_payment_status: paid > 0 ? "paid" : "unpaid" } as LessonRow];
      }),
    [moneyLessons, groupPaidIncome],
  );
  const billableLessons = useMemo(
    () =>
      // Shared predicate (src/lib/financials) + this page's period window — same
      // billable definition as FinancesPage, so the two can't drift apart.
      profitLessons.filter(
        (l) => new Date(l.starts_at).getTime() >= periodStart && isBillableLesson(l, nowMs)
      ),
    [profitLessons, periodStart, nowMs]
  );

  const totalIncome = paidIncome(billableLessons);
  const totalExpense = paidExpense(billableLessons);
  const profit = totalIncome - totalExpense;

  // Independent tutors can bill in several currencies; their profit (= paid
  // income, no hub payouts) must not add ₴ to €. Dominant currency first.
  /** Валюта уроку: з бази (те саме правило, що у «Фінансах»), інакше — з ціни пари. */
  const lessonCurrency = (l: LessonRow) =>
    String((l as { currency?: string | null }).currency ?? pairCurrency[`${l.tutor_id}:${l.student_id}`] ?? "UAH").toUpperCase();
  const profitByCur = useMemo(
    () =>
      sumByCurrency(
        billableLessons.filter((l) => l.student_payment_status === "paid"),
        (l) => Number(l.student_price ?? 0),
        (l) => lessonCurrency(l)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [billableLessons, pairCurrency]
  );
  const independentProfitLabel =
    profitByCur.length === 0
      ? formatPrice(0, "UAH")
      : profitByCur.map(([c, v]) => formatPrice(v, c)).join(" + ");
  /* 21.11 (скарга власниці): прибуток ШКОЛИ складав євро з гривнями в одне число — учениця, що
     платить 14 € за урок, давала «Прибуток 14 ₴». Отримане в інших валютах тепер стоїть окремо,
     а виплати (вони у валюті школи) віднімаються лише від «своєї» валюти: «7 600 ₴ + 28 €».
     Коли всі учні платять у валюті школи, це те саме число, що й було. */
  /* 28.11 (рішення власниці «А»): коли курс відомий на кожну оплату в іншій валюті — прибуток
     одним числом у валюті школи (курс на день оплати, `src/lib/fx.ts`). Курсу немає — як 21.11. */
  const hubFx = useHubFx(isManager).fx;
  const managerProfitLabel = useMemo(() => {
    const foreign = profitByCur.filter(([c]) => c !== PAYOUT_CURRENCY);
    if (foreign.length === 0) return formatPrice(profit, PAYOUT_CURRENCY);
    const home = profit - foreign.reduce((sum, [, v]) => sum + v, 0);
    if (hubFx) {
      const conv = paidIncomeInBase(hubFx, billableLessons.filter((l) => lessonCurrency(l) !== PAYOUT_CURRENCY), lessonCurrency);
      if (conv.missing === 0) return formatPrice(home + conv.total, PAYOUT_CURRENCY);
    }
    const parts: Array<[string, number]> = [[PAYOUT_CURRENCY, home], ...foreign];
    return parts.filter(([, v]) => Math.abs(v) > 0.004).map(([c, v]) => formatPrice(v, c)).join(" + ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profitByCur, profit, hubFx, billableLessons]);

  // Real month-over-month growth — no more hardcoded +12%
  const prevMonthProfit = useMemo(() => {
    const now = new Date();
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
    const prevEnd   = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const prev = profitLessons.filter((l) => {
      if (l.status === "cancelled" || l.status === "pending") return false;
      const ts = new Date(l.starts_at).getTime();
      return ts >= prevStart && ts < prevEnd;
    });
    return paidProfit(prev);
  }, [profitLessons]);

  const profitGrowthPct = useMemo(() => {
    if (profitPeriod !== "month") return null;
    if (prevMonthProfit <= 0) return null; // need a positive prior-month base for a meaningful %
    return Math.round(((profit - prevMonthProfit) / Math.abs(prevMonthProfit)) * 100);
  }, [profit, prevMonthProfit, profitPeriod]);

  // Real monthly PROFIT bars (last 6 months) for the PROFIT card chart.
  // Matches the headline metric (profit = paid income − paid payout) and its
  // monthly framing. Previously this showed 7 weeks of GROSS INCOME, which
  // mismatched both the metric (income ≠ profit for a hub) and the timeframe
  // (weekly under a "this month" card) — the source of the "graph is wrong" bug.
  const monthlyProfitBars = useMemo(() => {
    const now = new Date();
    const vals = Array.from({ length: 6 }, (_, m) => {
      const ms = new Date(now.getFullYear(), now.getMonth() - (5 - m), 1).getTime();
      const me = new Date(now.getFullYear(), now.getMonth() - (5 - m) + 1, 1).getTime();
      const inMonth = profitLessons.filter((l) => {
        if (l.status === "cancelled" || l.status === "pending") return false;
        const ts = new Date(l.starts_at).getTime();
        return ts >= ms && ts < me;
      });
      return paidProfit(inMonth);
    });
    const max = Math.max(...vals, 1);
    return vals.map((v) => Math.round((Math.max(v, 0) / max) * 100));
  }, [profitLessons]);

  const pendingPayments = useMemo(
    () =>
      lessons.filter((l) => {
        // Аудит 05.09 (модель боргу 04.09): скасовані НЕ відсіюються ДО предиката —
        // isStudentDebtLesson сам знає, що скасований урок зі штрафом
        // (is_cancellation_fee) — це борг. Ранній guard тут губив штраф 350 грн,
        // який Фінанси чесно показували; дашборд і Фінанси тепер одна модель.
        if (!l.student_id) {
          // Групові: будь-який неоплачений учасник; скасовані/запити — повз.
          if (l.status === "cancelled" || l.status === "pending") return false;
          return groupUnpaidLessonIds.has(l.id) || isPayoutDueLesson(l, nowMs);
        }
        // Перенесений борг — не урок: у картках його немає, у боржниках (нижче) є.
        if (l.carried_over) return false;
        return isStudentDebtLesson(l) || isPayoutDueLesson(l, nowMs);
      }),
    [lessons, nowMs, groupUnpaidLessonIds]
  );

  // 17.11: у великій школі список уроків упирається у стелю, і число з нього — нижня межа.
  // Тоді воно чесно показується як «852+», а поруч стоїть рядок «повна цифра — у Фінансах».
  const pendingCountLabel = debtPartial ? `${pendingPayments.length}+` : String(pendingPayments.length);

  /* Важіль 2 (аудит шляхів 24.09): «Нагадати — там, де видно борг, і на
     ЛЮДИНУ, а не на урок». Дашборд показував агрегат «N уроків не оплачено» і
     вів у «Фінанси» — три екрани до дії, яку обіцяє лендінг. Тепер найбільші
     боржники стоять тут поіменно, з кнопкою нагадування (одне повідомлення про
     ВЕСЬ борг пари). Групові рядки не беремо: у них борг на учасниках, а не на
     уроці, і нагадування про них — окрема розмова. */
  /** Скільки уроків уже проведено — момент для «позначати автоматично?». */
  const conductedCount = useMemo(
    () => lessons.filter((l) => l.status === "completed").length,
    [lessons],
  );

  const debtors = useMemo(() => {
    const byPair = new Map<string, { studentId: string; tutorId: string; sum: number; count: number }>();
    for (const l of lessons) {
      if (!l.student_id) continue;
      if (!isStudentDebtLesson(l)) continue;
      const key = `${l.tutor_id}:${l.student_id}`;
      const cur = byPair.get(key) ?? { studentId: l.student_id, tutorId: l.tutor_id, sum: 0, count: 0 };
      cur.sum += Number(l.student_price ?? 0);
      cur.count += 1;
      byPair.set(key, cur);
    }
    return [...byPair.values()].sort((a, b) => b.sum - a.sum);
  }, [lessons]);

  // Перенесені борги (імпорт): у гроші входять, у картки — ні (01.11).
  const carriedDebt = useMemo(() => {
    let count = 0, sum = 0; let currency = "UAH";
    for (const l of lessons) {
      if (!l.carried_over || !l.student_id || !isStudentDebtLesson(l)) continue;
      count += 1; sum += Number(l.student_price ?? 0);
      currency = pairCurrency[`${l.tutor_id}:${l.student_id}`] ?? currency;
    }
    return { count, sum, currency };
  }, [lessons, pairCurrency]);

  // Інваріант живе у financials.ts разом із рештою грошових предикатів:
  // прапор самостійності — обовʼязковий аргумент, забути його неможливо.
  const lessonsWithoutPrice = useMemo(
    () => countLessonsMissingPrice(lessons, { isIndependent: isIndependentTutor }),
    [lessons, isIndependentTutor],
  );

  const effectiveMeetingUrl = (l: LessonRow): string | null => {
    if (l.meeting_url && l.meeting_url.trim()) return l.meeting_url.trim();
    const fallback = defaultMeetingUrls[`${l.tutor_id}:${l.student_id}`];
    return fallback || null;
  };

  const lessonsWithoutMeeting = useMemo(
    () =>
      lessons.filter(
        (l) =>
          l.status === "scheduled" &&
          new Date(l.starts_at).getTime() >= nowMs &&
          !effectiveMeetingUrl(l)
      ).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessons, nowMs, defaultMeetingUrls]
  );

  const pendingLessonRequests = useMemo(
    () => lessons.filter((l) => l.status === "pending").length,
    [lessons]
  );

  // Used to gate the referral nudge banner — show only after the tutor has
  // completed enough lessons to actually understand the product's value.
  const myCompletedLessonsCount = useMemo(
    () =>
      user
        ? lessons.filter((l) => l.tutor_id === user.id && l.status === "completed").length
        : 0,
    [lessons, user?.id]
  );

  const profitPeriodLabel: Record<ProfitPeriod, string> = {
    all: t("dashboardExtra.periodAll"),
    month: t("dashboardExtra.periodMonth"),
    week: t("dashboardExtra.periodWeek"),
  };

  // ── Hub tutor: «До виплати від хабу» ──────────────────────────────────────
  // Sum of the tutor's OWN tutor_payout for unpaid/pending billable lessons.
  // PRIVACY: only tutor_payout is read here — student_price is null for hub
  // tutors at the DB level and is never referenced.
  const hubPayoutDue = useMemo(() => {
    if (!isHubTutor || !user) return 0;
    // Shared billable predicate: a freshly scheduled FUTURE lesson is born
    // "unpaid" but is not owed yet — counting it contradicted the tutor's own
    // Finances figure. moneyLessons also widens the lookback to 6 months so
    // old unpaid payouts don't silently drop out of the 30-day window.
    return moneyLessons
      .filter((l) => l.tutor_id === user.id && isPayoutDueLesson(l, nowMs))
      .reduce((sum, l) => sum + (Number(l.tutor_payout) || 0), 0);
  }, [isHubTutor, moneyLessons, user?.id, nowMs]);

  // How many lessons make up the "до виплати" sum (for the premium payout card chip).
  const hubPayoutLessonsCount = useMemo(() => {
    if (!isHubTutor || !user) return 0;
    return moneyLessons.filter(
      (l) => l.tutor_id === user.id && isPayoutDueLesson(l, nowMs),
    ).length;
  }, [isHubTutor, moneyLessons, user?.id, nowMs]);

  // Next payout date from the tutor's own schedule (null if no schedule set).
  const hubNextPayout = useMemo(
    () => (hubPayoutSchedule ? nextPayoutDate(hubPayoutSchedule) : null),
    [hubPayoutSchedule],
  );

  const hubLessonsTodayCount = useMemo(() => {
    if (!isHubTutor || !user) return 0;
    return todayLessons.filter((l) => l.tutor_id === user.id).length;
  }, [isHubTutor, todayLessons, user?.id]);


  const firstName = useMemo(() => {
    const fromProfile = user?.id ? profiles[user.id]?.split(" ")[0] : "";
    return fromProfile || "";
  }, [profiles, user?.email, user?.id]);

  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return t("dashboardExtra.greetingMorning");
    if (hour < 18) return t("dashboardExtra.greetingDay");
    return t("dashboardExtra.greetingEvening");
  }, []);

  const timeEmoji = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return "☀️";
    if (h < 18) return "👋";
    if (h < 22) return "🌙";
    return "🌟";
  }, []);

  const phraseOfDay = useMemo(() => {
    // The 90 daily affirmations live in the locales (dashboardAffirmations.list) —
    // they were a module-level Ukrainian array, so en/sv users read raw Ukrainian
    // in the hero every day.
    const list = t("dashboardAffirmations.list", { returnObjects: true });
    const arr = Array.isArray(list) ? (list as string[]) : [];
    if (!arr.length) return "";
    const start = new Date(new Date().getFullYear(), 0, 0).getTime();
    const day = Math.floor((Date.now() - start) / 86_400_000);
    return arr[day % arr.length];
  }, [t]);

  // Smart tasks list (manager-only)
  // Onboarding bonus tasks shown in "Що зробити далі" for independent tutors
  const TUTOR_BONUS_TASKS = [
    {
      action: "availability",
      emoji: "🕐",
      title: t("dashboardExtra.taskAvailabilityTitle"),
      desc:  t("dashboardExtra.taskAvailabilityDesc"),
      to:    "/profile#availability",
      done:  obProgress.hasAvailability,
    },
    {
      action: "zoom",
      emoji: "🎥",
      title: t("dashboardExtra.taskZoomTitle"),
      desc:  t("dashboardExtra.taskZoomDesc"),
      // ProfilePage has no zoom section/anchor — default meeting links are set
      // per student on MyStudentsPage (edit form), so send the tutor there.
      to:    "/my-students",
      done:  obProgress.hasMeetingUrl,
    },
    {
      // Аудит 05.09: без реквізитів онбординг завершувався, а приймати гроші
      // не було як — учень на «Оплатити» бачив тільки «спитати в чаті».
      // Реквізити вводяться у формі учня (MyStudentsPage), тому крок зʼявляється,
      // щойно є перший учень, і гасне, коли хоч одна пара має реквізити.
      action: "payDetails",
      emoji: "💳",
      title: t("dashboardExtra.taskPayDetailsTitle"),
      desc:  t("dashboardExtra.taskPayDetailsDesc"),
      to:    "/my-students",
      done:  obProgress.hasPaymentDetails,
    },
    {
      action: "calendar",
      emoji: "📆",
      title: t("dashboardExtra.taskCalendarTitle"),
      desc:  t("dashboardExtra.taskCalendarDesc"),
      to:    "/profile#calendar",
      done:  obProgress.hasGoogleCalendar,
    },
    {
      action: "referral",
      emoji: "🎁",
      title: t("dashboardExtra.taskReferralTitle"),
      desc:  t("dashboardExtra.taskReferralDesc"),
      // /my-referrals — the tutor referral page; /referrals is manager-only and
      // ProtectedRoute bounced independent tutors back to the dashboard.
      to:    "/my-referrals",
      done:  obProgress.hasReferral,
    },
    {
      action: "ai",
      emoji: "✨",
      title: t("dashboardExtra.taskAiTitle"),
      desc:  t("dashboardExtra.taskAiDesc"),
      done:  Boolean((settings as any)?.ai_notes_auto), // A7: увімкнув авто-конспекти = виконано
    },
    /* ВАЖІЛЬ 9 (аудит шляхів 24.09): три НАЛАШТУВАННЯ переїхали з майстра сюди
       і зʼявляються В МОМЕНТ ПОТРЕБИ, а не всі одразу. Кожне веде в ТОЙ САМИЙ
       майстер (`/onboarding?step=…`) — друга реалізація тієї ж дії заборонена
       каноном. Момент для кожного (гейти нижче, у pendingBonusTasks):
        · Telegram — коли вже є хоч один урок: ранковому дайджесту є що казати;
        · автопозначення — після трьох проведених уроків: людина вже відчула,
          що позначати доводиться руками;
        · правила оплат — коли вже є БОРГ: до першого боргу вони абстракція. */
    {
      action: "telegram",
      emoji: "📲",
      title: t("dashboardExtra.taskTelegramTitle"),
      desc:  t("dashboardExtra.taskTelegramDesc"),
      to:    "/onboarding?step=telegram",
      done:  obProgress.hasTelegram,
    },
    {
      action: "autoMark",
      emoji: "✅",
      title: t("dashboardExtra.taskAutoMarkTitle"),
      desc:  t("dashboardExtra.taskAutoMarkDesc"),
      to:    "/onboarding?step=autoMark",
      done:  Boolean((settings as any)?.auto_complete_prompted),
    },
    {
      action: "proRules",
      emoji: "🔔",
      title: t("dashboardExtra.taskProRulesTitle"),
      desc:  t("dashboardExtra.taskProRulesDesc"),
      to:    "/onboarding?step=proRules",
      done:  Boolean((settings as any)?.payment_rules_configured),
    },
  ] as const;

  const pendingBonusTasksAll = TUTOR_BONUS_TASKS.filter(
    (t) => !t.done && !skippedTasks.includes(t.action)
      // Hub tutors get the same setup helpers (availability, Zoom, calendar, AI notes)
      // for parity — but NOT "referral" (Pro referrals are an independent-tutor concept).
      && !(isHubTutor && t.action === "referral")
      /* Аудит 03.09: задача «Zoom» веде на /my-students, а MyStudentsPage
         редіректить будь-кого, хто не самостійний. Хабовий тапав задачу,
         повертався на дашборд, задача лишалась — петля без виходу. Посилання
         на урок він задає у самому уроці, тож задача йому не належить. */
      && !(isHubTutor && t.action === "zoom")
      /* Реквізити — концепт САМОСТІЙНОГО репетитора (учні хаба платять школі),
         і крок живе у формі учня на /my-students (хабового звідти редіректить).
         Поки немає жодного учня — кроку немає: спершу «додай учня». */
      && !(isHubTutor && t.action === "payDetails")
      && !(t.action === "payDetails" && !obProgress.hasAnyStudent)
      /* Момент потреби (важіль 9). Поки моменту не сталося — картки НЕМА:
         налаштування, показане завчасно, вмикають рідше, а список «зроби ще
         сім речей» на першому екрані відпускає людину зовсім. */
      && !(t.action === "telegram" && lessons.length === 0)
      && !(t.action === "autoMark" && conductedCount < 3)
      && !(t.action === "proRules" && debtors.length === 0)
      /* Правила оплат і автопозначення — концепт САМОСТІЙНОГО репетитора:
         у школі це робота менеджера (той самий HUB_SKIP, що й у майстрі). */
      && !(isHubTutor && (t.action === "proRules" || t.action === "autoMark"))
  );
  /* 13.11 (вимога власниці: аскетично, жодних зайвих рухів). Перший екран самостійної
     показував сім порад одразу + окрему картку Telegram + банер досягнень. Тепер —
     не більше двох за раз, найцінніше першим (Telegram — це і є «нагадуємо замість вас»),
     решта чекає своєї черги; закрив чи зробив одну — підʼїжджає наступна. */
  const BONUS_ORDER = ["telegram", "payDetails", "proRules", "autoMark", "zoom", "availability", "calendar", "ai", "referral"];
  const pendingBonusTasks = [...pendingBonusTasksAll].sort(
    (a, b) => (BONUS_ORDER.indexOf(a.action) + 100) % 100 - (BONUS_ORDER.indexOf(b.action) + 100) % 100,
  );
  const shownBonusTasks = pendingBonusTasks.slice(0, 2);

  const smartTasks = useMemo(() => {
    // 41: реєстр відкритий усім персонам — не лише менеджеру.
    const tasks: Array<any> = [];

    // ── Гілка репетитора (незалежний або хабовий) ──
    if (isTutor && !isManager) {
      // Проведені та не оплачені (незалежний бачить свої, хабовий — нічого, менеджер нижче)
      if (isIndependentTutor && debtors.length > 0) {
        // Поіменно — трьох найбільших боржників, із кнопкою «Нагадати» просто тут.
        debtors.slice(0, 3).forEach((d) => {
          tasks.push({
            key: `debtor-${d.tutorId}:${d.studentId}`,
            icon: Banknote,
            tone: "warning" as const,
            title: t("dashboardExtra.debtorTitle", {
              name: profiles[d.studentId] ?? t("roles.student"),
              amount: formatPrice(d.sum, pairCurrency[`${d.tutorId}:${d.studentId}`] ?? "UAH"),
            }),
            description: t("dashboardExtra.debtorDesc", { count: d.count }),
            to: "/finances?tab=debts",
            cta: t("dashboardExtra.tutorUnpaidCta"),
            remindPair: { studentId: d.studentId, name: profiles[d.studentId] ?? t("roles.student") },
          });
        });
        // Решта — одним рядком, щоб картка задач не перетворилась на список.
        if (debtors.length > 3) {
          tasks.push({
            key: "tutor-unpaid",
            icon: Banknote,
            tone: "warning" as const,
            title: t("dashboardExtra.debtorMoreTitle", { count: debtors.length - 3 }),
            description: t("dashboardExtra.tutorUnpaidDesc"),
            to: "/finances?tab=debts",
            cta: t("dashboardExtra.tutorUnpaidCta"),
          });
        }
      }
      // Уроки без ціни — ЛИШЕ самостійному. Перевірка 01.09: для хабового
      // `lessons_visible` маскує student_price у NULL (він не має права бачити
      // гроші школи), а `Number(null) === 0` — тобто КОЖЕН його урок рахувався
      // «без ціни», і задача вела в список, який він однаково не може виправити.
      if (lessonsWithoutPrice > 0) {
        tasks.push({
          key: "tutor-no-price",
          icon: Tag,
          tone: "warning" as const,
          title: t("dashboardPageExtra.lessonsWithoutPrice", { count: lessonsWithoutPrice }),
          description: t("dashboardExtra.noRateDesc"),
          to: "/schedule?view=list&filter=unpriced",
          cta: t("dashboardExtra.noRateCta"),
        });
      }
      // Уроки без посилання
      if (lessonsWithoutMeeting > 0) {
        tasks.push({
          key: "tutor-no-link",
          icon: Video,
          tone: "primary" as const,
          title: t("dashboardPageExtra.lessonsWithoutLink", { count: lessonsWithoutMeeting }),
          description: t("dashboardExtra.noMeetingLinkDescOwn"),
          to: "/schedule?view=list&filter=nolink",
          cta: t("dashboardExtra.pendingLessonRequestsCta"),
        });
      }
      // Порожній розклад — немає жодного запланованого уроку
      const hasUpcoming = lessons.some((l) => l.status === "scheduled" && new Date(l.starts_at).getTime() > nowMs);
      if (!hasUpcoming && lessons.length > 0) {
        tasks.push({
          key: "tutor-no-upcoming",
          icon: CalendarPlus,
          tone: "primary" as const,
          title: t("dashboardExtra.tutorNoUpcomingTitle"),
          description: t("dashboardExtra.tutorNoUpcomingDesc"),
          to: "/schedule?create=1",
          cta: t("dashboardExtra.tutorNoUpcomingCta"),
        });
      }
      // №9 (ідеї 01.09): три скасування поспіль — найважливіший сигнал
      // у репетиторстві, і досі його не було видно ніде. Останні 3 минулі
      // уроки пари (без pending) всі cancelled → задача «написати учневі».
      const pastByStudent: Record<string, Array<{ ts: number; status: string }>> = {};
      lessons.forEach((l) => {
        if (!l.student_id) return; // групові — повз (нема одного «винного»)
        const ts = new Date(l.starts_at).getTime();
        if (ts > nowMs || l.status === "pending") return;
        (pastByStudent[l.student_id] ??= []).push({ ts, status: l.status });
      });
      Object.entries(pastByStudent).forEach(([sid, arr]) => {
        arr.sort((a, b) => b.ts - a.ts);
        const last3 = arr.slice(0, 3);
        if (last3.length === 3 && last3.every((x) => x.status === "cancelled")) {
          tasks.push({
            key: `cancel-streak-${sid}`,
            icon: AlertTriangle,
            tone: "destructive" as const,
            title: t("dashboardExtra.cancelStreakTitle", { name: profiles[sid] ?? t("roles.student") }),
            description: t("dashboardExtra.cancelStreakDesc"),
            to: `/chats?with=${sid}`,
            cta: t("dashboardExtra.cancelStreakCta"),
          });
        }
      });
      // №14 (ідеї 01.09): серія ×4/8/12 закінчується мовчки. Пара з рутиною
      // (3+ проведених за 30 днів), останній запланований урок — у межах
      // 14 днів, і далі нічого → мʼяке «продовжити?».
      const futureByStudent: Record<string, number> = {};
      lessons.forEach((l) => {
        if (!l.student_id || l.status !== "scheduled") return;
        const ts = new Date(l.starts_at).getTime();
        if (ts <= nowMs) return;
        futureByStudent[l.student_id] = Math.max(futureByStudent[l.student_id] ?? 0, ts);
      });
      Object.entries(futureByStudent).forEach(([sid, lastTs]) => {
        if (seriesBeyondIds.has(sid)) return; // серія триває далі — все добре
        const completedPast = (pastByStudent[sid] ?? []).filter((x) => x.status === "completed").length;
        if (completedPast < 3) return; // рутини ще нема — не спамимо новій парі
        tasks.push({
          key: `series-end-${sid}`,
          icon: CalendarPlus,
          tone: "primary" as const,
          title: t("dashboardExtra.seriesEndTitle", { name: profiles[sid] ?? t("roles.student") }),
          description: t("dashboardExtra.seriesEndDesc", {
            date: new Date(lastTs).toLocaleDateString(getLocale(), { day: "numeric", month: "short" }),
          }),
          to: `/schedule?create=1&student=${sid}`,
          cta: t("dashboardExtra.seriesEndCta"),
        });
      });
    }
    // 0. Дні виплат репетиторам (за графіком)
    payoutSchedules.forEach((sch) => {
      /* Було `if (!isPayoutDueToday(sch)) return` — картка існувала РІВНО один
         день. Тепер вона лишається, поки виплата не зроблена, і підписує
         запізнення (§4 аудиту шляхів). */
      const daysLate = daysSinceLastPayoutDay(sch);
      if (daysLate === null) return;
      // CONDUCTED lessons only — must equal what mark_tutor_payouts_paid flips
      // (isBillableLesson here admitted FUTURE student-prepaid lessons, which the
      // RPC skips → «виплачено», а уроки лишались висіти).
      const unpaid = moneyLessons.filter(
        (l) => l.tutor_id === sch.user_id && isPayoutDueLesson(l, nowMs),
      );
      // Нічого платити — картки НЕ показуємо (раніше висів привид «Усе
      // виплачено 🎉» з кнопкою, що нічого не робила — скарга власниці 11.08).
      if (unpaid.length === 0) return;
      const sum = unpaid.reduce((acc, l) => acc + (Number(l.tutor_payout) || 0), 0);
      tasks.push({
        key: `payout-${sch.user_id}`,
        icon: Wallet,
        tone: "warning" as const,
        title: daysLate > 0
          ? t("dashboardExtra.payoutOverdueTitle", { name: sch.name, count: daysLate })
          : t("dashboardExtra.payoutDueTitle", { name: sch.name }),
        description: sum > 0 ? t("dashboardExtra.payoutDueLessons", { sum: formatPrice(sum, "UAH"), count: unpaid.length }) : t("dashboardExtra.payoutAllPaid"),
        to: "/finances",
        cta: t("dashboardExtra.payoutDueCta"),
        payTutorId: sch.user_id,
      });
    });
    // №1 (ідеї 01.09): smartTasks тепер рендеряться і репетитору, тому
    // менеджерські пункти нижче явно закриті isManager — інакше незалежний
    // бачив би той самий борг/урок двічі (гілка репетитора вище вже додала свої).
    // 1. Pending payments — top priority (manager list)
    if (isManager && debtors.length > 0) {
      debtors.slice(0, 3).forEach((d) => {
        tasks.push({
          key: `debtor-${d.tutorId}:${d.studentId}`,
          icon: Banknote,
          tone: "warning" as const,
          title: t("dashboardExtra.debtorTitle", {
            name: profiles[d.studentId] ?? t("roles.student"),
            amount: formatPrice(d.sum, pairCurrency[`${d.tutorId}:${d.studentId}`] ?? "UAH"),
          }),
          description: t("dashboardExtra.debtorDescWithTutor", { count: d.count, tutor: profiles[d.tutorId] ?? "" }),
          to: "/finances?tab=debts",
          cta: t("dashboardExtra.pendingPaymentsCta"),
          // Менеджер нагадує за репетитора школи — edge перевіряє скоуп сам.
          remindPair: { studentId: d.studentId, tutorId: d.tutorId, name: profiles[d.studentId] ?? t("roles.student") },
        });
      });
    }
    if (isManager && pendingPayments.length > 0) {
      tasks.push({
        key: "pending-payments",
        icon: TrendingUp,
        tone: "warning" as const,
        title: t("dashboardExtra.pendingPaymentsTitle", { count: pendingCountLabel }),
        description: t("dashboardExtra.pendingPaymentsDesc"),
        to: "/finances",
        cta: t("dashboardExtra.pendingPaymentsCta"),
      });
    }
    // 2. Tutor referral requests (students looking for a tutor) — /referrals is manager-only
    if (isManager && tutorReferralRequestCount > 0) {
      tasks.push({
        key: "tutor-referral-requests",
        icon: HandHeart,
        tone: "destructive" as const,
        title: t("dashboardExtra.tutorRequestsTitle", { count: tutorReferralRequestCount }),
        description: t("dashboardExtra.tutorRequestsDesc"),
        to: "/referrals",
        cta: t("dashboardExtra.tutorRequestsCta"),
      });
    }
    // 3. Support / subscription requests (manager)
    // платформні задачі (маршрути лише для суперадміна) — менеджеру школи не показуємо
    if (isManager && isSuperadmin && supportRequestCount > 0) {
      tasks.push({
        key: "support-requests",
        icon: Crown,
        tone: "warning" as const,
        title: t("dashboardExtra.supportRequestsTitle", { count: supportRequestCount }),
        description: t("dashboardExtra.supportRequestsDesc"),
        to: "/subscription-requests",
        cta: t("dashboardExtra.supportRequestsCta"),
      });
    }
    // Звернення користувачів (фідбек/баги/питання) — менеджер
    if (isManager && isSuperadmin && feedbackNewCount > 0) {
      tasks.push({
        key: "feedback-inbox",
        icon: Inbox,
        tone: "primary" as const,
        title: t("dashboardExtra.feedbackTitle", { count: feedbackNewCount }),
        description: t("dashboardExtra.feedbackDesc"),
        to: "/feedback-inbox",
        cta: t("dashboardExtra.feedbackCta"),
      });
    }
    // 4. Students without a tutor (manager)
    if (isManager && studentsWithoutTutor > 0) {
      tasks.push({
        key: "students-no-tutor",
        icon: UserX,
        tone: "destructive" as const,
        title: t("dashboardExtra.studentsWithoutTutorTitle", { count: studentsWithoutTutor }),
        description: t("dashboardExtra.studentsWithoutTutorDesc"),
        // Аудит 05.09: задача про УЧНЯ висаджувала на вкладку репетиторів.
        // 21.11: одним дотиком — одразу у форму пари першого такого учня.
        to: firstStudentWithoutTutor ? `/people?assign=${firstStudentWithoutTutor}` : "/people?tab=students",
        cta: t("dashboardExtra.studentsWithoutTutorCta"),
      });
    }
    // 4б. 21.11: нова заявка зі сторінки школи → форма «Новий учень», уже заповнена
    if (isManager && schoolLeads.length > 0) {
      schoolLeads.slice(0, 3).forEach((l) => {
        const q = new URLSearchParams({ add: "student", name: l.name, contact: l.contact, lead: l.id });
        if (l.subject) q.set("subject", l.subject);
        tasks.push({
          key: `school-lead-${l.id}`,
          icon: HandHeart,
          tone: "destructive" as const,
          title: t("managerFocus.leadTitle", { name: l.name }),
          description: [l.subject, l.contact].filter(Boolean).join(" · "),
          to: `/people?${q.toString()}`,
          cta: t("schoolPageCard.leadAdd"),
        });
      });
    }
    // 5. Lessons without meeting link (manager; репетитор має свій пункт у гілці вище)
    if (isManager && lessonsWithoutMeeting > 0) {
      tasks.push({
        key: "no-meeting",
        icon: Video,
        tone: "primary" as const,
        title: t("dashboardPageExtra.lessonsWithoutLink", { count: lessonsWithoutMeeting }),
        description: t("dashboardExtra.noMeetingLinkDesc"),
        to: "/schedule?view=list&filter=nolink",
        cta: t("dashboardExtra.pendingLessonRequestsCta"),
      });
    }
    // Lower-priority items (kept for completeness)
    if (pendingLessonRequests > 0) {
      tasks.push({
        key: "pending-lessons",
        icon: AlertTriangle,
        tone: "warning" as const,
        title: t("dashboardExtra.pendingLessonRequestsTitle", { count: pendingLessonRequests }),
        description: t("dashboardExtra.pendingLessonRequestsDesc"),
        to: "/schedule",
        cta: t("dashboardExtra.pendingLessonRequestsCta"),
      });
    }
    if (pendingRequestCount > 0) {
      tasks.push({
        key: "availability-requests",
        icon: CalendarPlus,
        tone: "warning" as const,
        title: t("dashboardExtra.availabilityRequestsTitle", { count: pendingRequestCount }),
        description: t("dashboardExtra.availabilityRequestsDesc"),
        to: "/availability",
        cta: t("dashboardExtra.availabilityRequestsCta"),
      });
    }
    if (isManager && lessonsWithoutPrice > 0) {
      tasks.push({
        key: "no-price",
        icon: Tag,
        tone: "warning" as const,
        title: t("dashboardPageExtra.lessonsWithoutPrice", { count: lessonsWithoutPrice }),
        description: t("dashboardExtra.noRateDesc"),
        to: "/schedule?view=list&filter=unpriced",
        cta: t("dashboardExtra.noRateCta"),
      });
    }
    return tasks;
  }, [
    isManager,
    isTutor,
    isIndependentTutor,
    payoutSchedules,
    lessons,
    moneyLessons,
    nowMs,
    pendingLessonRequests,
    pendingRequestCount,
    tutorReferralRequestCount,
    supportRequestCount,
    feedbackNewCount,
    isSuperadmin,
    studentsWithoutTutor,
    firstStudentWithoutTutor,
    schoolLeads,
    lessonsWithoutPrice,
    lessonsWithoutMeeting,
    pendingPayments.length,
    pendingCountLabel,
    profiles, // №9: імʼя учня в задачі про скасування
    seriesBeyondIds, // №14: серія триває за вікном → задачі нема
  ]);

  // 21.11 (рішення власниці п. 3): одна головна дія менеджера — гроші й люди
  const managerFocus = useMemo(
    () => (isManager ? pickManagerFocus(smartTasks, (p) => remindedWithin(lastRemindedAt(p.studentId, p.tutorId), nowMs)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isManager, smartTasks, nowMs, lastRemindedAt],
  );

  // №1 (ідеї 01.09): ОДНА картка розумної задачі для обох гілок (менеджер і
  // репетитор) — раніше JSX жив лише в менеджерській, і чотири задачі
  // репетитора рахувались та викидались.
  const renderSmartTaskCard = (task: (typeof smartTasks)[number]) => {
    const Icon = task.icon;
    const borderColor =
      task.tone === "destructive" ? "#3b82f6"
      : task.tone === "warning"    ? "#f59e0b"
      : "#d0d3e0";
    const iconBg =
      task.tone === "destructive" ? "rgba(59,130,246,0.12)"
      : task.tone === "warning"    ? "rgba(245,158,11,0.12)"
      : "rgba(208,211,224,0.25)";
    const iconColor =
      task.tone === "destructive" ? "#3b82f6"
      : task.tone === "warning"    ? "#f59e0b"
      : "var(--sub,#62677E)";
    if (task.remindPair) {
      return (
        <div key={task.key}
          className="ds-pop-in flex items-center gap-3 overflow-hidden rounded-[16px] bg-card py-3.5 pl-4 pr-3 shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
          style={{ borderLeft: `3.5px solid ${borderColor}` }}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: iconBg }}>
            <Icon className="h-4 w-4" style={{ color: iconColor }} />
          </div>
          <Link to={task.to} className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>{task.title}</p>
            <p className="mt-0.5 text-[14px] leading-snug" style={{ color: "var(--ds-sub)" }}>{task.description}</p>
          </Link>
          <RemindDebtButton
            studentId={task.remindPair.studentId}
            tutorId={task.remindPair.tutorId}
            studentName={task.remindPair.name}
            lastRemindedAt={lastRemindedAt(task.remindPair.studentId, task.remindPair.tutorId)}
            onSent={() => markReminded(task.remindPair.studentId, task.remindPair.tutorId)}
          />
        </div>
      );
    }
    return task.payTutorId ? (
      <div key={task.key}
        className="ds-pop-in flex items-center gap-3 overflow-hidden rounded-[16px] bg-card py-3.5 pl-4 pr-3 shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
        style={{ borderLeft: `3.5px solid ${borderColor}` }}>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: iconBg }}>
          <Icon className="h-4 w-4" style={{ color: iconColor }} />
        </div>
        <Link to={task.to} className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>{task.title}</p>
          <p className="mt-0.5 text-[14px] leading-snug" style={{ color: "var(--ds-sub)" }}>{task.description}</p>
        </Link>
        <button type="button" disabled={payingTutor === task.payTutorId}
          onClick={() => markPayoutPaid(task.payTutorId!)}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-[11px] px-3 text-[14px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{ background: "linear-gradient(135deg,#2BBFAA,#25a896)", fontFamily: "Inter, system-ui, sans-serif", boxShadow: "0 6px 16px -8px rgba(43,191,170,.6)" }}>
          {payingTutor === task.payTutorId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
          {t("dashboardExtra.paidBtn")}
        </button>
      </div>
    ) : (
      <Link key={task.key} to={task.to} className="block group">
        <div
          className="ds-pop-in flex items-center gap-3 overflow-hidden rounded-[16px] bg-card py-3.5 pl-4 pr-3.5 shadow-[0_1px_4px_rgba(0,0,0,0.06)] transition-all duration-200 active:scale-[0.98] group-hover:shadow-[0_4px_16px_rgba(0,0,0,0.09)]"
          style={{ borderLeft: `3.5px solid ${borderColor}` }}
        >
          <div
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
            style={{ background: iconBg }}
          >
            <Icon className="h-4 w-4" style={{ color: iconColor }} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>
              {task.title}
            </p>
            <p className="mt-0.5 text-[14px] leading-snug" style={{ color: "var(--ds-sub)" }}>
              {task.description}
            </p>
          </div>
          <ChevronRight className="ml-1 h-4 w-4 flex-shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5" />
        </div>
      </Link>
    );
  };

  return (
    <>
      {/* Pull-to-refresh indicator — driven by pullProgress (0→1). Without this the
          pull gesture silently reloaded with no feedback and read as broken. */}
      {isPulling && (
        <div
          className="pointer-events-none fixed left-0 right-0 top-0 z-[60] flex justify-center"
          style={{ transform: `translateY(${Math.min(pullProgress, 1) * 10}px)` }}
        >
          <div
            className="mt-2 flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-semibold text-white shadow-lg"
            style={{ background: "#0f0f1a", opacity: Math.max(0.35, Math.min(pullProgress, 1)) }}
          >
            <RefreshCw
              className="h-4 w-4"
              style={{ color: "var(--teal)", transform: `rotate(${pullProgress * 270}deg)`, transition: "transform .08s linear" }}
            />
            {pullProgress >= 1 ? t("pullToRefresh.release") : t("pullToRefresh.pull")}
          </div>
        </div>
      )}
      {/* ── Hero ──────────────────────────────────────────────────────────── */}
      {/* Hero: dark bg on mobile for readability, transparent on desktop */}
      <div className="-mx-4 -mt-4 mb-3 overflow-hidden rounded-b-[24px] lg:mx-0 lg:mt-0 lg:mb-6 lg:rounded-[18px]">
        <div
          className="relative px-5 py-3 lg:px-0 lg:py-0"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              {/* Мобільне привітання тепер живе в хедері AppLayout — тут лише десктоп */}
              <h1 className="hidden font-display text-[26px] font-extrabold leading-tight text-foreground lg:block lg:text-[28px]">
                {timeEmoji}{" "}
                {greeting}{firstName ? <>{","}{" "}<span style={{ color: "var(--teal-text,#1a7a6c)" }}>{firstName}</span></> : "!"}
              </h1>
              <p className="mt-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-muted-foreground lg:mt-2 lg:text-[16px]">
                <Link
                  to="/schedule"
                  className="tap-44 inline-flex items-center gap-1 transition-colors hover:text-white"
                >
                  <CalendarDays className="h-3.5 w-3.5 flex-shrink-0" style={{ color: "var(--teal)" }} />
                  {t("dashboardExtra.lessonsToday", { count: todayLessons.length })}
                </Link>
                {/* 03.10, скарга власниці: «Показати всі біля Очікують оплати (2) на
                    дашборді, при натисканні просто цифра зникає». Кнопка «Показати всі»
                    стояла САМЕ ТУТ, у шапці, а розгортала список «Найближчі уроки» —
                    пів екрана нижче, за бульбашками, нотатками й блоком оплат. Тож дотик
                    не давав жодної видимої зміни: єдине, що відбувалось на очах, —
                    кнопка зникала сама (умова `!showAllUpcoming`), і згорнути назад було
                    нічим (`dashboard.hide` лежав у всіх трьох словниках непідключений).
                    Перенесено ПІД сам список, де наслідок видно відразу.
                    Поруч стояв напис «Очікують оплати» без числа й без адреси — саме
                    його й читали як «показати всі неоплачені». Тепер це посилання з
                    лічильником, що веде в борги.
                    amber-400 давав 1,54:1 на світлому тлі — на сонці напису просто
                    немає. amber-700 лишає сигнал і дає 5,3:1 (аудит 10.09).
                    15.11: репетиторці школи — ні. Її «очікують оплати» = уроки, за які
                    школа ще не виплатила, і рівно це число вже стоїть на картці «До
                    виплати» двома рядками нижче; а слово «оплати» читалось як «учні не
                    заплатили» — гроші учнів репетиторці школи не показуємо (рішення 11.11). */}
                {pendingPayments.length > 0 && !isHubTutor && (
                  <Link
                    to="/finances?tab=debts"
                    className="tap-44 inline-flex items-center gap-1 font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {t("dashboardExtra.pendingPaymentsTitle", { count: pendingCountLabel })}
                  </Link>
                )}
              </p>
              {/* Trial countdown — між афірмацією і кнопками, читабельно */}
              {isIndependentTutor && isTrial && trialUntil && trialUntil.getTime() > Date.now() && (
                <Link
                  to="/subscription"
                  className="mt-2 inline-flex max-w-full items-center gap-2 self-start rounded-full px-4 py-1 text-[15px] font-semibold transition-opacity hover:opacity-80"
                  style={{
                    background: trialDaysLeft <= 3 ? "rgba(245,158,11,.15)" : "rgba(43,191,170,.12)",
                    color: trialDaysLeft <= 3 ? "#b45309" : "#25a896",
                    border: `1px solid ${trialDaysLeft <= 3 ? "rgba(245,158,11,.35)" : "rgba(43,191,170,.35)"}`,
                  }}
                >
                  <Sparkles className="h-4 w-4 shrink-0" style={{ color: trialDaysLeft <= 3 ? "#f59e0b" : "#2BBFAA" }} />
                  {t("trial.remaining")}{" "}
                  <strong>{t("trial.day", { count: trialDaysLeft })}</strong>
                  <span className="hidden sm:inline">{" "}· {t(isNativeApp() ? "trial.connectProNative" : "trial.connectPro", { price: priceLabel("monthly") })} →</span>
                  <span className="sm:hidden">{" "}→</span>
                </Link>
              )}
            </div>
            <div className="flex shrink-0 items-start gap-2 pt-0.5">
              {/* Golden bell — top right, standalone */}
              {/* Desktop bell now comes from AppLayout (one global fixed bell) */}
              {/* Burger menu */}
              {isStudent && !isTutor && !isManager && (
                <FindTutorDialog
                  trigger={
                    <Button size="sm" className="h-11 rounded-xl text-[14px]" style={{ background: "var(--teal)" }}>
                      <HandHeart className="h-4 w-4" />
                    </Button>
                  }
                />
              )}
            </div>
          </div>
        </div>
      </div>



      <QuickLessonDialog
        open={quickLessonOpen}
        onOpenChange={setQuickLessonOpen}
        startsAt={null} /* 24.09: без слота — форма сама підставить звичний час пари */
        onCreated={() => { loadData(); obProgress.refetch(); }}
        variant={isManager ? "manager" : isHubTutor ? "hub" : "independent"}
      />

      {loading || wsLoading ? ( /* P8: без кадрів чужого кабінету */
        <DashboardSkeleton />
      ) : loadError ? (
        <ErrorState onRetry={() => void loadData()} />
      ) : (
        <div className="space-y-4 sm:space-y-6 max-w-full overflow-x-clip">
          {/* Trial banner moved: mobile shows under Streak; desktop shows compact chip in hero header */}

          {/* ── Тріал закінчується — персональні цифри ── */}
          {showTrialBanner && (
            <div className="mb-4" style={{ position: "relative", borderRadius: 18, padding: "14px 44px 14px 16px",
              background: "linear-gradient(135deg,#FFF7E6,#FFEFD0)", border: "1px solid rgba(245,181,68,.45)" }}>
              <button onClick={() => { setTrialBannerHidden(true); if (trialBannerKey) localStorage.setItem(trialBannerKey, "1"); }}
                aria-label={t("common.close")} style={{ position: "absolute", top: 10, right: 10, width: 44, height: 44, borderRadius: 9,
                  border: "none", background: "rgba(154,106,18,.12)", color: "#9a6a12", cursor: "pointer" }}>✕</button>
              <p style={{ fontFamily: "Inter, system-ui, sans-serif", fontWeight: 800, fontSize: 15.5, color: "#7a5a14" }}>
                {t("dashboardExtra.trialEndingTitle", { count: trialDaysLeft })}
              </p>
              <p style={{ fontSize: 15, color: "#9a6a12", marginTop: 3, lineHeight: 1.45 }}>
                {t("dashboardExtra.trialEndingBodyPrefix")} <b>{trialStats.done}</b> {t("dashboardExtra.trialEndingBodyMid")} <b>{formatPrice(trialStats.earned, profitByCur[0]?.[0] ?? "UAH")}</b> {t("dashboardExtra.trialEndingBodySuffix")}
              </p>
              <button onClick={() => navigate("/subscription")}
                style={{ marginTop: 10, height: 40, padding: "0 16px", borderRadius: 11, border: "none", cursor: "pointer",
                  background: "linear-gradient(135deg,#2BBFAA,#25a896)", color: "#0f0f1a",
                  fontFamily: "Inter, system-ui, sans-serif", fontWeight: 700, fontSize: 15,
                  boxShadow: "0 6px 16px -6px rgba(43,191,170,.7)" }}>
                {t("dashboardExtra.trialEndingCta")}
              </button>
            </div>
          )}
          {/* 21.11 (рішення власниці п. 3): «Мій день» менеджера починається з грошей і людей.
              Спершу — заявки «я оплатив» (гроші вже прийшли, лишилось підтвердити); коли їх
              немає — ОДНА найтерміновіша справа з однією дією: кому нагадати про борг → учень
              без репетитора → нова заявка. Решта — у «Що зробити далі» нижче, без повтору. */}
          {/* без обгортки: коли нема ні заявок, ні справи, тут немає жодного вузла (і відступу) */}
          {isManager && <PaymentClaimsCard onCount={setClaimsCount} />}
          {isManager && claimsCount === 0 && managerFocus && (
            <section data-manager-focus="" aria-label={t("managerFocus.title")}>
              <p className="mb-2 text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub, var(--ds-sub))" }}>
                {t("managerFocus.title")}
              </p>
              {renderSmartTaskCard(managerFocus)}
            </section>
          )}
          {(isTutor || isManager) && (
            <DayBlock
              lessons={todayLessons
                .filter((l) => (isManager ? true : l.tutor_id === user?.id))
                .map((l) => ({
                  id: l.id, starts_at: l.starts_at, duration_minutes: (l as any).duration_minutes,
                  subject: l.subject, status: l.status, student_id: l.student_id, tutor_id: l.tutor_id,
                  student_payment_status: l.student_payment_status,
                  meetingHref: effectiveMeetingUrl(l),
                  studentName: l.student_id ? (profiles[l.student_id] ?? "—").split(" ")[0] : t("groupLessons.cardLabel"),
                }))}
              tomorrow={dayBlockTomorrow}
              pendingCount={closeDayRows.length}
              pendingOlder={closeDayRows.some((r) => localKey(new Date(r.starts_at)) !== todayKey)}
              onJoin={(href, id) => { logEvent("join_clicked", { from: "dayblock" }); void maybeAutoStartFireflies(id, href); window.open(href, "_blank", "noopener"); }}
              onComplete={async (id, alsoPaid) => {
                await updateStatus(id, "completed");
                if (alsoPaid) updatePayment(id, "student_payment_status", "paid" as PaymentStatus);
              }}
              onWriteSummary={(id) => setOpenLessonId(id)}
              onCloseDay={() => setCloseDayOpen(true)}
              onOpenQueue={afterLessonQueue.length > 0 ? () => setQueueOpen(true) : undefined}
              onPlanNext={() => navigate("/schedule?create=1")}
              onOpenSchedule={() => navigate("/schedule")}
              canMarkPaid={isIndependentTutor || isManager}
              paidLabelKey={isManager ? "dayBlock.andStudentPaid" : "dayBlock.andPaid"}
              isOwnLesson={isManager ? (l) => l.tutor_id === user?.id : undefined}
            />
          )}

          {/* A11: прогрес онбордингу — одразу під блоком дня, не в підвалі. */}
          {/* 13.11: банер рахує кроки МАЙСТРА, а не зроблене. Людина, яка пропустила майстер
              і сама додала учня та урок, бачила «0% готово» поруч зі своїми ж уроками.
              Учень і урок є — простір налаштовано; решта приходить підказками нижче. */}
          {!(obProgress.hasAnyStudent && lessons.length > 0) && <TutorWelcomeBanner />}


          {/* ── INDEPENDENT TUTOR: metric cards (mobile 2-col, desktop 3-col bento) ─── */}
          {isIndependentTutor && (
            <>
              {/* Mobile: Profit (2/3) + Students (1/3) */}
              <div className="grid grid-cols-3 gap-3 lg:hidden">
                <Link to="/finances" className="col-span-2 block overflow-hidden rounded-[18px] px-4 py-2.5 relative hover:shadow-sm transition-shadow"
                  style={{ background: "linear-gradient(135deg,#0f0f1a,#1a1f3a)" }}>
                  <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "#6b7a99" }}>
                    💰 {t("dashboard.cardReceived")}
                  </p>
                  <p className="mt-1 font-extrabold leading-none"
                    style={{ fontSize: profitByCur.length > 1 ? 18 : 23, color: "var(--teal,#2BBFAA)", fontFamily: "Inter, system-ui", letterSpacing: "-0.02em" }}>
                    {independentProfitLabel}
                  </p>
                  {profitGrowthPct !== null && (
                    <p className="mt-1 text-[14px] font-bold"
                      style={{ color: profitGrowthPct >= 0 ? "hsl(var(--success))" : "hsl(var(--destructive))" }}>
                      {profitGrowthPct >= 0 ? "↑" : "↓"} {profitGrowthPct >= 0 ? "+" : ""}{profitGrowthPct}% {t("dashboard.vsLastMonth")}
                    </p>
                  )}
                  <div className="mt-1.5 relative" style={{ height: 10 }}>
                    <div className="absolute bottom-0 left-0 right-0 flex items-end gap-0.5" style={{ height: "100%" }}>
                      {monthlyProfitBars.map((h, i) => (
                        <div key={i} className="flex-1 rounded-sm"
                          style={{ height: `max(${h}%, 3px)`, background: i === 5 ? "#2BBFAA" : "rgba(43,191,170,0.2)" }} />
                      ))}
                    </div>
                  </div>
                </Link>
                <Link to="/my-students" className="flex flex-col justify-center rounded-[18px] border bg-card px-3 py-2 hover:shadow-sm transition-shadow"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div className="w-7 h-7 rounded-[9px] flex items-center justify-center mb-1"
                    style={{ background: "rgba(43,191,170,0.1)" }}>
                    <GraduationCap className="h-4 w-4" style={{ color: "#2BBFAA" }} />
                  </div>
                  <p className="font-extrabold leading-none"
                    style={{ fontSize: 23, fontFamily: "Inter, system-ui", color: "var(--txt,#0f0f1a)", letterSpacing: "-0.02em" }}>
                    {myStudentCount ?? 0}
                  </p>
                  <p className="mt-0.5 text-[13px]" style={{ color: "var(--sub,#62677E)" }}>
                    {t("dashboard.cardStudentsShort")}
                  </p>
                </Link>
              </div>

              {/* Desktop bento: 4 compact cards — height ~56px */}
              {/* 13.09: коли рівня чи серії ще немає, тут малювались ПОРОЖНІ
                  картки з рамкою — на головному екрані вони читаються як «щось
                  не завантажилось». Інваріант «відсутнє рендериться як
                  відсутнє»: замість заглушки сітка просто стає вужчою. */}
              <div className={`hidden lg:grid lg:gap-3 ${SHOW_GAMIFICATION && level && streak ? "lg:grid-cols-4" : SHOW_GAMIFICATION && (level || streak) ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
                {/* 1. Profit */}
                <Link to="/finances" className="overflow-hidden rounded-[14px] px-3 py-2 flex items-center gap-3 hover:shadow-sm transition-shadow"
                  style={{ background: "linear-gradient(135deg,#0f0f1a,#1a1f3a)", minHeight: 56 }}>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold uppercase tracking-wider" style={{ color: "#8a96b3" }}>
                      💰 {t("dashboard.cardReceived")}
                    </p>
                    <p className="font-black leading-none mt-0.5"
                      style={{ fontSize: profitByCur.length > 1 ? 20 : 30, color: "#2BBFAA", fontFamily: "Inter, system-ui", letterSpacing: "-0.02em" }}>
                      {independentProfitLabel}
                    </p>
                    {profitGrowthPct !== null && (
                      <p className="text-[14px] font-bold mt-0.5"
                        style={{ color: profitGrowthPct >= 0 ? "hsl(var(--success))" : "hsl(var(--destructive))" }}>
                        {profitGrowthPct >= 0 ? "↑ +" : "↓ "}{profitGrowthPct}%
                      </p>
                    )}
                  </div>
                </Link>

                {/* 2. Students */}
                <Link to="/my-students" className="rounded-[14px] border bg-card px-3 py-2 flex items-center gap-2.5 hover:shadow-sm transition-shadow"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))", minHeight: 56 }}>
                  <div className="w-7 h-7 rounded-[8px] flex items-center justify-center flex-shrink-0"
                    style={{ background: "rgba(43,191,170,0.1)" }}>
                    <GraduationCap className="h-3.5 w-3.5" style={{ color: "#2BBFAA" }} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold uppercase tracking-wider" style={{ color: "var(--sub,#62677E)" }}>
                      {t("dashboard.cardStudents")}
                    </p>
                    <p className="font-black leading-none mt-0.5"
                      style={{ fontSize: 30, fontFamily: "Inter, system-ui", color: "var(--txt,#0f0f1a)", letterSpacing: "-0.02em" }}>
                      {myStudentCount ?? 0}
                    </p>
                  </div>
                </Link>

                {/* 3. Level */}
                {SHOW_GAMIFICATION && level ? (
                  <Link to="/achievements" aria-label={t("nav.achievements")}
                    className="rounded-[14px] border bg-card px-3 py-2 flex items-center gap-2.5 transition-shadow hover:shadow-md"
                    style={{ borderColor: "var(--border,var(--ds-border,#eceef3))", minHeight: 56 }}>
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold uppercase tracking-wider" style={{ color: "var(--sub,#62677E)" }}>
                        🏅 {t("dashboardExtra.cardLevel")}
                      </p>
                      <p className="font-black text-[18px] leading-tight mt-0.5" style={{ fontFamily: "Inter, system-ui" }}>
                        {level.emoji} {level.name}
                      </p>
                    </div>
                  </Link>
                ) : null}

                {/* 4. Streak */}
                {SHOW_GAMIFICATION && streak ? (
                  <Link to="/achievements" aria-label={t("nav.achievements")}
                    className="rounded-[14px] border bg-card px-3 py-2 flex items-center gap-2.5 transition-shadow hover:shadow-md"
                    style={{ borderColor: "var(--border,var(--ds-border,#eceef3))", minHeight: 56,
                             background: streak.current_streak > 0 ? "linear-gradient(135deg,rgba(245,158,11,.10),var(--ds-surface,#fff))" : "var(--ds-surface,#fff)" }}>
                    <span className="text-xl flex-shrink-0">🔥</span>
                    <div className="min-w-0">
                      <p className="text-[14px] font-bold uppercase tracking-wider" style={{ color: "var(--sub,#62677E)" }}>
                        {t("dashboardExtra.streakLabel")}
                      </p>
                      <p className="font-black text-[18px] leading-tight mt-0.5" style={{ fontFamily: "Inter, system-ui" }}>
                        {t("dashboardExtra.streakDays", { count: streak.current_streak })}
                      </p>
                    </div>
                  </Link>
                ) : null}
              </div>

            </>
          )}

          {/* ── INDEPENDENT TUTOR: Notes always above lessons ── */}
          {isIndependentTutor && (
            <div className="space-y-3">
              <TutorNotesCard />
              {/* Важіль 4 (аудит шляхів 24.09): «Оля каже, що оплатила суму X ·
                  Підтвердити / Ні» — там, де людина починає день. Картки немає,
                  коли заявок немає (привид «заявок немає 🎉» — це шум). */}
              <PaymentClaimsCard />
              {/* №11 (ідеї 01.09): домовленості з останніх уроків (Fireflies) —
                  на дашборд, а не на три тапи вглиб. Лише репетиторська персона. */}
              <ActionItemsCard onOpenLesson={(id) => setOpenLessonId(id)} />
            </div>
          )}


          {/* ── MANAGER: Profit dark card + 3 stat cards ─────────────── */}
          {isManager && (
            <>
              {/* 11.11: порожня школа — спершу веде «Запуск школи» (сама зникає з першим уроком) */}
              <SchoolSetupCard />
              {/* Mobile/tablet: Profit (2/3) + Students (1/3); then Tutors + Lessons.
                  Desktop (lg) uses the 4-col grid below. Profit taps → Finances. */}
              <div className="grid grid-cols-3 gap-3 lg:hidden">
                <Link
                  to="/finances"
                  className="col-span-2 block overflow-hidden rounded-[18px] p-4 sm:p-5 hover:shadow-sm transition-shadow"
                  style={{ background: "linear-gradient(135deg, #0f0f1a 0%, #1a1a3e 100%)" }}
                >
                  <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "#6b7a99" }}>
                    💰 {t("dashboard.cardProfit")}
                  </p>
                  <p className="mt-2 text-[30px] font-extrabold leading-none" style={{ color: "var(--teal)" }}>
                    {managerProfitLabel}
                  </p>
                  {profitGrowthPct !== null && (
                    <p className="mt-1 text-[14px] font-medium" style={{ color: profitGrowthPct >= 0 ? "hsl(var(--success))" : "hsl(var(--destructive))" }}>
                      {profitGrowthPct >= 0 ? "↑" : "↓"} {profitGrowthPct >= 0 ? "+" : ""}{profitGrowthPct}% {t("dashboard.vsLastMonth")}
                    </p>
                  )}
                  <div className="mt-3 flex items-end gap-1" style={{ height: "20px" }}>
                    {monthlyProfitBars.map((h, i) => (
                      <div key={i} className="flex-1 rounded-sm" style={{ height: `max(${h}%, 3px)`, background: i === 5 ? "var(--teal)" : "rgba(43,191,170,0.2)" }} />
                    ))}
                  </div>
                </Link>
                <Link to="/people?tab=students" className="col-span-1 flex flex-col justify-center rounded-[18px] border bg-card p-3 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div className="w-8 h-8 rounded-[10px] flex items-center justify-center mb-2" style={{ background: "rgba(43,191,170,0.1)" }}>
                    <GraduationCap className="h-4 w-4" style={{ color: "#2BBFAA" }} />
                  </div>
                  {/* MANAGER card: hub-wide studentCount (myStudentCount is loaded only for
                      independent tutors — rendering it here showed a permanent 0). */}
                  <p className="font-extrabold leading-none" style={{ fontSize: 28, fontFamily: "Inter, system-ui", color: "var(--txt,#0f0f1a)", letterSpacing: "-0.02em" }}>{studentCount}</p>
                  <p className="mt-1 text-[14px]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardStudents")}</p>
                </Link>
              </div>
              {/* Tutors + Lessons today — mobile/tablet (lg uses the 4-col grid below) */}
              <div className="grid grid-cols-2 gap-3 lg:hidden">
                <Link to="/people?tab=tutors" className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardTutors")}</p>
                    <p className="mt-1 text-[26px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>{tutorCount}</p>
                    <p className="mt-0.5 text-[14px]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardTutorsSub", { count: tutorCount })}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
                <Link to="/schedule" className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.todayLessons")}</p>
                    <p className="mt-1 text-[26px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>{todayLessons.length}</p>
                    {todayLessons.length === 0 && <p className="mt-0.5 text-[14px]" style={{ color: "var(--muted)" }}>{t("dashboard.todayFree")}</p>}
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
              </div>
              {/* Desktop lg: all 4 in one row */}
              <div className="hidden lg:grid lg:grid-cols-4 lg:gap-3">
                <Link
                  to="/finances"
                  className="block overflow-hidden rounded-[16px] p-4 hover:shadow-sm transition-shadow"
                  style={{ background: "linear-gradient(135deg, #0f0f1a 0%, #1a1a3e 100%)" }}
                >
                  <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "#6b7a99" }}>💰 {t("dashboard.cardProfit")}</p>
                  <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--teal)" }}>{managerProfitLabel}</p>
                  <p className="mt-0.5 text-[14px] font-medium" style={{ color: "#6b7a99" }}>{profitPeriodLabel[profitPeriod]}</p>
                  <div className="mt-2 flex items-end gap-0.5" style={{ height: "16px" }}>
                    {monthlyProfitBars.map((h, i) => (
                      <div key={i} className="flex-1 rounded-sm"
                        style={{ height: `max(${h}%, 3px)`, background: i === 5 ? "var(--teal)" : "rgba(43,191,170,0.2)" }} />
                    ))}
                  </div>
                </Link>
                <Link to="/people?tab=tutors" className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardTutors")}</p>
                    <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>{tutorCount}</p>
                    <p className="mt-0.5 text-[14px]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardTutorsSub", { count: tutorCount })}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
                <Link to="/people?tab=students" className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardStudents")}</p>
                    {/* MANAGER card: hub-wide studentCount, NOT myStudentCount (see above) */}
                    <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>{studentCount}</p>
                    <p className="mt-0.5 text-[14px]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.cardStudentsSub", { count: studentCount })}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
                <Link to="/schedule" className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow" style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}>
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>{t("dashboard.todayLessons")}</p>
                    <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>{todayLessons.length}</p>
                    {todayLessons.length === 0 && <p className="mt-0.5 text-[14px]" style={{ color: "var(--muted)" }}>{t("dashboard.todayFree")}</p>}
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
              </div>
            </>
          )}

          {/* Notes — ALWAYS directly under the bubbles, nowhere else (manager). */}
          {/* Заявки «я оплатив» менеджера (важіль 4) — 21.11 переїхали на самий верх «Мого дня». */}
          {isManager && (
            <div className="mt-4 space-y-3">
              <TutorNotesCard />
            </div>
          )}

          {/* Top-10% badge (№5: перцентиль тепер із RPC; ≤10 — бо GREATEST(1,…) дає 10 і для найкращого з десяти) */}
          {isTutor && !isManager && topPercentile !== null && topPercentile <= 10 && (
            <TopTutorBadge percentile={topPercentile} />
          )}
          {isIndependentTutor && user && localStorage.getItem(`pending_invite_reminder_${user.id}`) === "1" && (
            <div className="flex items-start justify-between gap-3 rounded-[16px] border border-primary/30 bg-primary/5 p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/15 text-primary">
                  <HandHeart className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{t("dashboardExtra.inviteTitle")}</p>
                  <p className="mt-0.5 text-[14px] text-muted-foreground">
                    {t("dashboardExtra.inviteBody")}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => setAddStudentOpen(true)}>
                      {t("dashboardExtra.inviteCta")}
                    </Button>
                  </div>
                </div>
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="h-11 w-11 shrink-0"
                aria-label={t("dashboardExtra.inviteDismissAria")}
                onClick={() => {
                  localStorage.removeItem(`pending_invite_reminder_${user.id}`);
                  // Force re-render via state bump
                  setAddStudentOpen((v) => v);
                  loadData();
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
          {isHubTutor && (
            <div className="mt-4 space-y-4">
              {/* Violet hub chip — «Хаб «{hubName}»». No hub-name source in DB yet,
                  so falls back to «Хаб» (see followups). Desktop-only: on mobile the
                  dark payout card header carries the same chip — двічі на екран зайве. */}
              <div className="hidden lg:flex">
                <span
                  className="inline-flex h-[30px] flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[14px] font-bold"
                  style={{
                    background: "rgba(124,58,237,.12)",
                    color: "#7c3aed",
                    boxShadow: "inset 0 0 0 1px rgba(124,58,237,.28)",
                  }}
                >
                  <GraduationCap className="h-[15px] w-[15px]" />
                  {t("hubTutor.hubChip", { name: myHub?.name ?? t("hubTutor.hubFallbackName") })}
                </span>
              </div>
              {/* Mobile/tablet bubbles (lg uses the manager-style compact row
                  below): payout full-width, then the two stat tiles in a row. */}
              <div className="grid grid-cols-2 gap-3 lg:hidden">
              {/* «До виплати від хабу» — dark gradient card. Money = own
                  tutor_payout + own rate ONLY. Never student_price / hub margin.
                  Tap → Finances (the money bubble is clickable for every role). */}
              <Link
                to="/finances"
                className="col-span-2 block overflow-hidden rounded-[16px] p-[18px] text-white hover:shadow-sm transition-shadow"
                style={{
                  background: "linear-gradient(135deg, #0f0f1a 0%, #1a1a3e 100%)",
                  boxShadow: "0 14px 34px -18px rgba(15,15,26,.7)",
                }}
              >
                {/* 15.11: підпис і чип школи ділили один рядок — довга назва школи стискала
                    підпис у стовпчик «ДО / ВИПЛАТИ / ВІД / ШКОЛИ». Тепер підпис цілий, а чип,
                    якщо не вміщається, переходить нижче й обрізає задовгу назву. */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span
                    className="whitespace-nowrap text-[14px] font-bold uppercase tracking-[0.08em]"
                    style={{ color: "rgba(255,255,255,.6)" }}
                  >
                    💼 {t("hubTutor.payoutDueTitle")}
                  </span>
                  <span
                    className="inline-flex h-[30px] max-w-full min-w-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-bold"
                    style={{ background: "rgba(255,255,255,.16)", color: "#fff" }}
                  >
                    <GraduationCap className="h-[15px] w-[15px] flex-shrink-0" />
                    <span className="truncate">{t("hubTutor.hubChip", { name: myHub?.name ?? t("hubTutor.hubFallbackName") })}</span>
                  </span>
                </div>
                <p
                  className="mt-3 text-[40px] font-extrabold leading-none"
                  style={{ color: "var(--teal)", letterSpacing: "-0.02em" }}
                >
                  {formatPrice(hubPayoutDue, "UAH")}
                </p>
                {hubPayoutDue > 0 ? (
                  <div className="mt-3.5 flex flex-wrap items-center gap-2">
                    {hubNextPayout && (
                      <span
                        className="inline-flex h-[32px] items-center gap-1.5 rounded-full px-3 text-[14px] font-bold"
                        style={{ background: "rgba(255,255,255,.1)" }}
                      >
                        <CalendarDays className="h-4 w-4" />
                        {hubNextPayout.toLocaleDateString(getLocale(), { day: "numeric", month: "long" })}
                      </span>
                    )}
                    <span
                      className="inline-flex h-[32px] items-center rounded-full px-3 text-[14px] font-bold"
                      style={{ background: "rgba(255,255,255,.1)" }}
                    >
                      {t("hubTutor.payoutLessonsChip", { count: hubPayoutLessonsCount })}
                    </span>
                  </div>
                ) : (
                  <p className="mt-2.5 text-[15px]" style={{ color: "rgba(255,255,255,.66)" }}>
                    {hubNextPayout
                      ? t("hubTutor.payoutOn", {
                          date: hubNextPayout.toLocaleDateString(getLocale(), { day: "numeric", month: "long" }),
                        })
                      : t("hubTutor.payoutEmptyHint")}
                  </p>
                )}
                {hubRate != null && hubRate > 0 && (
                  <div
                    className="mt-4 flex items-center justify-between border-t pt-3.5"
                    style={{ borderColor: "rgba(255,255,255,.12)" }}
                  >
                    <span className="text-[15px]" style={{ color: "rgba(255,255,255,.6)" }}>
                      {t("hubTutor.rateFooterLabel")}
                    </span>
                    <span className="text-[18px] font-extrabold" style={{ color: "#4ade80" }}>
                      {formatPrice(hubRate, "UAH")}
                    </span>
                  </div>
                )}
              </Link>

              {/* Two stat tiles: hub students + lessons today — direct children of
                  the bento grid above (stacked on the right of the payout hero on
                  desktop; a 2-col row under it on mobile). */}
                <div
                  className="flex flex-col justify-center rounded-[18px] border bg-card p-[18px]"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}
                >
                  <div
                    className="mb-3 flex h-10 w-10 items-center justify-center rounded-[12px]"
                    style={{ background: "rgba(124,58,237,.1)" }}
                  >
                    <GraduationCap className="h-5 w-5" style={{ color: "#7c3aed" }} />
                  </div>
                  <p
                    className="text-[30px] font-extrabold leading-none"
                    style={{ color: "var(--txt,#0f0f1a)", letterSpacing: "-0.02em" }}
                  >
                    {hubStudentCount ?? 0}
                  </p>
                  <p className="mt-1.5 text-[15px]" style={{ color: "var(--sub,#62677E)" }}>
                    {t("hubTutor.hubStudentsLabel", { count: hubStudentCount ?? 0 })}
                  </p>
                </div>
                <div
                  className="flex flex-col justify-center rounded-[18px] border bg-card p-[18px]"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}
                >
                  <div
                    className="mb-3 flex h-10 w-10 items-center justify-center rounded-[12px]"
                    style={{ background: "rgba(43,191,170,.1)" }}
                  >
                    <CalendarDays className="h-5 w-5" style={{ color: "var(--teal)" }} />
                  </div>
                  <p
                    className="text-[30px] font-extrabold leading-none"
                    style={{ color: "var(--txt,#0f0f1a)", letterSpacing: "-0.02em" }}
                  >
                    {hubLessonsTodayCount}
                  </p>
                  <p className="mt-1.5 text-[15px]" style={{ color: "var(--sub,#62677E)" }}>
                    {t("hubTutor.lessonsTodayLabel", { count: hubLessonsTodayCount })}
                  </p>
                </div>
              </div>

              {/* Desktop lg: payout (dark) + students + lessons today in ONE row —
                  same compact card style as the manager dashboard so the hub-tutor
                  cabinet looks as filled/polished on a wide screen. */}
              <div className="hidden lg:grid lg:grid-cols-3 lg:gap-3">
                {/* Payout (dark) — own tutor_payout + own rate ONLY. → Finances. */}
                <Link
                  to="/finances"
                  className="block overflow-hidden rounded-[16px] p-4 hover:shadow-sm transition-shadow"
                  style={{ background: "linear-gradient(135deg, #0f0f1a 0%, #1a1a3e 100%)" }}
                >
                  <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "#6b7a99" }}>
                    💼 {t("hubTutor.payoutDueTitle")}
                  </p>
                  <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--teal)" }}>
                    {formatPrice(hubPayoutDue, "UAH")}
                  </p>
                  <p className="mt-0.5 text-[14px] font-medium" style={{ color: "#6b7a99" }}>
                    {hubNextPayout
                      ? t("hubTutor.payoutOn", {
                          date: hubNextPayout.toLocaleDateString(getLocale(), { day: "numeric", month: "long" }),
                        })
                      : profitPeriodLabel[profitPeriod]}
                  </p>
                  {hubRate != null && hubRate > 0 && (
                    <p className="mt-2 text-[14px] font-semibold" style={{ color: "#4ade80" }}>
                      {t("hubTutor.rateFooterLabel")}: {formatPrice(hubRate, "UAH")}
                    </p>
                  )}
                </Link>
                {/* Hub students (no dedicated page for hub tutor → plain card, no chevron) */}
                <div
                  className="flex items-center justify-between rounded-[16px] border bg-card p-4"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}
                >
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>
                      {t("hubTutor.hubStudentsTitle")}
                    </p>
                    <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>
                      {hubStudentCount ?? 0}
                    </p>
                    <p className="mt-0.5 text-[14px]" style={{ color: "var(--sub,#62677E)" }}>
                      {t("dashboard.cardStudentsSub")}
                    </p>
                  </div>
                  <GraduationCap className="h-5 w-5" style={{ color: "#7c3aed" }} />
                </div>
                {/* Lessons today → Schedule (chevron) */}
                <Link
                  to="/schedule"
                  className="flex items-center justify-between rounded-[16px] border bg-card p-4 hover:shadow-sm transition-shadow"
                  style={{ borderColor: "var(--border,var(--ds-border,#eceef3))" }}
                >
                  <div>
                    <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub,#62677E)" }}>
                      {t("dashboard.todayLessons")}
                    </p>
                    <p className="mt-1.5 text-[30px] font-extrabold leading-none" style={{ color: "var(--txt,#0f0f1a)" }}>
                      {hubLessonsTodayCount}
                    </p>
                    {hubLessonsTodayCount === 0 && (
                      <p className="mt-0.5 text-[14px]" style={{ color: "var(--muted)" }}>{t("dashboard.todayFree")}</p>
                    )}
                  </div>
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                </Link>
              </div>

              {/* Notes — ALWAYS directly under the bubbles, nowhere else (hub tutor:
                  the payout card + these two stat tiles ARE the hub "bubbles"). */}
              <TutorNotesCard />

              {/* №11: домовленості з уроків (Fireflies) — і хабовому репетитору */}
              <ActionItemsCard onOpenLesson={(id) => setOpenLessonId(id)} />

              {/* «Pro активний — від хабу» — replaces any upsell for hub tutors. */}
              <div
                className="flex items-center gap-3 rounded-[16px] p-[14px]"
                style={{
                  background: "rgba(124,58,237,.07)",
                  border: "1px solid rgba(124,58,237,.25)",
                }}
              >
                <div
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[13px]"
                  style={{ background: "rgba(124,58,237,.14)", color: "#7c3aed" }}
                >
                  <Crown className="h-[22px] w-[22px]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-extrabold" style={{ color: "var(--txt,#0f0f1a)" }}>
                    {t("hubTutor.proActiveTitle")}
                  </p>
                  <p className="text-[14px]" style={{ color: "var(--sub,#62677E)" }}>
                    {t("hubTutor.proActiveDesc")}
                  </p>
                </div>
              </div>

              {/* NO PendingPaymentsCard for hub tutors: it reads student_price and lets
                  the viewer mark/remind student→HUB debt — money the hub is owed, not
                  the tutor. The hub tutor's own due is the «До виплати від хабу» card
                  above (hubPayoutDue). Showing student receivables here leaked the hub's
                  revenue to the tutor. Manager/independent usages are untouched. */}
              {/* «Написати менеджеру» — one of the two things a hub tutor opens the
                  app to do, so it's a prominent teal action, not a quiet gray outline. */}
              <button
                type="button"
                disabled={openingManagerChat}
                onClick={openManagerChat}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-[13px] text-[15px] font-bold transition-opacity active:opacity-80 disabled:opacity-70"
                style={{ background: "rgba(43,191,170,.12)", color: "var(--teal-text,#1a7a6c)", boxShadow: "inset 0 0 0 1px rgba(43,191,170,.32)" }}
              >
                {openingManagerChat ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
                {t("dashboard.hubManager")}
              </button>
            </div>
          )}

          {isStudent && !isTutor && !isManager && user && (
            <div className="mt-4">
              <StudentWalletCard studentId={user.id} />
            </div>
          )}

          {/* "До уваги" — past scheduled lessons not yet marked. Manager: across all
              tutors; independent tutor: own. Hub tutors get this at the TOP of their
              hub block instead (see above), so they're excluded here to avoid a
              duplicate marking card. */}

          {/* ── MANAGER: Pending payments list ─────────────────────────────── */}
          {/* 13.11: без жодного уроку святкувати «усі уроки оплачені» нічим — блок зʼявляється
              з першим уроком або боргом. */}
          {(isManager || isIndependentTutor) && (lessons.length > 0 || debtors.length > 0 || debtPartial) && (
            <div className="mt-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub, #666b82)" }}>
                  💰 {t("pendingPayments.title")}
                </p>
                {pendingPayments.length > 0 && (
                  <span className="text-[14px] font-semibold" style={{ color: "var(--warning-text,#B45309)" }}>
                    {debtPartial ? pendingCountLabel : t("finances.lessonsCount", { count: pendingPayments.length })}
                  </span>
                )}
              </div>

              {pendingPayments.length === 0 && debtors.length === 0 && !debtPartial ? (
                /* Empty state — all paid (01.11: лише коли й перенесених боргів немає) */
                <div
                  className="flex flex-col items-center gap-2 rounded-[16px] bg-card px-5 py-5 text-center"
                  style={{ boxShadow: "0 1px 4px rgba(0,0,0,0.05)" }}
                >
                  <span className="text-2xl">☀️</span>
                  <div>
                    <p className="text-[15px] font-semibold" style={{ color: "var(--txt, #0f0f1a)" }}>
                      {t("dashboard.allPaidTitle")}
                    </p>
                    <p className="mt-1 text-[14px]" style={{ color: "var(--sub, #666b82)" }}>
                      {t("dashboard.allPaidDesc")}
                    </p>
                  </div>
                </div>
              ) : (
                /* Lesson cards — same style as schedule list */
                <div className="space-y-2.5">
                  {debtPartial && (
                    <button
                      className="w-full rounded-[14px] px-3 py-2.5 text-left text-[14px] font-medium transition-colors"
                      style={{ background: "rgba(245,158,11,.12)", color: "var(--warning-text,#B45309)", minHeight: 44 }}
                      onClick={() => navigate("/finances?tab=debts")}
                    >
                      {t("dashboard.debtPartial")} →
                    </button>
                  )}
                  {[
                    ...pendingPayments.slice(0, 5),
                    ...Object.values(exitingPay).filter((l: any) => !pendingPayments.some((p) => p.id === l.id)),
                  ].map((lesson: any) => {
                    const tutorName = profiles[lesson.tutor_id] ?? "—";
                    const studentName = lesson.student_id ? (profiles[lesson.student_id] ?? "—") : ((lesson.group_id && groupNames.get(lesson.group_id)) || t("groupLessons.cardLabel"));
                    const meetingHref = effectiveMeetingUrl(lesson);
                    const isExiting = !!exitingPay[lesson.id];
                    return (
                      <div
                        key={lesson.id}
                        className="transition-all duration-500 ease-out"
                        style={isExiting ? { opacity: 0, transform: "translateX(32px) scale(0.97)" } : undefined}
                      >
                        <LessonCard
                          lesson={{ ...lesson, currency: pairCurrency[`${lesson.tutor_id}:${lesson.student_id}`] }}
                          role={isManager ? "manager" : "tutor"}
                          studentHref={studentMaterialsPath(flags, lesson.student_id)}
                          studentName={studentName}
                          tutorName={tutorName}
                          showTutor={isManager /* репетитор не читає на власному уроці «Репетитор: він сам» */}
                          meetingUrl={meetingHref}
                          onJoin={() => { logEvent("join_clicked", { from: "card" }); void maybeAutoStartFireflies(lesson.id, meetingHref ?? ""); }}
                          canCopy
                          onCopy={() => navigate(lesson.student_id ? `/schedule?create=1&student=${lesson.student_id}` : "/schedule?create=1")}
                          onAiNotes={() => setAiNotesOpen(true)}
                          onWallet={lesson.student_id ? () => setWalletPair({ tutor_id: lesson.tutor_id, student_id: lesson.student_id!, tutor_name: profiles[lesson.tutor_id] ?? "", student_name: profiles[lesson.student_id!] ?? "" }) : undefined}
                          chatPartnerId={user?.id === lesson.tutor_id ? lesson.student_id : lesson.tutor_id}
                          onContentClick={() => setOpenLessonId(lesson.id)}
                          onSetRate={setRateOf(lesson)}
                          onSetPrice={setPriceOf(lesson)}
                          className={lessonSourceTint(lesson.source)}
                          canEditStatus
                          statusOptions={["scheduled","completed","cancelled"] as LessonStatus[]}
                          onStatusChange={(s) => updateStatus(lesson.id, s)}
                          onPayChange={(field, paid) =>
                            field === "student" && paid
                              ? markPendingPaid(lesson)
                              : updatePayment(
                                  lesson.id,
                                  field === "student" ? "student_payment_status" : "tutor_payout_status",
                                  (paid ? "paid" : "unpaid") as PaymentStatus,
                                )
                          }
                        />
                      </div>
                    );
                  })}
                  {/* 01.11: перенесені з іншого обліку борги — не уроки, тому не картками,
                      а одним рядком із сумою; рахуються у «Фінансах» так само. */}
                  {carriedDebt.count > 0 && (
                    <button
                      className="w-full rounded-[14px] py-2.5 text-[14px] font-medium transition-colors"
                      style={{ background: "rgba(245,158,11,.12)", color: "var(--warning-text,#B45309)", minHeight: 44 }}
                      onClick={() => navigate("/finances?tab=debts")}
                    >
                      {t("dashboard.carriedDebt", { count: carriedDebt.count, sum: formatPrice(carriedDebt.sum, carriedDebt.currency) })} →
                    </button>
                  )}
                  {pendingPayments.length > 5 && (
                    <button
                      className="w-full rounded-[14px] py-2.5 text-[14px] font-medium transition-colors"
                      /* 03.10: напис був брендовим тилом на майже білому — 2,30:1.
                         Заливка лишається брендовою, напис бере текстовий токен. */
                      style={{ background: "var(--teal-l, #f0fdf9)", color: "var(--teal-text,#1a7a6c)", minHeight: 44 }}
                      onClick={() => navigate("/finances?tab=debts")}
                    >
                      {t("dashboard.showAll", { count: pendingCountLabel })} →
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-2 md:gap-6">
            <section className="order-1 min-w-0">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub, var(--ds-sub))" }}>
                  {isIndependentTutor
                    ? t("dashboardExtra.todayHeading", { count: todayLessons.length })
                    : t("dashboard.upcomingLessons")}
                </p>
                <button
                  className="text-[14px] font-semibold transition-colors hover:underline"
                  style={{ color: "var(--teal-text,#1a7a6c)" }}
                  onClick={() => navigate("/schedule")}
                >
                  {t("nav.schedule")} →
                </button>
              </div>
              <div className={`space-y-2.5 ${showAllUpcoming ? "max-h-[60vh] overflow-y-auto pr-1" : ""}`}>
                {upcomingLessons.length === 0 ? (
                  <div
                    /* 13.09: px-5 py-7 + 3xl-емодзі робили порожній стан
                       найважчим блоком екрана — на десктопі він перекрикував
                       і нотатки, і сам список уроків. Повітря вдвічі менше. */
                    className="flex flex-col items-center gap-2 rounded-[16px] bg-card px-5 py-5 text-center shadow-[0_1px_4px_rgba(0,0,0,0.05)]"
                  >
                    <span className="text-2xl">☀️</span>
                    <div>
                      {isIndependentTutor && (myStudentCount ?? 0) === 0 ? (
                        <>
                          <p className="text-[14px] font-semibold" style={{ color: "var(--ds-txt)" }}>{t("dashboardPageExtra.addFirstStudent")}</p>
                          <p className="mt-0.5 text-[14px]" style={{ color: "var(--ds-sub)" }}>{t("dashboardPageExtra.addFirstStudentHint")}</p>
                          <Button
                            size="sm"
                            className="mt-3 rounded-xl"
                            style={{ background: "var(--teal-l)", color: "var(--teal-text,#1a7a6c)", border: "1px solid rgba(43,191,170,0.3)" }}
                            onClick={() => setAddStudentOpen(true)}
                          >
                            <Plus className="h-4 w-4" />
                            {t("onboardingContent.addStudentCta")}
                          </Button>
                        </>
                      ) : (
                        <>
                          {/* 24.10, живий прод: у шапці «2 уроки сьогодні», у плитці
                              «УРОКІВ СЬОГОДНІ 2», а тут — «Сьогодні вільний день».
                              Обидва уроки вже проведені, і для менеджера/хабового
                              список «найближчих» свідомо показує лише ті, що ще не
                              закінчились (рішення 04.09: урок об 11:00 не «найближчий»
                              о 19:00). Список мав рацію — брехав ПІДПИС. Людина,
                              яка щойно провела два уроки, читає «вільний день» як
                              «застосунок їх втратив». Нічого не вигадуємо: коли
                              сьогодні уроки БУЛИ, кажемо саме це. */}
                          <p className="text-[14px] font-semibold" style={{ color: "var(--ds-txt)" }}>
                            {todayLessons.length > 0 ? t("dashboardExtra.todayNoMore") : t("dashboard.noUpcoming")}
                          </p>
                          <p className="mt-0.5 text-[14px]" style={{ color: "var(--ds-sub)" }}>
                            {todayLessons.length > 0 ? t("dashboardExtra.todayAllDone") : t("dashboardExtra.todayFreeDay")}
                          </p>
                          {isTutor && !isManager && (
                            <Button
                              size="sm"
                              className="mt-3 rounded-xl"
                              style={{ background: "var(--teal-l)", color: "var(--teal-text,#1a7a6c)", border: "1px solid rgba(43,191,170,0.3)" }}
                              // Both tutor kinds get the modern quick dialog (the hub
                              // variant reads hub students + creates source='hub').
                              onClick={() => setQuickLessonOpen(true)}
                            >
                              <Plus className="h-4 w-4" />
                              {t("dashboard.btnCreateLesson")}
                            </Button>
                          )}
                          {isStudent && !isTutor && !isManager && (
                            <div className="mt-3">
                              <FindTutorDialog
                                trigger={
                                  <Button size="sm" className="rounded-xl" style={{ background: "var(--teal-l)", color: "var(--teal-text,#1a7a6c)", border: "1px solid rgba(43,191,170,0.3)" }}>
                                    {t("dashboard.btnRequestTutor")}
                                  </Button>
                                }
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  upcomingLessons.map((lesson) => {
                    const isParticipant = user?.id === lesson.tutor_id || user?.id === lesson.student_id;
                    const meetingHref = effectiveMeetingUrl(lesson);
                    const tutorName = profiles[lesson.tutor_id] ?? "—";
                    const studentName = lesson.student_id ? (profiles[lesson.student_id] ?? "—") : ((lesson.group_id && groupNames.get(lesson.group_id)) || t("groupLessons.cardLabel"));

                    if (isManager && !isParticipant) {
                      const canEditStatus = true;
                      return (
                        <LessonCard
                          key={lesson.id}
                          lesson={{ ...lesson, currency: pairCurrency[`${lesson.tutor_id}:${lesson.student_id}`] }}
                          role={isManager ? "manager" : "tutor"}
                          studentHref={studentMaterialsPath(flags, lesson.student_id)}
                          studentName={studentName}
                          tutorName={tutorName}
                          showTutor={isManager /* репетитор не читає на власному уроці «Репетитор: він сам» */}
                          meetingUrl={meetingHref}
                          onJoin={() => { logEvent("join_clicked", { from: "card" }); void maybeAutoStartFireflies(lesson.id, meetingHref ?? ""); }}
                          canCopy
                          onCopy={() => navigate(lesson.student_id ? `/schedule?create=1&student=${lesson.student_id}` : "/schedule?create=1")}
                          onAiNotes={() => setAiNotesOpen(true)}
                          chatPartnerId={user?.id === lesson.tutor_id ? lesson.student_id : lesson.tutor_id}
                          onContentClick={() => setOpenLessonId(lesson.id)}
                          onSetRate={setRateOf(lesson)}
                          onSetPrice={setPriceOf(lesson)}
                          className={lessonSourceTint(lesson.source)}
                          canEditStatus={canEditStatus}
                          statusOptions={["pending","scheduled","completed","cancelled"] as LessonStatus[]}
                          onStatusChange={canEditStatus ? (s) => updateStatus(lesson.id, s) : undefined}
                          // Hub tutor's payout row is READ-ONLY intent (the write is a
                          // server-side no-op — the tap only faked success + reverted).
                          onPayChange={isManager || lesson.source === "independent"
                            ? (field, paid) => updatePayment(lesson.id, field === "student" ? "student_payment_status" : "tutor_payout_status", (paid ? "paid" : "unpaid") as PaymentStatus)
                            : undefined}
                          onWallet={() => setWalletPair({ tutor_id: lesson.tutor_id, student_id: lesson.student_id, tutor_name: tutorName, student_name: studentName })}
                        />
                      );
                    }

                    const canEditStatus = isManager || (isTutor && lesson.tutor_id === user?.id);

                    return (
                      <LessonCard
                        key={lesson.id}
                        lesson={{ ...lesson, currency: pairCurrency[`${lesson.tutor_id}:${lesson.student_id}`] }}
                        role={isManager ? "manager" : "tutor"}
                        studentHref={studentMaterialsPath(flags, lesson.student_id)}
                        studentName={studentName}
                        tutorName={tutorName}
                        showTutor={isManager}
                        showPayout={isManager || lesson.source === "hub"}
                        chatPartnerId={user?.id === lesson.tutor_id ? lesson.student_id : lesson.tutor_id}
                        onContentClick={() => setOpenLessonId(lesson.id)}
                        onSetRate={setRateOf(lesson)}
                        onSetPrice={setPriceOf(lesson)}
                        canEditStatus={canEditStatus}
                        statusOptions={(isManager ? ["pending","scheduled","completed","cancelled"] : ["scheduled","completed","cancelled"]) as LessonStatus[]}
                        onStatusChange={canEditStatus ? (s) => updateStatus(lesson.id, s) : undefined}
                        onPayChange={(isManager || lesson.source === "independent")
                          ? (field, paid) => updatePayment(lesson.id, field === "student" ? "student_payment_status" : "tutor_payout_status", (paid ? "paid" : "unpaid") as PaymentStatus)
                          : undefined /* Р4: hub — ні, незалежний на СВОЄМУ уроці — так */}
                      />
                    );
                  })
                )}
              </div>
              {/* Той самий жест, що в блоці оплат нижче: кнопка живе ПІД списком, і її
                  дотик видно тут же — список одразу довшає. Стоїть ПОЗА прокруткою
                  (`max-h-[60vh]`), інакше «Сховати» опинялось би в кінці 60vh гортання.
                  «Сховати» повертає згорнутий вигляд: ключ `dashboard.hide` був у трьох
                  словниках із самого початку, але не був підключений ніде. */}
              {(showAllUpcoming || upcomingAll.length > upcomingLessons.length) && (
                <button
                  className="mt-2.5 w-full rounded-[14px] py-2.5 text-[14px] font-medium transition-colors"
                  style={{ background: "var(--teal-l, #f0fdf9)", color: "var(--teal-text,#1a7a6c)", minHeight: 44 }}
                  onClick={() => setShowAllUpcoming((v) => !v)}
                >
                  {showAllUpcoming ? t("dashboard.hide") : `${t("dashboard.showAll", { count: upcomingAll.length })} ↓`}
                </button>
              )}
            </section>

            <section className="order-2 min-w-0">
              <p className="mb-3 text-[14px] font-bold uppercase tracking-[0.08em]" style={{ color: "var(--sub, var(--ds-sub))" }}>
                {t("dashboard.nextSteps")}
              </p>

              {isManager ? (
                <div className="space-y-2.5">
                  {smartTasks.length === 0 ? (
                    <div
                      className="rounded-[16px] bg-card px-5 py-5 text-center shadow-[0_1px_4px_rgba(0,0,0,0.05)]"
                    >
                      <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full" style={{ background: "rgba(43,191,170,0.12)" }}>
                        <TrendingUp className="h-4 w-4" style={{ color: "var(--teal)" }} />
                      </div>
                      <p className="text-[14px] font-semibold" style={{ color: "var(--ds-txt)" }}>{t("emptyState.allClear")}</p>
                      <p className="mt-1 text-[14px]" style={{ color: "var(--ds-sub)" }}>
                        {t("dashboardPageExtra.allClearDesc")}
                      </p>
                    </div>
                  ) : (
                    smartTasks.filter((tk) => tk.key !== managerFocus?.key || claimsCount > 0).map(renderSmartTaskCard)
                  )}
                  <TelegramLinkCard />
                </div>
              ) : (
                <div className="space-y-2.5">
                  {isStudent && (
                    <>
                      {studentTutorCount > 0 ? (
                        <Link to="/schedule" className="block group">
                          <div className="ds-pop-in flex items-center gap-3 overflow-hidden rounded-[18px] bg-card py-3.5 pl-4 pr-3.5 shadow-[0_1px_4px_rgba(0,0,0,0.06)] transition-all active:scale-[0.98] group-hover:shadow-[0_4px_16px_rgba(0,0,0,0.09)]" style={{ borderLeft: "3.5px solid #2BBFAA" }}>
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl" style={{ background: "rgba(43,191,170,0.12)" }}>
                              <CalendarDays className="h-4 w-4" style={{ color: "var(--teal)" }} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[14px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>{t("dashboardPageExtra.tutorAssignsLessons")}</p>
                              <p className="mt-0.5 text-[14px]" style={{ color: "var(--ds-sub)" }}>{t("studentPages.tutorScheduleHint")}</p>
                            </div>
                            <ChevronRight className="h-4 w-4 text-slate-300" />
                          </div>
                        </Link>
                      ) : (
                        <div className="ds-pop-in rounded-[18px] bg-card p-4 shadow-[0_1px_4px_rgba(0,0,0,0.06)]" style={{ borderLeft: "3.5px solid #3b82f6" }}>
                          <p className="text-[14px] font-semibold" style={{ color: "var(--ds-txt)" }}>{t("dashboardPageExtra.findTutor")}</p>
                          <p className="mt-0.5 text-[14px]" style={{ color: "var(--ds-sub)" }}>{t("studentPages.noTutorHint")}</p>
                          <div className="mt-3">
                            <FindTutorDialog trigger={
                              <Button size="sm" className="rounded-xl h-11" style={{ background: "var(--teal)", color: "var(--ds-txt,#0f0f1a)" }}>
                                {t("dashboardPageExtra.leaveRequest")}
                              </Button>
                            } />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {/* №1 (ідеї 01.09): розумні задачі репетитора — неоплачені уроки,
                      уроки без ціни/посилання, порожній розклад. Рахувались і
                      раніше, але рендерились лише менеджеру — головна персона
                      на другому тижні лишалась без жодної підказки «що далі». */}
                  {isTutor && !isManager && smartTasks.map(renderSmartTaskCard)}
                  {/* Tutors (independent + hub): dynamic onboarding bonus tasks (parity) */}
                  {(isIndependentTutor || isHubTutor) && !obProgress.loading && (
                    <>
                      {pendingBonusTasks.length === 0 ? (
                        smartTasks.length > 0 ? null : (
                        <div className="rounded-[16px] bg-card px-5 py-5 text-center shadow-[0_1px_4px_rgba(0,0,0,0.05)]">
                          <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-full" style={{ background: "rgba(43,191,170,0.12)" }}>
                            <TrendingUp className="h-4 w-4" style={{ color: "var(--teal)" }} />
                          </div>
                          <p className="text-[15px] font-semibold" style={{ color: "var(--ds-txt)" }}>{t("dashboardExtra.allSetTitle")}</p>
                          <p className="mt-1 text-[14px]" style={{ color: "var(--ds-sub)" }}>{t("dashboardExtra.allSetDesc")}</p>
                        </div>
                        )
                      ) : (
                        shownBonusTasks.map((task) => (
                          <div key={task.action} className="ds-pop-in flex items-center gap-0 overflow-hidden rounded-[16px] bg-card shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
                            style={{ borderLeft: "3.5px solid #2BBFAA" }}>
                            {task.action === "ai" ? (
                              <button type="button" onClick={() => setAiNotesOpen(true)} className="flex flex-1 items-center gap-3 py-3.5 pl-4 pr-2 group hover:bg-muted/50 transition-colors min-w-0 text-left">
                                <span className="text-xl flex-shrink-0">{task.emoji}</span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[15px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>{task.title}</p>
                                  <p className="mt-0.5 text-[14px] leading-snug" style={{ color: "var(--ds-sub)" }}>{task.desc}</p>
                                </div>
                                <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-300 group-hover:translate-x-0.5 transition-transform" />
                              </button>
                            ) : (
                            <Link to={task.to} className="flex flex-1 items-center gap-3 py-3.5 pl-4 pr-2 group hover:bg-muted/50 transition-colors min-w-0">
                              <span className="text-xl flex-shrink-0">{task.emoji}</span>
                              <div className="min-w-0 flex-1">
                                <p className="text-[15px] font-semibold leading-tight" style={{ color: "var(--ds-txt)" }}>{task.title}</p>
                                <p className="mt-0.5 text-[14px] leading-snug" style={{ color: "var(--ds-sub)" }}>{task.desc}</p>
                              </div>
                              <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-300 group-hover:translate-x-0.5 transition-transform" />
                            </Link>
                            )}
                            <button
                              onClick={() => skipTask(task.action)}
                              className="flex-shrink-0 px-3 py-3.5 text-muted-foreground/40 hover:text-muted-foreground transition-colors"
                              title={t("dashboardExtra.skipTask")}
                              aria-label={t("dashboardExtra.skipTask")}
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))
                      )}
                      {pendingBonusTasks.length > 0 && (
                        <Link to="/profile" className="flex items-center justify-center gap-1 mt-1 text-[14px] transition-colors hover:opacity-70"
                          style={{ color: "var(--sub,#62677E)" }}>
                          {t("dashboardExtra.connectInProfile")}
                        </Link>
                      )}
                    </>
                  )}
                  {/* 13.11: тут стояла вічна картка «Оновити доступні години» — справа, яку не можна
                      закрити, поруч із підказкою «Встанови доступні години». Години є в меню. */}
                  {!pendingBonusTasks.some((task) => task.action === "telegram") && (
                    <div className="mt-1">
                      <TelegramLinkCard />
                    </div>
                  )}

                </div>
              )}
            </section>
          </div>

          {/* Independent tutor: secondary stack */}
          {isIndependentTutor && (
            <>
              {/* Місячний підсумок — ціль тоста «Подивитись» (раніше якір не існував → клік нічого не робив) */}
              {/* 13.09, третя ітерація: картка сталої ширини по центру не збігалась
                  НІ З ЧИМ — вона стояла посеред жолоба між двома колонками.
                  Тепер це та сама сітка, що й «сьогодні / що зробити далі», і
                  картка лягає рівно в ліву колонку: один лівий край на всю
                  сторінку. На телефоні сітка одноколонкова, тож нічого не
                  змінюється. */}
              <div id="monthly-summary-anchor" className="grid gap-5 md:grid-cols-2 md:gap-6">
                <MonthlySummaryCard />
              </div>
              {/* Streak — after lessons+tasks on mobile, hidden on desktop (shows in right col) */}
              {SHOW_GAMIFICATION && streak && (
                <div className="lg:hidden">
                  <StreakCard streak={streak} />
                </div>
              )}
              {/* 13.11: другий банер тріалу внизу прибрано — той самий відлік уже стоїть
                  чипом у шапці; двічі на одному екрані — шум, а не нагадування. */}
            </>
          )}

          {/* Hub tutor: streak parity — the streak is computed for hub tutors too, so
              show the same momentum card the independent tutor gets (mobile). */}
          {SHOW_GAMIFICATION && isHubTutor && streak && (
            <div className="lg:hidden">
              <StreakCard streak={streak} />
            </div>
          )}

          {/* 13.09, рішення власниці: фраза дня — у САМОМУ низу і тихо.
              Була в рамці посеред екрана й читалась як ще одне поле для
              заповнення. Це не елемент керування, а підпис під днем: тонка
              риска, курсив, по центру — його помічають, коли дочитали. */}
          {SHOW_GAMIFICATION && phraseOfDay && (
            /* Фраза лишається в САМОМУ низу (так просила власниця), але на
               десктопі живе на осі лівої колонки — тієї самої, що картка
               місяця й список уроків. calc(50% - 12px) — це рівно ширина
               колонки при grid-cols-2 з gap-6. */
            <div className="pb-1 pt-3 text-center md:max-w-[calc(50%-12px)]">
              <div
                className="mx-auto mb-3.5 h-px w-20"
                style={{ background: "linear-gradient(90deg,transparent,var(--ds-border,#eceef3),transparent)" }}
              />
              <p
                className="mx-auto max-w-[460px] px-4 text-[15px] italic leading-relaxed"
                style={{ color: "var(--sub,#62677E)" }}
              >
                <span aria-hidden>✨</span> {phraseOfDay}
              </p>
            </div>
          )}
        </div>
      )}




      {/* ── FAB: expandable + with Урок / Учня / Оплату ──────────────────
          Managers run the HUB flows (all tutors+students), not the independent
          quick-dialogs — QuickLessonDialog/QuickAddStudentDialog query only the
          tutor's own source:'independent' rows, so for a manager they create a
          malformed record / show an empty list. Route managers to the canonical
          Schedule / People / Finances surfaces instead. */}
      {/* Hub tutor: ONE primary action — create a lesson via the canonical Schedule
          form (its student picker reads the hub students). The quick dialog's HUB
          variant reads the tutor's hub students and creates source='hub' lessons —
          same modern form as independents (add-student stays hidden: the manager
          owns hub students). PageFAB, not AddFab (single primary action). */}
      {/* Аудит 01.09: обидві кнопки стояли поза гейтом wsLoading, тож поки
          летіли налаштування, самостійний репетитор бачив ОДИНАРНУ хабову
          кнопку замість своїх трьох дій («Урок / Учня / Оплату»). */}
      {!wsLoading && isHubTutor && <PageFAB onClick={() => setQuickLessonOpen(true)} />}
      {!wsLoading && (isManager || isIndependentTutor) && (
        <AddFab
          onLesson={() => (setQuickLessonOpen(true))}
          onStudent={() => (isManager ? navigate("/people?add=student") : setAddStudentOpen(true))}
          onPayment={() => (isManager ? navigate("/finances?record=1") : openPaymentSheet())}
        />
      )}
      {walletPair && (
        <WalletDialog
          open={!!walletPair}
          onOpenChange={(o) => { if (!o) setWalletPair(null); }}
          tutorId={walletPair.tutor_id}
          studentId={walletPair.student_id}
          tutorName={walletPair.tutor_name}
          studentName={walletPair.student_name}
          canDelete={isManager}
        />
      )}
      <AiNotesDialog open={aiNotesOpen} onOpenChange={setAiNotesOpen} />
      <CloseDayDialog open={closeDayOpen} onOpenChange={setCloseDayOpen} rows={closeDayRows} onDone={() => loadData()} />
      {/* Важіль 1: аркуш «після уроку» з чергою — конспект і домашка першими,
          далі оплата, і сам перехід до наступного незакритого уроку. */}
      <AfterLessonSheet
        open={queueOpen}
        lessons={afterLessonQueue}
        studentNames={profiles}
        canMarkPaid={canSee("markStudentPayment", flags)}
        onClose={() => setQueueOpen(false)}
        onChanged={() => void loadData()}
      />
      <RecordPaymentSheet
        open={paymentSheetOpen}
        onOpenChange={setPaymentSheetOpen}
        pairs={paymentPairs}
        unpaidLessons={paymentUnpaid}
        onMarkLessonPaid={markPaymentLessonPaid}
        onWalletTopUp={() => loadData()}
      />
      <QuickAddStudentDialog
        open={addStudentOpen}
        onOpenChange={setAddStudentOpen}
        onCreated={() => { loadData(); obProgress.refetch(); }}
      />
      <LessonDetailsDialog
        lessonId={openLessonId}
        open={!!openLessonId}
        onOpenChange={(o) => { if (!o) setOpenLessonId(null); }}
        onUpdated={loadData}
      />
      <TutorRateDialog
        open={!!rateFor}
        tutorId={rateFor?.tutorId ?? null}
        presetSubject={rateFor?.subject ?? null}
        focusGroup={rateFor?.group}
        onOpenChange={(o) => { if (!o) setRateFor(null); }}
        onSaved={() => loadData()}
      />

      <DayClosedCelebration
        show={showDayClosed}
        lessonCount={dayClosedCount}
        onDone={() => setShowDayClosed(false)}
      />
    </>
  );
}
