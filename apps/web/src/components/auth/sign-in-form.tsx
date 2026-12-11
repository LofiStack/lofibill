"use client";

import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { signInSchema } from "@lofibill/contract/staff";

import { useSignIn } from "@/hooks/use-auth";
import { isApiError } from "@/lib/api";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";

function signInErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 401) return "Incorrect email or password.";
    if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
  }
  return "Something went wrong. Try again.";
}

export function SignInForm() {
  const signIn = useSignIn();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  return (
    <Form
      className="flex w-full flex-col gap-4"
      errors={fieldErrors}
      onFormSubmit={(values) => {
        setFieldErrors({});
        const parsed = signInSchema.safeParse(values);
        if (!parsed.success) {
          setFieldErrors(z.flattenError(parsed.error).fieldErrors);
          return;
        }
        signIn.mutate(parsed.data);
      }}
    >
      {signIn.isError && (
        <Alert variant="error">
          <CircleAlertIcon />
          <AlertDescription>{signInErrorMessage(signIn.error)}</AlertDescription>
        </Alert>
      )}
      <Field name="email">
        <FieldLabel>Email</FieldLabel>
        <Input autoComplete="username" autoFocus required type="email" />
        <FieldError />
      </Field>
      <Field name="password">
        <FieldLabel>Password</FieldLabel>
        <PasswordInput autoComplete="current-password" required />
        <FieldError />
      </Field>
      <Button loading={signIn.isPending} type="submit">
        Sign in
      </Button>
    </Form>
  );
}
