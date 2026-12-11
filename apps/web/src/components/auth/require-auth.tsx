"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";

import { useMe } from "@/hooks/use-auth";
import { isApiError } from "@/lib/api";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/** Renders its children only for a signed-in user; otherwise sends the visitor to sign-in. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: user, error, refetch, isFetching } = useMe();
  const signedOut = isApiError(error) && error.status === 401;

  useEffect(() => {
    if (signedOut) router.replace("/");
  }, [signedOut, router]);

  if (user) return children;

  if (error && !signedOut) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
        <p className="text-muted-foreground text-sm">Couldn't reach the server.</p>
        <Button loading={isFetching} onClick={() => refetch()} variant="outline">
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center">
      <Spinner className="size-5" />
    </div>
  );
}
