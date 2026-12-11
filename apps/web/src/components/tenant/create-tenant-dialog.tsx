"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { zodResolver } from "@hookform/resolvers/zod";

import {
  type CreateTenant,
  createTenantSchema,
  type TenantCreatedResponse,
} from "@lofibill/contract/staff";

import { useCreateTenant } from "@/hooks/use-tenants";
import { isApiError } from "@/lib/api";

import { FormInput } from "@/components/form/form-input";
import { TenantKeysPanel } from "@/components/tenant/tenant-keys-panel";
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

function createTenantErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 400) return error.message;
    if (error.status === 403) return "You don't have permission to create tenants.";
  }
  return "Something went wrong. Try again.";
}

export function CreateTenantDialog() {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<TenantCreatedResponse | null>(null);

  function close() {
    setOpen(false);
    setCreated(null);
  }

  return (
    <Dialog
      // The keys are shown once, so a stray click on the backdrop or Escape must not drop them.
      onOpenChange={(next) => (next ? setOpen(true) : !created && close())}
      open={open}
    >
      <DialogTrigger render={<Button />}>
        <PlusIcon aria-hidden="true" />
        New tenant
      </DialogTrigger>
      <DialogPopup showCloseButton={!created}>
        {created ? (
          <TenantKeysPanel keys={created} onDone={close} title={`${created.name} created`} />
        ) : (
          // Mounted only while open, so the form and its errors reset each time.
          <CreateTenantForm onCreated={setCreated} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function CreateTenantForm({ onCreated }: { onCreated: (tenant: TenantCreatedResponse) => void }) {
  const createTenant = useCreateTenant();
  const { control, handleSubmit } = useForm<CreateTenant>({
    resolver: zodResolver(createTenantSchema),
    defaultValues: { name: "" },
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>New tenant</DialogTitle>
        <DialogDescription>
          A tenant is a customer account. Its API keys are shown once, right after you create it.
        </DialogDescription>
      </DialogHeader>
      <Form
        className="contents"
        onSubmit={handleSubmit((values) => createTenant.mutate(values, { onSuccess: onCreated }))}
      >
        <DialogPanel className="flex flex-col gap-4">
          {createTenant.isError && (
            <Alert variant="error">
              <CircleAlertIcon />
              <AlertDescription>{createTenantErrorMessage(createTenant.error)}</AlertDescription>
            </Alert>
          )}
          <FormInput autoFocus control={control} label="Name" name="name" placeholder="Acme Inc." />
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
          <Button loading={createTenant.isPending} type="submit">
            Create tenant
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
