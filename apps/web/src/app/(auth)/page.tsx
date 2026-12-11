import type { Metadata } from "next";

import { RedirectIfSignedIn } from "@/components/auth/redirect-if-signed-in";
import { SignInForm } from "@/components/auth/sign-in-form";
import { Card, CardDescription, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Sign in",
};

export default function SignInPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Sign in</CardTitle>
          <CardDescription>Use your staff account to continue.</CardDescription>
        </CardHeader>
        <CardPanel>
          <RedirectIfSignedIn>
            <SignInForm />
          </RedirectIfSignedIn>
        </CardPanel>
      </Card>
    </main>
  );
}
