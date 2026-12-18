import Link from "next/link";

/** Shown (with HTTP 403) when the user's role may not open the page they asked for. */
export default function NotAllowedPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <h1 className="text-2xl font-bold text-navy-900">Not allowed</h1>
      <p className="mt-2 max-w-sm text-slate-600">Your role in this shop does not include this page. Ask the shop owner if you need it.</p>
      <Link href="/" className="mt-6 rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white">
        Back to my pages
      </Link>
    </div>
  );
}
