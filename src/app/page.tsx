"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { FullScreenSpinner } from "@/components/Shell";
import { useStore } from "@/lib/data/store";

export default function Home() {
  const { ready, session, me } = useStore();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    if (!session) router.replace("/login");
    else if (session.kind === "platform") router.replace("/console");
    else router.replace(me?.role === "cashier" ? "/till" : "/dashboard");
  }, [ready, session, me, router]);
  return <FullScreenSpinner />;
}
