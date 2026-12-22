"use client";

import { Children, Fragment, cloneElement, isValidElement, useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentProps, type ReactElement, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "@/lib/format";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "link";
type Size = "sm" | "md" | "lg" | "xl";

export function Button({
  variant = "primary",
  size = "md",
  className,
  loading,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-brand-600 text-white shadow-sm hover:bg-brand-700",
        variant === "secondary" && "border border-line-strong bg-surface text-fg shadow-sm hover:bg-surface-2",
        variant === "ghost" && "text-fg hover:bg-surface-3",
        variant === "danger" && "bg-danger text-white hover:bg-danger-hover",
        variant === "link" && "px-0 text-link hover:underline",
        variant !== "link" && size === "sm" && "h-8 px-3 text-sm",
        variant !== "link" && size === "md" && "h-10 px-4 text-sm",
        variant !== "link" && size === "lg" && "h-12 px-5 text-base",
        variant !== "link" && size === "xl" && "h-14 px-6 text-lg",
        className,
      )}
    >
      {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : null}
      {children}
    </button>
  );
}

export function Card({ title, action, children, className, bodyClassName, id }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; id?: string }) {
  return (
    <section id={id} className={cn("scroll-mt-24 rounded-xl border border-line bg-surface shadow-sm", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {action}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

type Tone = "slate" | "green" | "red" | "amber" | "blue";
export function Badge({ tone = "slate", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "slate" && "bg-surface-3 text-fg-2",
        tone === "green" && "bg-emerald-50 text-emerald-700",
        tone === "red" && "bg-red-50 text-red-700",
        tone === "amber" && "bg-amber-50 text-amber-700",
        tone === "blue" && "bg-brand-50 text-link",
      )}
    >
      {children}
    </span>
  );
}

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return (
    <input
      {...rest}
      className={cn(
        "h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm text-fg placeholder:text-subtle focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/30",
        !/(^|\s)w-/.test(className ?? "") && "w-full",
        className,
      )}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={cn(
        "h-10 rounded-lg border border-line-strong bg-surface px-3 text-sm text-fg focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/30",
        !/(^|\s)w-/.test(className ?? "") && "w-full",
        className,
      )}
    >
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-sm font-medium text-fg-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-subtle">{hint}</span>}
    </label>
  );
}

export function Checkbox({ label, hint, checked, onChange }: { label: ReactNode; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-semibold text-fg">{label}</span>
        {hint && <span className="block text-muted">{hint}</span>}
      </span>
    </label>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  dismissable = true,
  ignoreClicksMs = 0,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean | "xl";
  /** false: no close button and no closing by tapping outside; Esc still closes (BUG-18). */
  dismissable?: boolean;
  /** Ignore taps for this long after opening, so a double tap that opened it can't also act in it (BUG-18). */
  ignoreClicksMs?: number;
}) {
  const openedAt = useRef(0);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  // Only when it opens: a re-render (e.g. a live refresh) must not restart the BUG-18 tap guard.
  useEffect(() => {
    if (!open) return;
    openedAt.current = performance.now();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!open) return null;
  const tooSoon = (e: React.SyntheticEvent) => {
    if (ignoreClicksMs && performance.now() - openedAt.current < ignoreClicksMs) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
      onMouseDown={(e) => dismissable && e.target === e.currentTarget && onClose()}
      onClickCapture={tooSoon}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn("max-h-[95vh] w-full overflow-y-auto rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl", wide === "xl" ? "sm:max-w-4xl" : wide ? "sm:max-w-2xl" : "sm:max-w-md")}
      >
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface px-5 py-4">
          <h2 className="text-base font-semibold text-fg">{title}</h2>
          {dismissable && (
            <button onClick={onClose} aria-label="Close" className="rounded p-1 text-subtle hover:bg-surface-3">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </header>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/**
 * Under 640 px a table turns into a stack of cards (globals.css .rtable): each cell shows its column name
 * from data-label, so nothing has to scroll sideways on a phone. Labels are added here from `head`, for rows
 * written as <tr> directly inside the table.
 */
export function Table({ head, children, align }: { head: ReactNode[]; children: ReactNode; align?: ("left" | "right")[] }) {
  const labels = head.map((h) => (typeof h === "string" ? h : ""));
  const label = (row: ReactNode): ReactNode => {
    if (!isValidElement(row)) return row;
    if (row.type === Fragment) {
      const p = row.props as { children?: ReactNode };
      return cloneElement(row, {}, Children.map(p.children, label));
    }
    if (row.type !== "tr") return row;
    let i = 0;
    const p = row.props as { children?: ReactNode };
    return cloneElement(
      row as ReactElement<{ children?: ReactNode }>,
      {},
      Children.map(p.children, (cell) => {
        if (!isValidElement(cell)) return cell;
        const cp = cell.props as { colSpan?: number };
        const l = labels[i] ?? "";
        i += cp.colSpan ?? 1;
        return l ? cloneElement(cell as ReactElement<Record<string, unknown>>, { "data-label": l }) : cell;
      }),
    );
  };
  return (
    <div className="-mx-4 px-4 sm:overflow-x-auto">
      <table className="rtable w-full text-sm sm:min-w-[540px]">
        <thead>
          <tr className="border-b border-line text-left text-xs font-medium uppercase tracking-wide text-subtle">
            {head.map((h, i) => (
              <th key={i} className={cn("px-3 py-2.5 font-medium", align?.[i] === "right" && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line text-fg">{Children.map(children, label)}</tbody>
      </table>
    </div>
  );
}

export const Td = ({ children, className, colSpan, ...rest }: { children?: ReactNode; className?: string; colSpan?: number; "data-label"?: string }) => (
  <td colSpan={colSpan} className={cn("px-3 py-2.5", className)} {...rest}>
    {children}
  </td>
);

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-fg">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-subtle">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, className }: { options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn("inline-flex flex-wrap gap-1 rounded-xl bg-surface-3 p-1", className)}>
      {options.map(([k, label]) => (
        <button
          key={k}
          role="tab"
          aria-selected={value === k}
          onClick={() => onChange(k)}
          className={cn("rounded-lg px-3 py-1.5 text-sm transition", value === k ? "bg-surface font-medium text-fg shadow-sm" : "text-muted hover:text-fg")}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function StatCard({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "green" | "red" | "amber" }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-subtle">{label}</div>
      <div
        className={cn(
          "mt-1 text-2xl font-bold tabular-nums",
          tone === "green" ? "text-emerald-700" : tone === "red" ? "text-red-600" : tone === "amber" ? "text-amber-600" : "text-fg",
        )}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-subtle">{sub}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="py-10 text-center">
      <p className="font-medium text-fg">{title}</p>
      {children && <div className="mt-1 text-sm text-subtle">{children}</div>}
    </div>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {error}
    </div>
  );
}

export function StockBadge({ stock, reorderAt }: { stock: number; reorderAt: number }) {
  if (stock <= 0) return <Badge tone="red">Out</Badge>;
  if (stock <= reorderAt) return <Badge tone="amber">Low</Badge>;
  return null;
}

/** Run an action (sync or async) and turn a thrown error into a message. Resolves true on success. */
export async function attempt(fn: () => unknown, setError: (e: string | null) => void): Promise<boolean> {
  try {
    setError(null);
    await fn();
    return true;
  } catch (e) {
    setError(e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * An error message that goes away as soon as what it was about changes (BUG-16). Pass the values
 * the message depends on (the form's fields, say) as `about`; when any of them changes, the message
 * is no longer shown.
 */
export function useErrorAbout(about: unknown): [string | null, (e: string | null) => void] {
  const key = JSON.stringify(about);
  const [e, setE] = useState<{ msg: string; key: string } | null>(null);
  return [e && e.key === key ? e.msg : null, (msg) => setE(msg ? { msg, key } : null)];
}
