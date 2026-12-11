"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { zodResolver } from "@hookform/resolvers/zod";

import { CURRENCY_EXPONENTS } from "@lofibill/contract/common";
import type { AccountResponse, CreateAccount, UpdateAccount } from "@lofibill/contract/staff";

import { useCreateAccount, useUpdateAccount } from "@/hooks/use-accounts";
import { isApiError } from "@/lib/api";
import { CURRENCY_ITEMS } from "@/lib/currency-items";

import { FormCombobox } from "@/components/form/form-combobox";
import { FormInput } from "@/components/form/form-input";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { toastManager } from "@/components/ui/toast";

// The browser's own list of IANA zones, built once on first use (a stable array, so the combobox
// doesn't see new items on every render).
let timeZones: { value: string; label: string }[] | undefined;
const timeZoneItems = () => {
  timeZones ??= Intl.supportedValuesOf("timeZone").map((value) => ({ value, label: value }));
  return timeZones;
};

const accountFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a name").max(200),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Enter an email")
    .pipe(z.email("Enter a valid email")),
  currency: z
    .string()
    .refine((code) => Object.hasOwn(CURRENCY_EXPONENTS, code), "Choose a currency"),
  // Both are optional, so empty is fine.
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{2})?$/, "Use a 2-letter country code, like US"),
  time_zone: z
    .string()
    .refine(
      (zone) => zone === "" || timeZoneItems().some((i) => i.value === zone),
      "Choose a time zone"
    ),
});
type AccountForm = z.infer<typeof accountFormSchema>;

function accountErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return error.message;
    if (error.status === 404) return "This account or tenant no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

export function CreateAccountButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button />}>
        <PlusIcon aria-hidden="true" />
        New account
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>New account</DialogTitle>
          <DialogDescription>
            A customer of this tenant. The currency can't be changed later.
          </DialogDescription>
        </DialogHeader>
        <AccountFormBody onDone={() => setOpen(false)} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

export function EditAccountDialog({
  tenantId,
  account,
  open,
  onOpenChange,
}: {
  tenantId: string;
  account: AccountResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Edit account</DialogTitle>
          <DialogDescription>The currency can't be changed.</DialogDescription>
        </DialogHeader>
        <AccountFormBody account={account} onDone={() => onOpenChange(false)} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

function AccountFormBody({
  tenantId,
  account,
  onDone,
}: {
  tenantId: string;
  account?: AccountResponse;
  onDone: () => void;
}) {
  const createAccount = useCreateAccount(tenantId);
  const updateAccount = useUpdateAccount(tenantId, account?.id ?? "");
  const mutation = account ? updateAccount : createAccount;

  const { control, handleSubmit } = useForm<AccountForm>({
    resolver: zodResolver(accountFormSchema),
    defaultValues: {
      name: account?.name ?? "",
      email: account?.email ?? "",
      currency: account?.currency ?? "USD",
      country: account?.country ?? "",
      time_zone: account?.time_zone ?? "",
    },
  });

  const done = (title: string) => ({
    onSuccess: () => {
      toastManager.add({ title, type: "success" });
      onDone();
    },
  });

  return (
    <Form
      className="contents"
      onSubmit={handleSubmit((values) => {
        // The API can set these but not clear them, so an empty field is simply not sent.
        const optional = {
          ...(values.country && { country: values.country }),
          ...(values.time_zone && { time_zone: values.time_zone }),
        };
        if (account) {
          const changes: UpdateAccount = { name: values.name, email: values.email, ...optional };
          updateAccount.mutate(changes, done("Account updated"));
        } else {
          const body: CreateAccount = {
            name: values.name,
            email: values.email,
            currency: values.currency,
            ...optional,
          };
          createAccount.mutate(body, done("Account created"));
        }
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {mutation.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{accountErrorMessage(mutation.error)}</AlertDescription>
          </Alert>
        )}
        <FormInput autoFocus control={control} label="Name" name="name" />
        <FormInput control={control} label="Email" name="email" type="email" />
        <FormCombobox
          control={control}
          disabled={!!account}
          items={CURRENCY_ITEMS}
          label="Currency"
          name="currency"
          placeholder="Search..."
        />
        <div className="grid grid-cols-2 gap-4">
          <FormInput
            control={control}
            label="Country (optional)"
            maxLength={2}
            name="country"
            placeholder="US"
          />
          <FormCombobox
            control={control}
            items={timeZoneItems()}
            label="Time zone (optional)"
            name="time_zone"
            placeholder="Search..."
          />
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={mutation.isPending} type="submit">
          {account ? "Save" : "Create account"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
