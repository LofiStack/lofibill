"use client";

import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { changePasswordSchema } from "@lofibill/contract/staff";

import { useChangePassword } from "@/hooks/use-auth";
import { isApiError } from "@/lib/api";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/password-input";
import { toastManager } from "@/components/ui/toast";

// The API only takes the first two; the confirmation is checked here.
const formSchema = changePasswordSchema
  .extend({ confirm_password: z.string() })
  .refine((values) => values.new_password === values.confirm_password, {
    path: ["confirm_password"],
    message: "Passwords don't match",
  });

function changePasswordErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    // The API words these for people: a wrong current password, a reused one, a rule it breaks.
    if (error.status === 400) return error.message;
    if (error.status === 429) return "Too many attempts. Wait a minute and try again.";
  }
  return "Something went wrong. Try again.";
}

interface ChangePasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ChangePasswordDialog({ open, onOpenChange }: ChangePasswordDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Change password</DialogTitle>
          <DialogDescription>
            You'll stay signed in here. Your other sessions will be signed out.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form and its errors reset each time. */}
        <ChangePasswordForm onDone={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  );
}

function ChangePasswordForm({ onDone }: { onDone: () => void }) {
  const changePassword = useChangePassword();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});

  return (
    <Form
      className="contents"
      errors={fieldErrors}
      onFormSubmit={(values) => {
        setFieldErrors({});
        const parsed = formSchema.safeParse(values);
        if (!parsed.success) {
          setFieldErrors(z.flattenError(parsed.error).fieldErrors);
          return;
        }
        const { current_password, new_password } = parsed.data;
        changePassword.mutate(
          { current_password, new_password },
          {
            onSuccess: () => {
              toastManager.add({ title: "Password changed", type: "success" });
              onDone();
            },
          }
        );
      }}
    >
      <DialogPanel className="flex flex-col gap-4">
        {changePassword.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{changePasswordErrorMessage(changePassword.error)}</AlertDescription>
          </Alert>
        )}
        <Field name="current_password">
          <FieldLabel>Current password</FieldLabel>
          <PasswordInput autoComplete="current-password" autoFocus required />
          <FieldError />
        </Field>
        <Field name="new_password">
          <FieldLabel>New password</FieldLabel>
          <PasswordInput autoComplete="new-password" required />
          <FieldError />
        </Field>
        <Field name="confirm_password">
          <FieldLabel>Confirm new password</FieldLabel>
          <PasswordInput autoComplete="new-password" required />
          <FieldError />
        </Field>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={changePassword.isPending} type="submit">
          Change password
        </Button>
      </DialogFooter>
    </Form>
  );
}
