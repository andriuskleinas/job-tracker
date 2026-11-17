import { Fragment, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Blend,
  Building2,
  Check,
  ChevronDown,
  Clock,
  Clock3,
  EllipsisVertical,
  Globe,
  ListChecks,
  Star,
  MessageSquareX,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  ACTIVE_STATUSES,
  CLOSED_STATUSES,
  STATUSES,
  statusColor,
  statusFill,
  statusLabel,
  type Status,
} from "@/lib/status";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { CompanyLogo } from "@/components/CompanyLogo";
import { flagForCountry, jobTypeMeta, type JobType } from "@/lib/job-location";
import { formatSalary, type SalaryPeriod } from "@/lib/job-ad";
import { formatOffset, offsetBetween, zoneForApplication } from "@/lib/time-zone";
import { useUserZone } from "@/hooks/use-user-zone";
import { daysAgo, relativeDay, relativeDue } from "@/lib/relative-time";
import { hasRejectionReason, rejectionFromRow, rejectionTagLabel } from "@/lib/rejection";

export type LinkedTask = {
  id: string;
  due_date: string | null;
  done: boolean;
  priority: boolean;
  created_at?: string;
  updated_at?: string;
};

export type ApplicationCardData = {
  id: string;
  company: string;
  position: string;
  status: Status;
  priority: boolean;
  application_date: string;
  notes: string | null;
  website: string | null;
  job_type: string | null;
  country: string | null;
  city: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
  time_zone: string | null;
  rejection_reason_tags?: string[] | null;
  rejection_note?: string | null;
  /** Bumped by a trigger on every edit — notes, status, star, any field. */
  updated_at?: string;
  task_applications?: { created_at?: string; task: LinkedTask | null }[];
};

/**
 * The last calendar day anything happened on an application: it was sent, it
 * was edited (a note, a status change, a star), or a task on it was added,
 * changed or ticked off. Timestamps are cut to their date so they compare
 * with the plain `YYYY-MM-DD` application date.
 */
function lastActivityDate(app: ApplicationCardData): string {
  const dates = [app.application_date, app.updated_at];
  for (const link of app.task_applications ?? []) {
    dates.push(link.created_at, link.task?.created_at, link.task?.updated_at);
  }
  return dates
    .filter((d): d is string => !!d)
    .map((d) => d.slice(0, 10))
    .reduce((latest, d) => (d > latest ? d : latest));
}

/** Everything the card derives from the raw row, computed once per render. */
function deriveMeta(app: ApplicationCardData) {
  const openTasks = (app.task_applications ?? [])
    .map((t) => t.task)
    .filter((t): t is LinkedTask => !!t && !t.done);
  const nextDue =
    openTasks
      .map((t) => t.due_date)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null;

  return {
    openCount: openTasks.length,
    nextDue,
    hasPriority: openTasks.some((t) => t.priority),
    overdue: nextDue ? daysAgo(nextDue) > 0 : false,
    isClosed: CLOSED_STATUSES.includes(app.status),
    // The classic silently-dying application: still live, nothing owed on it,
    // and no movement in a month. "Movement" is any activity on the card, not
    // the send date — an interview loop a month after applying, kept up with
    // notes and tasks, is the opposite of stalled.
    stalled:
      ACTIVE_STATUSES.includes(app.status) &&
      openTasks.length === 0 &&
      daysAgo(lastActivityDate(app)) >= 30,
    hasNotes: !!app.notes?.trim(),
  };
}

const JOB_TYPE_ICON: Record<JobType, typeof Globe> = {
  remote: Globe,
  hybrid: Blend,
  onsite: Building2,
};

/*
 * Job type is metadata, not status, so it spends no hue.
 *
 * These three chips used to be sky / violet / stone straight from the Tailwind
 * palette — the only colours in the app outside the token system, so a
 * "Remote" chip read as a status badge on a card that carries a real one two
 * inches to the right, and stone is a warm neutral in a palette whose rule is
 * that neutrals are chroma 0 and never drift warm or blue.
 *
 * What separates this chip from the location pill beside it is now weight
 * rather than colour: bordered with foreground text here, flat muted fill
 * there. The icon — globe, blend, building — already tells the three types
 * apart without help.
 */
const JOB_TYPE_CHIP = "border bg-background font-medium text-foreground";

/**
 * A starred application, picked out from across the page: a gold rule on the
 * top edge, a gold border, and a warm wash fading from the corner the star's
 * row starts in. Gold because the star itself is gold — the card wears the
 * colour of the control that set it. The wash fades out before the chips, so
 * every label on the card keeps its usual contrast.
 */
const PRIORITY_CARD =
  "border-[var(--status-interviewing)] bg-[linear-gradient(135deg,var(--status-interviewing-soft),transparent_70%)] shadow-[inset_0_3px_0_var(--status-interviewing)]";

/**
 * The facts line: where the role is, how it's worked, what it pays, and how
 * far its clock sits from the user's — one quiet line of text, not a stack of
 * chips. A row of bordered pills read as a second set of status badges and
 * cost each card two extra rows; plain text with dot separators says the
 * same thing at a glance and leaves the eye free for the title and status.
 * Salary is the one figure people stop to compare, so it alone carries the
 * foreground weight.
 *
 * `compact` is the board's dialect of the place: the flag already says the
 * country, so only the city is spelled out — falling back to the country
 * name when there is no city, so the place never renders as a bare flag.
 */
function FactsLine({ app, compact = false }: { app: ApplicationCardData; compact?: boolean }) {
  const userZone = useUserZone();
  const meta = jobTypeMeta(app.job_type);
  const city = app.city?.trim();
  const country = app.country?.trim();
  const place = compact ? city || country : [city, country].filter(Boolean).join(", ");
  const salary = formatSalary({
    salary_min: app.salary_min,
    salary_max: app.salary_max,
    salary_currency: app.salary_currency,
    salary_period: app.salary_period as SalaryPeriod | null,
  });

  // How far this role sits from the user's own clock. Computed per render
  // rather than stored: offsets move with DST, and in the weeks when the US
  // and EU disagree about it a saved number is wrong for everyone.
  const zone = zoneForApplication(app);
  const offset = zone && userZone ? offsetBetween(zone, userZone) : null;
  const apart = offset !== null && offset !== 0 ? formatOffset(offset) : null;

  const Icon = meta ? JOB_TYPE_ICON[app.job_type as JobType] : null;
  const flag = flagForCountry(country);

  const facts = [
    place && (
      <span key="place" className="inline-flex min-w-0 items-center gap-1">
        {flag ? <span aria-hidden>{flag}</span> : null}
        <span className="truncate">{place}</span>
      </span>
    ),
    meta && Icon && (
      <span key="type" className="inline-flex items-center gap-1">
        <Icon className="h-3.5 w-3.5" /> {meta.short}
      </span>
    ),
    salary && (
      <span key="salary" className="font-medium text-foreground">
        {salary}
      </span>
    ),
    apart && (
      <span
        key="apart"
        className="inline-flex items-center gap-1"
        title={`${zone} — ${apart} from your ${userZone}`}
      >
        <Clock3 className="h-3.5 w-3.5" /> {apart}
      </span>
    ),
  ].filter(Boolean);

  if (facts.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      {facts.map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <span aria-hidden className="text-muted-foreground/40">
              ·
            </span>
          )}
          {fact}
        </Fragment>
      ))}
    </div>
  );
}

function TaskChip({
  openCount,
  nextDue,
  overdue,
  hasPriority,
}: {
  openCount: number;
  nextDue: string | null;
  overdue: boolean;
  hasPriority: boolean;
}) {
  if (openCount === 0) return null;
  const noun = `${openCount} task${openCount === 1 ? "" : "s"}`;
  const label = nextDue ? `${noun} · ${relativeDue(nextDue)}` : noun;
  const tone = overdue
    ? "bg-[var(--status-rejected-soft)] text-[var(--status-rejected-text)]"
    : nextDue
      ? "bg-[var(--status-interviewing-soft)] text-[var(--status-interviewing-text)]"
      : "bg-muted text-muted-foreground";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${tone}`}>
      {hasPriority ? (
        <Star
          className="h-3.5 w-3.5 fill-[var(--status-interviewing-text)] text-[var(--status-interviewing-text)]"
          aria-label="Has a high-priority task"
        />
      ) : (
        <ListChecks className="h-3.5 w-3.5" />
      )}{" "}
      {label}
    </span>
  );
}

/**
 * Stalled is an observation about silence, not a status, so it holds no status
 * hue.
 *
 * It used to wear `--status-interviewing` — gold, the token whose documented
 * meaning is "live and moving". Stalled means the exact opposite: active, and
 * nothing has happened in thirty days. On a card whose badge already reads
 * `Interviewing` in that same gold, the two sat inches apart saying opposite
 * things in one colour, against the rule that a shared hue is a shared
 * meaning.
 *
 * The dashed edge is doing the work colour was: it reads as dormancy — an
 * outline round nothing — which is the state it is reporting.
 */
function StalledPill() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-xs text-muted-foreground">
      <TriangleAlert className="h-3.5 w-3.5" /> Stalled
    </span>
  );
}

/**
 * Why it was rejected, on the archive card — labelled, so it reads as the
 * answer to a question rather than as two more metadata chips. Tags share the
 * badge's red tint because they are the explanation of that badge; the note
 * is clamped to two lines and the detail page has the rest.
 *
 * With no reason yet it becomes a visible "Add rejection reason" button
 * instead of nothing, so the gap is noticed and fixable from the list.
 */
function RejectionRow({ app, onEdit }: { app: ApplicationCardData; onEdit?: () => void }) {
  if (app.status !== "rejected") return null;
  const reason = rejectionFromRow(app);
  const has = hasRejectionReason(reason);
  if (!has && !onEdit) return null;

  // Inside a Link and (on the board) a draggable card: claim neither.
  const editProps = {
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onClick: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onEdit?.();
    },
  };

  if (!has) {
    return (
      <button
        type="button"
        {...editProps}
        className="inline-flex w-fit items-center gap-1.5 rounded-full border border-dashed border-foreground/30 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-foreground/60 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <Plus className="h-3.5 w-3.5" /> Add rejection reason
      </button>
    );
  }

  const note = reason.note.trim();
  return (
    <div
      className="flex flex-col gap-1.5 rounded-lg bg-[var(--status-rejected-soft)]/40 px-3 py-2"
      aria-label="Rejection reason"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--status-rejected-text)]">
          <MessageSquareX className="h-3.5 w-3.5" /> Why it was rejected
        </span>
        {onEdit && (
          <button
            type="button"
            {...editProps}
            aria-label={`Edit rejection reason for ${app.position} at ${app.company}`}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <Pencil className="h-3 w-3" /> Edit
          </button>
        )}
      </div>
      {reason.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {reason.tags.map((t) => (
            <span
              key={t}
              className="inline-flex items-center rounded-full bg-[var(--status-rejected-soft)] px-2 py-0.5 text-xs font-medium text-[var(--status-rejected-text)]"
            >
              {rejectionTagLabel(t)}
            </span>
          ))}
        </div>
      )}
      {note && <p className="line-clamp-2 text-sm text-foreground/80">“{note}”</p>}
    </div>
  );
}

/**
 * The status badge, and — when the page can move the application — the menu
 * that changes it. Updating a status is the most common edit there is, so it
 * happens where the status is shown, not two clicks away on the detail page.
 */
function StatusMenu({
  app,
  onMoveTo,
}: {
  app: ApplicationCardData;
  onMoveTo?: (status: Status) => void;
}) {
  const label = statusLabel(app.status);
  const badgeClass = `${statusColor[app.status]} gap-1`;
  if (!onMoveTo) {
    return (
      <Badge className={badgeClass} variant="outline">
        {label}
      </Badge>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          // Inside a Link (and on the board, a draggable card): claim neither.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          aria-label={`Status: ${label}. Change status of ${app.position} at ${app.company}`}
          className="group/status shrink-0 rounded-md focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Badge className={badgeClass} variant="outline">
            {label}
            <ChevronDown className="h-3 w-3 opacity-50 transition-opacity group-hover/status:opacity-100" />
          </Badge>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Move to
        </DropdownMenuLabel>
        {STATUSES.map((s) => (
          <DropdownMenuItem
            key={s}
            disabled={s === app.status}
            onSelect={() => onMoveTo(s)}
            className="gap-2.5"
          >
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: statusFill[s] }}
            />
            {statusLabel(s)}
            {s === app.status && <Check className="ml-auto h-3.5 w-3.5" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How long ago it was sent (or saved), with the exact date on hover. */
function AppliedWhen({ app }: { app: ApplicationCardData }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      // The tooltip date renders in the viewer's locale, so the server (its
      // own locale) and client can format the same day differently. That's
      // cosmetic and unavoidable, so tell React not to flag the mismatch.
      suppressHydrationWarning
      title={`${app.status === "wishlist" ? "Saved" : "Applied"} ${new Date(
        app.application_date,
      ).toLocaleDateString()}`}
    >
      <Clock className="h-3.5 w-3.5" /> {relativeDay(app.application_date)}
    </span>
  );
}

/** What is owed on it: a task chip, or the stalled warning when nothing is. */
function Owed({ meta }: { meta: ReturnType<typeof deriveMeta> }) {
  return meta.stalled ? (
    <StalledPill />
  ) : (
    <TaskChip
      openCount={meta.openCount}
      nextDue={meta.nextDue}
      overdue={meta.overdue}
      hasPriority={meta.hasPriority}
    />
  );
}

function NotesMark() {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex shrink-0" aria-label="Has notes">
            <StickyNote className="h-3.5 w-3.5 text-muted-foreground" />
          </span>
        </TooltipTrigger>
        <TooltipContent>Has notes</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * Priority star for the opportunity itself — pins a dream-role application to
 * the top of the board. Lives inside the card's Link, so the click is stopped
 * from navigating. Outline when normal, filled gold when high, reusing the
 * same star + token as the task-level flag so priority reads the same way
 * everywhere. Gold is the right hue for it twice over: it is the palette's
 * "this is live" colour, and a gold star is already what a starred thing
 * looks like.
 */
function AppStar({
  app,
  onToggle,
}: {
  app: ApplicationCardData;
  onToggle: (priority: boolean) => void;
}) {
  return (
    <button
      type="button"
      // The board makes the whole card draggable, so a press that lands on the
      // star must not also be the start of a drag.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle(!app.priority);
      }}
      aria-pressed={app.priority}
      aria-label={
        app.priority
          ? `Remove priority from ${app.position} at ${app.company}`
          : `Mark ${app.position} at ${app.company} high priority`
      }
      className={`shrink-0 rounded-md p-1 transition-colors ${
        app.priority
          ? "text-[var(--status-interviewing-text)]"
          : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <Star className={`h-4 w-4 ${app.priority ? "fill-current" : ""}`} />
    </button>
  );
}

/**
 * The board's keyboard and screen-reader path to the thing the board is for,
 * plus the one destructive action no card view had at all until now: delete.
 *
 * Dragging is the fast way to move a card and the only way a pointer offers,
 * which makes it useless to anyone not using one. The "Move to" section is
 * that same action spelled out: one tab stop per card, no gesture. It is not
 * a fallback bolted on for compliance — for a long column it is quicker than
 * dragging a card three screens sideways, and it is the only route that names
 * the destination out loud before you commit to it. Board-only, since it
 * exists to substitute for a drag that only the board offers.
 *
 * The icon is a kebab, not an arrow — the whole card is already the link to
 * the detail page, so a mark that reads as "go to" would duplicate that and
 * mislead about what this one actually does, which is open a menu in place.
 *
 * Delete asks first. A dropdown item is a fast, low-friction target — exactly
 * wrong for a click that cannot be undone — so it only opens a confirmation
 * rather than deleting directly; the alert dialog lives outside the dropdown
 * so it survives the dropdown closing under it.
 */
function CardMenu({
  app,
  onMoveTo,
  onDelete,
}: {
  app: ApplicationCardData;
  /** Board only: change this application's status without opening it. */
  onMoveTo?: (status: Status) => void;
  onDelete: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            // Inside a draggable card and inside a Link: neither may claim this
            // press.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            aria-label={`More actions for ${app.position} at ${app.company}`}
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <EllipsisVertical className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {onMoveTo && (
            <>
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {STATUSES.filter((s) => s !== app.status).map((s) => (
                <DropdownMenuItem key={s} onSelect={() => onMoveTo(s)}>
                  {statusLabel(s)}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            onSelect={() => setConfirmOpen(true)}
            className="text-destructive focus:bg-destructive/10 focus:text-destructive"
          >
            <Trash2 className="h-4 w-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this application?</AlertDialogTitle>
            <AlertDialogDescription>
              {app.position} at {app.company} — this will also delete all associated tasks. This
              action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ApplicationCard({
  app,
  variant,
  onTogglePriority,
  onMoveTo,
  onDelete,
  onEditRejection,
}: {
  app: ApplicationCardData;
  variant: "list" | "grid" | "board";
  onTogglePriority: (priority: boolean) => void;
  /** Change this application's status without opening it. */
  onMoveTo?: (status: Status) => void;
  onDelete: () => void;
  /** Opens the rejection-reason prompt; rejected cards show an add/edit control when given. */
  onEditRejection?: () => void;
}) {
  const meta = deriveMeta(app);
  const dimTitle = meta.isClosed ? "text-muted-foreground" : "";
  const cardTone = `transition-colors hover:border-foreground/20 hover:bg-accent/40 ${
    meta.isClosed ? "bg-muted/30" : ""
  } ${app.priority ? PRIORITY_CARD : ""}`;

  if (variant === "board") {
    // How much this application is worth showing on the board: the star
    // (priority is a list/grid control — the column position already carries
    // it) and the status badge (the column heading already says it) are both
    // dropped, and what is left of the meta row is only whether a task is
    // owed. Everything else on the full card — applied-when, notes, job
    // type — is one tap away on the detail page, which is the point: a board
    // card is a label for a drag, not a summary of the row.
    const hasTaskStatus = meta.stalled || meta.openCount > 0;
    return (
      <Link to="/applications/$id" params={{ id: app.id }} className="block">
        <Card className={`gap-2 p-3 ${cardTone}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <CompanyLogo company={app.company} website={app.website} dim={meta.isClosed} />
              <div className="min-w-0">
                {/* Board keeps the role name in full rather than truncating
                    it — a narrow column is exactly where a one-line ellipsis
                    hides the one fact the card exists to show. */}
                <p className={`font-medium leading-snug ${dimTitle}`}>{app.position}</p>
                <p className="truncate text-sm text-muted-foreground">{app.company}</p>
              </div>
            </div>
            <CardMenu app={app} onMoveTo={onMoveTo} onDelete={onDelete} />
          </div>
          <FactsLine app={app} compact />
          {hasTaskStatus && (
            <div className="flex flex-wrap items-center gap-2">
              <Owed meta={meta} />
            </div>
          )}
        </Card>
      </Link>
    );
  }

  if (variant === "grid") {
    // The title owns the top of the card. Status used to share its row with
    // the star and the menu, which left a role name like "Head of Consumer
    // Marketing" six characters before its ellipsis; it now sits in the
    // footer, where it is also the control that changes it.
    return (
      <Link to="/applications/$id" params={{ id: app.id }} className="block h-full">
        <Card className={`flex h-full flex-col gap-3 p-4 ${cardTone}`}>
          <div className="flex items-start gap-3">
            <CompanyLogo company={app.company} website={app.website} dim={meta.isClosed} />
            <div className="min-w-0 flex-1">
              <p
                className={`line-clamp-2 font-medium leading-snug ${dimTitle}`}
                title={app.position}
              >
                {app.position}
              </p>
              <p className="truncate text-sm text-muted-foreground">{app.company}</p>
            </div>
            <div className="-mr-1.5 -mt-1 flex shrink-0 items-center">
              <AppStar app={app} onToggle={onTogglePriority} />
              <CardMenu app={app} onDelete={onDelete} />
            </div>
          </div>
          <FactsLine app={app} />
          <RejectionRow app={app} onEdit={onEditRejection} />
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
            <StatusMenu app={app} onMoveTo={onMoveTo} />
            <AppliedWhen app={app} />
            <Owed meta={meta} />
            {meta.hasNotes && (
              <span className="ml-auto">
                <NotesMark />
              </span>
            )}
          </div>
        </Card>
      </Link>
    );
  }

  // List: one scannable row on a wide screen — who, where and what it pays,
  // then where it stands — so a column of them reads like a table without
  // being one. On a phone the facts and the status drop under the title,
  // leaving the row's full width to the role name.
  return (
    <Link to="/applications/$id" params={{ id: app.id }} className="block">
      <Card className={`px-4 py-3 ${cardTone}`}>
        <div className="flex items-start gap-3 md:items-center">
          <CompanyLogo company={app.company} website={app.website} dim={meta.isClosed} />
          <div className="min-w-0 flex-1 md:flex md:items-center md:gap-6">
            <div className="min-w-0 md:w-[42%] md:shrink-0">
              <p className={`truncate font-medium ${dimTitle}`} title={app.position}>
                {app.position}
              </p>
              <p className="truncate text-sm text-muted-foreground">{app.company}</p>
            </div>
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2 md:mt-0 md:flex-1">
              <FactsLine app={app} />
              <Owed meta={meta} />
              {meta.hasNotes && <NotesMark />}
            </div>
            <div className="mt-2.5 flex items-center gap-2 md:hidden">
              <StatusMenu app={app} onMoveTo={onMoveTo} />
              <AppliedWhen app={app} />
            </div>
          </div>
          {/* Fixed width from md up, so the title and facts columns line up
              down the list whatever each row's status happens to be. */}
          <div className="flex shrink-0 items-center justify-end gap-2 md:w-[14.5rem]">
            <span className="hidden lg:inline-flex">
              <AppliedWhen app={app} />
            </span>
            <span className="hidden md:inline-flex">
              <StatusMenu app={app} onMoveTo={onMoveTo} />
            </span>
            <div className="-mr-1.5 -mt-1 flex items-center md:mt-0">
              <AppStar app={app} onToggle={onTogglePriority} />
              <CardMenu app={app} onDelete={onDelete} />
            </div>
          </div>
        </div>
        {app.status === "rejected" &&
          (onEditRejection || hasRejectionReason(rejectionFromRow(app))) && (
            <div className="mt-3">
              <RejectionRow app={app} onEdit={onEditRejection} />
            </div>
          )}
      </Card>
    </Link>
  );
}
