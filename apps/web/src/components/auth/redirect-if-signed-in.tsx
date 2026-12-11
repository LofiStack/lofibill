"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";

import { useMe } from "@/hooks/use-auth";

/** Sends an already signed-in visitor on to the dashboard. The children render meanwhile. */
export function RedirectIfSignedIn({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: user } = useMe();

  useEffect(() => {
    if (user) router.replace("/dashboard");
  }, [user, router]);

  return children;
}
