import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/api/server";

import { SignInForm } from "@/components/auth/sign-in-form";

// Reads the session cookie on every request, so the route can't be prerendered. Blocking here is
// intended: the visitor is redirected before any page is sent, with nothing to flash.
export const instant = false;

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function SignInPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-8">
        {/* The brand panel is hidden on small screens, so the mark moves here. */}
        <div className="flex items-center gap-2.5 lg:hidden">
          <div className="font-heading bg-muted inline-flex size-9 items-center justify-center rounded-lg font-semibold tracking-tight">
            LB
          </div>
          <span className="font-heading text-lg font-semibold tracking-tight">LofiBill</span>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Welcome back</h1>
          <p className="text-muted-foreground text-sm">
            Sign in with your staff account to continue.
          </p>
        </div>

        <SignInForm />
      </div>
    </main>
  );
}
