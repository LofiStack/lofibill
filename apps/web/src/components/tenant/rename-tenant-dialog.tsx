"use client";

import { CircleAlertIcon } from "lucide-react";
import { useForm } from "react-hook-form";

import { zodResolver } from "@hookform/resolvers/zod";

import {
  type CreateTenant,
  createTenantSchema,
  type TenantResponse,
} from "@lofibill/contract/staff";

import { useUpdateTenant } from "@/hooks/use-tenants";
import { isApiError } from "@/lib/api";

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
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { toastManager } from "@/components/ui/toast";

function renameErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return "Another tenant already has this name.";
    if (error.status === 404) return "This tenant no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

interface RenameTenantDialogProps {
  tenant: TenantResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RenameTenantDialog({ tenant, open, onOpenChange }: RenameTenantDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Rename tenant</DialogTitle>
          <DialogDescription>Only the name changes. The API keys stay the same.</DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so the form starts from the current name each time. */}
        <RenameTenantForm onDone={() => onOpenChange(false)} tenant={tenant} />
      </DialogPopup>
    </Dialog>
  );
}

function RenameTenantForm({ tenant, onDone }: { tenant: TenantResponse; onDone: () => void }) {
  const updateTenant = useUpdateTenant(tenant.id);
  const { control, handleSubmit } = useForm<CreateTenant>({
    resolver: zodResolver(createTenantSchema),
    defaultValues: { name: tenant.name },
  });

  return (
    <Form
      className="contents"
      onSubmit={handleSubmit((values) => {
        if (values.name === tenant.name) return onDone();
        updateTenant.mutate(values, {
          onSuccess: () => {
            toastManager.add({ title: "Tenant renamed", type: "success" });
            onDone();
          },
        });
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {updateTenant.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{renameErrorMessage(updateTenant.error)}</AlertDescription>
          </Alert>
        )}
        <FormInput autoFocus control={control} label="Name" name="name" />
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={updateTenant.isPending} type="submit">
          Save
        </Button>
      </DialogFooter>
    </Form>
  );
}
