import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { toast } from "sonner";
import { adminApi } from "@/lib/api";
import { contractDateTime, savePdf } from "@/lib/contract";
import { agreementsFr as t, describeError } from "@/lib/fr";
import { PLAZO_PLANS } from "@/lib/pro-plans";
import type { AgreementKind, ProPlanId } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Plateforme › loueur › Contrat (17/11/2026, choice C): the operator's Plazo Pro plan (read by the terms of use) and where
 * its two contracts stand, with their PDF.
 */
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 1er janvier 2027 », as the contracts write it. */
function longDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d === 1 ? "1er" : d} ${MONTHS[m - 1]} ${y}`;
}

export function OperatorAgreementsCard({ operatorId }: { operatorId: string }) {
  const queryClient = useQueryClient();
  const key = ["platform", "agreements", operatorId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => adminApi.getOperatorAgreements(operatorId),
  });
  const plan = useMutation({
    mutationFn: (v: { plan: ProPlanId | null; yearly: boolean }) =>
      adminApi.setOperatorProPlan(operatorId, v.plan, v.yearly),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      toast.success(t.planSaved);
    },
    onError: (err: Error) => toast.error(describeError(err)),
  });
  const [startDraft, setStartDraft] = useState<string | null | undefined>(undefined);
  const start = useMutation({
    mutationFn: (startOn: string | null) => adminApi.setOperatorAgreementsStart(operatorId, startOn),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      setStartDraft(undefined);
      toast.success(t.startSaved(data.startOn ? longDay(data.startOn) : null));
    },
    onError: (err: Error) => toast.error(describeError(err, t.startErrors)),
  });
  const [remind, setRemind] = useState(true);
  const invite = useMutation({
    mutationFn: () => adminApi.inviteOperatorAgreements(operatorId, remind),
    onSuccess: (data) => {
      queryClient.setQueryData(key, data);
      toast.success(t.inviteSent(data.invite?.recipients ?? 1));
    },
    onError: (err: Error) => toast.error(describeError(err, t.inviteErrors)),
  });
  const files = useMutation({
    mutationFn: async (
      arg:
        | { preview: AgreementKind }
        | { id: string; kind: "signed" | "proof" },
    ) => {
      const { blob, filename } =
        "preview" in arg
          ? await adminApi.operatorAgreementPreview(operatorId, arg.preview)
          : await adminApi.operatorAgreementFile(operatorId, arg.id, arg.kind);
      savePdf(blob, filename ?? "contrat.pdf");
    },
    onError: (err: Error) => toast.error(describeError(err)),
  });

  const data = query.data;
  if (query.error)
    return <p className="text-destructive">{describeError(query.error)}</p>;
  if (!data) return null;
  const current = data.plan;
  const sent = data.invite?.sentAt ?? null;
  const savedStart = data.startOn ?? null;
  // undefined = untouched; "" = « Le … » chosen without a day yet; null = « À la signature ».
  const draft = startDraft === undefined ? savedStart : startDraft;
  const datedChoice = draft !== null;
  const startChanged = startDraft !== undefined && (startDraft || null) !== savedStart;

  return (
    <section
      className="flex flex-col gap-4 rounded-[14px] border border-border bg-card p-5"
      data-testid="operator-agreements"
    >
      <h2 className="text-lg font-semibold">{t.platformTitle}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          {t.planLabel}
          <select
            value={current?.id ?? ""}
            disabled={plan.isPending}
            onChange={(e) =>
              plan.mutate({
                plan: (e.target.value || null) as ProPlanId | null,
                yearly: current?.yearly ?? false,
              })
            }
            className="h-11 rounded-[10px] border border-border bg-background px-3 font-normal"
          >
            <option value="">{t.planNone}</option>
            {PLAZO_PLANS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.monthlyEuros} € HT / mois
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={current?.yearly ?? false}
            disabled={!current || plan.isPending}
            onChange={(e) =>
              current &&
              plan.mutate({ plan: current.id, yearly: e.target.checked })
            }
            className="h-5 w-5 accent-[#1E5E2E]"
          />
          {t.planYearly}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t.planNote}</p>
      <fieldset className="flex flex-col gap-2" data-testid="agreements-start">
        <legend className="mb-1 text-sm font-semibold">{t.startLabel}</legend>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="radio"
            name={`start-${operatorId}`}
            checked={!datedChoice}
            onChange={() => setStartDraft(null)}
            className="h-5 w-5 accent-[#1E5E2E]"
            data-testid="agreements-start-signature"
          />
          {t.startAtSignature}
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name={`start-${operatorId}`}
              checked={datedChoice}
              onChange={() => setStartDraft(savedStart ?? "")}
              className="h-5 w-5 accent-[#1E5E2E]"
              data-testid="agreements-start-dated"
            />
            {t.startOn}
          </label>
          <input
            type="date"
            min="2026-01-01"
            max="2030-12-31"
            value={draft ?? ""}
            onChange={(e) => setStartDraft(e.target.value)}
            aria-label={t.startLabel}
            className="h-11 rounded-[10px] border border-border bg-background px-3 text-sm"
            data-testid="agreements-start-day"
          />
          <button
            type="button"
            disabled={!startChanged || start.isPending || draft === ""}
            onClick={() => start.mutate(draft || null)}
            className="inline-flex min-h-11 items-center rounded-full bg-lime px-4 text-sm font-semibold text-lime-ink disabled:opacity-50"
            data-testid="agreements-start-save"
          >
            {t.startSave}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{t.startNote}</p>
      </fieldset>
      <ul className="flex flex-col divide-y divide-border border-t border-border">
        {data.agreements.map((a) => {
          const due = data.toSign.includes(a.kind);
          return (
            <li
              key={a.kind}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 font-semibold">
                {a.title}{" "}
                <span className="font-normal text-muted-foreground">
                  · {t.version(a.version)}
                </span>
              </span>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  a.signed
                    ? "bg-ok-soft text-ok-text"
                    : due
                      ? "bg-warn-soft text-warn-text"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {a.signed
                  ? t.signedLine(
                      contractDateTime(a.signed.signedAt).slice(0, 10),
                      a.signed.signerName,
                    )
                  : due
                    ? savedStart
                      ? `${t.notSigned} · ${t.startShort(longDay(savedStart))}`
                      : t.notSigned
                    : t.waitingListing}
              </span>
              {a.signed ? (
                <>
                  <button
                    type="button"
                    className="text-lime-deep underline"
                    onClick={() =>
                      files.mutate({ id: a.signed!.id, kind: "signed" })
                    }
                  >
                    {t.signedPdf}
                  </button>
                  <button
                    type="button"
                    className="text-lime-deep underline"
                    onClick={() =>
                      files.mutate({ id: a.signed!.id, kind: "proof" })
                    }
                  >
                    {t.proof}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="text-lime-deep underline"
                  onClick={() => files.mutate({ preview: a.kind })}
                >
                  {t.downloadPdf}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {data.toSign.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid="agreements-invite">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={invite.isPending}
              onClick={() => invite.mutate()}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-lime px-4 text-sm font-semibold text-lime-ink disabled:opacity-60"
              data-testid="agreements-invite-button"
            >
              <Mail className="h-4 w-4" aria-hidden />
              {invite.isPending ? t.inviting : sent ? t.inviteAgain : t.invite}
            </button>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={remind}
                onChange={(e) => setRemind(e.target.checked)}
                className="h-5 w-5 accent-[#1E5E2E]"
                data-testid="agreements-invite-remind"
              />
              {t.inviteRemind}
            </label>
          </div>
          {sent ? (
            <p className="text-xs text-muted-foreground" data-testid="agreements-invite-status">
              {t.inviteLine(contractDateTime(sent), data.invite?.recipients ?? 1)}
              {data.invite?.reminderAt
                ? ` · ${t.reminderPlanned(contractDateTime(data.invite.reminderAt).slice(0, 10))}`
                : data.invite?.remindedAt
                  ? ` · ${t.reminderSent(contractDateTime(data.invite.remindedAt))}`
                  : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
