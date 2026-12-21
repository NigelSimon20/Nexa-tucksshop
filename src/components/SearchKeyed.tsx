"use client";

import { useSearchParams, type ReadonlyURLSearchParams } from "next/navigation";
import { Fragment, Suspense, type ReactNode } from "react";

/**
 * Renders a page from its query string (?r=pl, ?period=today), starting it fresh when the query changes,
 * so a sidebar link to the same page with a different query opens the right section.
 */
export function SearchKeyed({ children }: { children: (q: ReadonlyURLSearchParams) => ReactNode }) {
  return (
    <Suspense>
      <Inner>{children}</Inner>
    </Suspense>
  );
}

function Inner({ children }: { children: (q: ReadonlyURLSearchParams) => ReactNode }) {
  const q = useSearchParams();
  return <Fragment key={q.toString()}>{children(q)}</Fragment>;
}
