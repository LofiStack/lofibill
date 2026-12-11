"use client";

import { CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { zodResolver } from "@hookform/resolvers/zod";

import {
  type RotateApiKeys,
  rotateApiKeysSchema,
  type TenantApiKeysResponse,
  type TenantResponse,
} from "@lofibill/contract/staff";

import { useRotateApiKeys } from "@/hooks/use-tenants";
import { isApiError } from "@/lib/api";

import { TenantKeysPanel } from "@/components/tenant/tenant-keys-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckboxGroup } from "@/components/ui/checkbox-group";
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
import { Label } from "@/components/ui/label";

function rotateErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 404) return "This tenant no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

interface RotateApiKeysDialogProps {
  tenant: TenantResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RotateApiKeysDialog({ tenant, open, onOpenChange }: RotateApiKeysDialogProps) {
  const [keys, setKeys] = useState<TenantApiKeysResponse | null>(null);

  function close() {
    onOpenChange(false);
    setKeys(null);
  }

  return (
    <Dialog
      // The new keys are shown once, so a stray click on the backdrop or Escape must not drop them.
      onOpenChange={(next) => (next ? onOpenChange(true) : !keys && close())}
      open={open}
    >
      <DialogPopup showCloseButton={!keys}>
        {keys ? (
          <TenantKeysPanel
            description="The old keys no longer work. Copy the new ones now."
            keys={keys}
            onDone={close}
            title={`New keys for ${tenant.name}`}
          />
        ) : (
          <RotateApiKeysForm onRotated={setKeys} tenant={tenant} />
        )}
      </DialogPopup>
    </Dialog>
  );
}

function RotateApiKeysForm({
  tenant,
  onRotated,
}: {
  tenant: TenantResponse;
  onRotated: (keys: TenantApiKeysResponse) => void;
}) {
  const rotate = useRotateApiKeys(tenant.id);
  const { control, handleSubmit, watch } = useForm<RotateApiKeys>({
    resolver: zodResolver(rotateApiKeysSchema),
    defaultValues: { keys: ["live", "sandbox"] },
  });
  const nothingSelected = watch("keys").length === 0;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Regenerate API keys</DialogTitle>
        <DialogDescription>
          Replace the keys for {tenant.name} if one was lost or leaked.
        </DialogDescription>
      </DialogHeader>
      <Form
        className="contents"
        onSubmit={handleSubmit((values) => rotate.mutate(values, { onSuccess: onRotated }))}
      >
        <DialogPanel className="flex flex-col gap-4">
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertDescription>
              The selected keys stop working immediately. Anything still using them will fail until
              it is given the new ones.
            </AlertDescription>
          </Alert>
          {rotate.isError && (
            <Alert variant="error">
              <CircleAlertIcon />
              <AlertDescription>{rotateErrorMessage(rotate.error)}</AlertDescription>
            </Alert>
          )}
          <Controller
            control={control}
            name="keys"
            render={({ field }) => (
              <CheckboxGroup
                aria-label="Keys to regenerate"
                onValueChange={field.onChange}
                value={field.value}
              >
                <Label>
                  <Checkbox value="live" />
                  Live API key
                </Label>
                <Label>
                  <Checkbox value="sandbox" />
                  Sandbox API key
                </Label>
              </CheckboxGroup>
            )}
          />
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
          <Button
            disabled={nothingSelected}
            loading={rotate.isPending}
            type="submit"
            variant="destructive"
          >
            Regenerate
          </Button>
        </DialogFooter>
      </Form>
    </>
  );
}
