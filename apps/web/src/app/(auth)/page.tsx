import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/api/server";

import { SignInForm } from "@/components/auth/sign-in-form";
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";

// Reads the session cookie on every request, so the route can't be prerendered. Blocking here is
// intended: the visitor is redirected before any page is sent, with nothing to flash.
export const instant = false;

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function SignInPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Use your staff account to continue.</CardDescription>
        </CardHeader>
        <CardPanel>
          <SignInForm />
        </CardPanel>
      </Card>
    </main>
  );
}
