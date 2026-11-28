import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FormSheet, SheetButton } from "@/components/form/FormSheet";
import { FieldLabel, FIELD_CLASS } from "@/components/form/canon";
import { currencySymbol, PAYOUT_CURRENCY } from "@/lib/currency";
import { type FxTable, type HubFxPayload, utcDay } from "@/lib/fx";

/**
 * Курс валюти для школи (28.11, рішення власниці «А»): офіційний курс НБУ береться сам;
 * менеджер може поставити свій. Свій курс діє з сьогодні — оплати, позначені раніше,
 * лишаються за курсом, що був тоді (минулі місяці не «пливуть»).
 */
export function FxRateSheet({
  open, onOpenChange, currency, fx, onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  currency: string;
  fx: FxTable | null;
  onSaved: (payload: HubFxPayload) => void;
}) {
  const { t, i18n } = useTranslation();
  const today = utcDay(new Date())!;
  const ownNow = fx && fx.isOwnAt(currency, today) ? fx.rateAt(currency, today) : null;
  const nbu = fx?.nbuAt(currency, today) ?? null;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setValue(ownNow !== null ? String(ownNow).replace(".", ",") : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currency]);

  const cur = currencySymbol(currency);
  const school = currencySymbol(PAYOUT_CURRENCY);
  const fmt = (v: number) => `${v.toLocaleString(i18n.language === "en" ? "en-US" : "uk-UA", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ${school}`;
  const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
  const valid = Number.isFinite(parsed) && parsed > 0 && parsed < 100000;

  const save = async (rate: number | null) => {
    if (rate !== null && !valid) { toast.error(t("finances.fxInvalid")); return; }
    setBusy(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase.rpc as any)("set_my_hub_fx_rate", { _currency: currency, _rate: rate });
      if (error || !data) { toast.error(t("finances.fxSaveFailed")); return; }
      toast.success(rate === null ? t("finances.fxBackToNbuDone") : t("finances.fxSaved"));
      onSaved(data as HubFxPayload);
      onOpenChange(false);
    } catch {
      toast.error(t("finances.fxSaveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      locked={busy}
      testId="fx-rate-sheet"
      title={t("finances.fxSheetTitle", { cur })}
      footer={
        <>
          {ownNow !== null && (
            <SheetButton kind="secondary" busy={busy} disabled={busy} onClick={() => void save(null)} data-testid="fx-back-to-nbu">
              {t("finances.fxSheetBackToNbu")}
            </SheetButton>
          )}
          <SheetButton busy={busy} disabled={busy || !valid} onClick={() => void save(parsed)} data-testid="fx-save">
            {t("finances.fxSheetSave")}
          </SheetButton>
        </>
      }
    >
      <p className="text-[15px] text-foreground" data-testid="fx-sheet-nbu">
        {nbu ? t("finances.fxSheetNbu", { cur, rate: fmt(nbu.rate) }) : t("finances.fxSheetNbuNone")}
      </p>
      <div className="mt-4">
        <FieldLabel htmlFor="fx-own-rate">{t("finances.fxSheetOwnLabel", { cur, school })}</FieldLabel>
        <input
          id="fx-own-rate"
          className={FIELD_CLASS}
          inputMode="decimal"
          autoComplete="off"
          placeholder={nbu ? String(nbu.rate).replace(".", ",") : "49,50"}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <p className="mt-3 text-[14px] text-muted-foreground">{t("finances.fxSheetHint")}</p>
    </FormSheet>
  );
}
