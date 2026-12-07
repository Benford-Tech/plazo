import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { adminApi } from "@/lib/api";
import { dateTimeShort } from "@/lib/datetime";
import { describeError, fr } from "@/lib/fr";
import type {
  ContactMessageDetail,
  ContactMessageRow,
  ContactMessageStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const t = fr.platform.contactInbox;
const VIEWS = ["todo", "replied", "handled"] as const;
type View = (typeof VIEWS)[number];
const PARIS = "Europe/Paris";

const PILL: Record<ContactMessageStatus, string> = {
  new: "bg-[#FEF3C7] text-[#92400E]",
  replied: "bg-[#DCFCE7] text-[#166534]",
  handled: "bg-panel-2 text-muted-foreground",
};

function StatusPill({ status }: { status: ContactMessageStatus }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        PILL[status],
      )}
    >
      {t.status[status]}
    </span>
  );
}

function Row({
  row,
  active,
  onOpen,
}: {
  row: ContactMessageRow;
  active: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        data-testid={`contact-row-${row.id}`}
        onClick={onOpen}
        className={cn(
          "flex w-full flex-col gap-1 border-b border-panel-line px-3.5 py-3 text-left hover:bg-panel-2",
          active && "bg-[#F4FBE8]",
        )}
      >
        <span className="flex items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-sm",
              row.status === "new" && "font-semibold",
            )}
          >
            {row.name}
          </span>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {dateTimeShort(row.createdAt, PARIS)}
          </span>
        </span>
        <span className="line-clamp-2 text-[13px] text-muted-foreground">
          {row.preview}
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusPill status={row.status} />
          {row.reference && (
            <span className="font-mono text-[11px] text-muted-foreground">
              {row.reference}
            </span>
          )}
          {row.replies > 0 && (
            <span className="text-[11px] text-muted-foreground">
              {t.replies(row.replies)}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { startViewAs, user } = useAuth();
  const [text, setText] = useState("");
  const query = useQuery({
    queryKey: ["platform", "contact", id],
    queryFn: () => adminApi.getContactMessage(id),
  });
  useEffect(() => setText(""), [id]);

  const refresh = (data: ContactMessageDetail) => {
    queryClient.setQueryData(["platform", "contact", id], { data });
    void queryClient.invalidateQueries({
      queryKey: ["platform", "contact-list"],
    });
    void queryClient.invalidateQueries({
      queryKey: ["platform", "contact-count"],
    });
  };
  const reply = useMutation({
    mutationFn: () => adminApi.replyContactMessage(id, text),
    onSuccess: (r) => {
      refresh(r.data);
      setText("");
      toast.success(t.sent);
    },
    onError: (error) => toast.error(describeError(error, t.errors)),
  });
  const handle = useMutation({
    mutationFn: (handled: boolean) =>
      adminApi.setContactMessageHandled(id, handled),
    onSuccess: (r, handled) => {
      refresh(r.data);
      toast.success(handled ? t.handled : t.reopened);
    },
    onError: (error) => toast.error(describeError(error, t.errors)),
  });

  if (query.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!query.data)
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {describeError(query.error, t.errors)}
      </p>
    );
  const m = query.data.data;
  const trimmed = text.trim();

  return (
    <div className="flex flex-col gap-4" data-testid="contact-thread">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1.5 text-sm text-lime-deep md:hidden"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t.back}
      </button>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">{m.name}</h2>
          <p className="break-all text-sm text-muted-foreground">{m.email}</p>
        </div>
        <StatusPill status={m.status} />
        <button
          type="button"
          data-testid="contact-handle"
          disabled={handle.isPending}
          onClick={() => handle.mutate(m.status !== "handled")}
          className="rounded-full border border-border bg-card px-3 py-1 text-xs font-semibold hover:bg-accent disabled:opacity-60"
        >
          {m.status === "handled" ? t.unhandle : t.handle}
        </button>
      </div>
      {m.reference && (
        <div
          className="flex flex-wrap items-center gap-2 text-sm"
          data-testid="contact-booking"
        >
          <span className="text-muted-foreground">{t.reference} :</span>
          {m.booking ? (
            <>
              <span className="rounded-full bg-panel-2 px-2.5 py-0.5 font-mono text-xs">
                {t.booking(m.booking.reference, m.booking.parking)}
              </span>
              <button
                type="button"
                className="text-xs font-semibold text-lime-deep underline"
                onClick={async () => {
                  await startViewAs(m.booking!.operatorId);
                  navigate(
                    `/reservations?q=${encodeURIComponent(m.booking!.reference)}`,
                  );
                }}
              >
                {t.openBooking}
              </button>
            </>
          ) : (
            <span>
              <span className="font-mono">{m.reference}</span>{" "}
              <span className="text-muted-foreground">
                · {t.bookingUnknown}
              </span>
            </span>
          )}
        </div>
      )}
      <article className="rounded-[14px] border border-panel-line bg-white p-4">
        <p className="mb-2 font-mono text-[11px] text-muted-foreground">
          {dateTimeShort(m.createdAt, PARIS)}
        </p>
        <p className="whitespace-pre-wrap text-[15px]">{m.message}</p>
      </article>
      {m.replies.map((r) => (
        <article
          key={r.id}
          className="ml-6 rounded-[14px] border border-[#D9F99D] bg-[#F7FEE7] p-4"
          data-testid="contact-reply"
        >
          <p className="mb-2 text-[11px] font-semibold text-lime-deep">
            {t.repliedBy(r.sentByName, dateTimeShort(r.createdAt, PARIS))}
          </p>
          <p className="whitespace-pre-wrap text-[15px]">{r.body}</p>
        </article>
      ))}
      {m.canReply && m.from ? (
        <form
          className="flex flex-col gap-2 rounded-[14px] border border-panel-line bg-white p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed) reply.mutate();
          }}
        >
          <p className="text-xs text-muted-foreground">{t.from(m.from)}</p>
          <p className="break-all text-xs text-muted-foreground">
            {t.to(m.name, m.email)}
          </p>
          <textarea
            data-testid="contact-reply-text"
            value={text}
            maxLength={5000}
            rows={6}
            onChange={(e) => setText(e.target.value)}
            placeholder={t.placeholder}
            className="w-full rounded-lg border border-border bg-background p-2.5 text-[15px]"
          />
          <p className="text-xs text-muted-foreground">
            {t.signature(user?.firstName || user?.name || "")}
          </p>
          <div className="flex justify-end">
            <button
              type="submit"
              data-testid="contact-send"
              disabled={!trimmed || reply.isPending}
              className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              {reply.isPending ? t.sending : t.send}
            </button>
          </div>
        </form>
      ) : (
        <p className="rounded-[14px] border border-[#FDE68A] bg-[#FFFBEB] p-3 text-sm text-[#92400E]">
          {t.cannotReply}
        </p>
      )}
    </div>
  );
}

/**
 * Plateforme › Messages du site (07/12/2026, direction A): the messages of plazo.fr's contact form, a list on the left and
 * the thread on the right (the list, then the thread on a phone); the answer leaves from Plazo's address.
 */
export default function ContactMessagesPage() {
  const [params, setParams] = useSearchParams();
  const view = (VIEWS as readonly string[]).includes(params.get("vue") ?? "")
    ? (params.get("vue") as View)
    : "todo";
  const selected = params.get("message");
  const list = useQuery({
    queryKey: ["platform", "contact-list", view],
    queryFn: () => adminApi.getContactMessages(view),
    refetchInterval: 60_000,
  });
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  };
  const counts = list.data?.counts;
  const rows = list.data?.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="font-narrow text-2xl font-bold text-lime-deep">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {VIEWS.map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            data-testid={`contact-view-${v}`}
            onClick={() => set({ vue: v === "todo" ? null : v })}
            className={cn(
              "rounded-full border px-3 py-1 text-sm",
              view === v
                ? "border-primary bg-primary font-semibold text-primary-foreground"
                : "border-border bg-card",
            )}
          >
            {t.views[v]}
            {counts && ` · ${counts[v]}`}
          </button>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-[340px_minmax(0,1fr)]">
        <section
          className={cn(
            "overflow-hidden rounded-[14px] border border-panel-line bg-white",
            selected && "hidden md:block",
          )}
        >
          {list.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : rows.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t.empty[view]}</p>
          ) : (
            <ul>
              {rows.map((row) => (
                <Row
                  key={row.id}
                  row={row}
                  active={row.id === selected}
                  onOpen={() => set({ message: row.id })}
                />
              ))}
            </ul>
          )}
        </section>
        <section className={cn(!selected && "hidden md:block")}>
          {selected ? (
            <Thread id={selected} onBack={() => set({ message: null })} />
          ) : (
            <p className="rounded-[14px] border border-dashed border-panel-line p-6 text-center text-sm text-muted-foreground">
              {t.choose}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
