"use client";

import { useSignOut } from "@/hooks/use-auth";

import { Button } from "@/components/ui/button";

export function SignOutButton() {
  const signOut = useSignOut();

  return (
    <Button loading={signOut.isPending} onClick={() => signOut.mutate()} variant="outline">
      Sign out
    </Button>
  );
}
