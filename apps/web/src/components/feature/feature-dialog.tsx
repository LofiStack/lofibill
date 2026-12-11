"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { zodResolver } from "@hookform/resolvers/zod";

import type { FeatureType } from "@lofibill/contract/common";
import { createFeatureSchema, type FeatureResponse } from "@lofibill/contract/staff";

import { useCreateFeature, useUpdateFeature } from "@/hooks/use-features";
import { isApiError } from "@/lib/api";

import { FormInput } from "@/components/form/form-input";
import { FormSelect } from "@/components/form/form-select";
import { FormTextarea } from "@/components/form/form-textarea";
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

const TYPE_ITEMS = [
  { value: "flag", label: "Flag: on or off" },
  { value: "quota", label: "Quota: an amount per period" },
  { value: "capacity", label: "Capacity: how many at once" },
] satisfies { value: FeatureType; label: string }[];

// Text inputs hold strings, so the optional fields are "" until filled in.
const featureFormSchema = z.object({
  key: createFeatureSchema.shape.key,
  name: createFeatureSchema.shape.name,
  description: z.string().trim().max(1000),
  type: createFeatureSchema.shape.type,
  unit: z.string().trim().max(32),
});
type FeatureForm = z.infer<typeof featureFormSchema>;

function featureErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return "A feature with this key already exists.";
    if (error.status === 404) return "This feature no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

export function CreateFeatureButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button />}>
        <PlusIcon aria-hidden="true" />
        New feature
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>New feature</DialogTitle>
          <DialogDescription>
            A feature is something a plan can grant. The key and type can't be changed later.
          </DialogDescription>
        </DialogHeader>
        <FeatureFormBody onDone={() => setOpen(false)} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

interface EditFeatureDialogProps {
  tenantId: string;
  feature: FeatureResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditFeatureDialog({
  tenantId,
  feature,
  open,
  onOpenChange,
}: EditFeatureDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Edit feature</DialogTitle>
          <DialogDescription>The key and type can't be changed.</DialogDescription>
        </DialogHeader>
        <FeatureFormBody feature={feature} onDone={() => onOpenChange(false)} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

function FeatureFormBody({
  tenantId,
  feature,
  onDone,
}: {
  tenantId: string;
  feature?: FeatureResponse;
  onDone: () => void;
}) {
  const createFeature = useCreateFeature(tenantId);
  const updateFeature = useUpdateFeature(tenantId, feature?.id ?? "");
  const mutation = feature ? updateFeature : createFeature;

  const { control, handleSubmit, watch } = useForm<FeatureForm>({
    resolver: zodResolver(featureFormSchema),
    defaultValues: {
      key: feature?.key ?? "",
      name: feature?.name ?? "",
      description: feature?.description ?? "",
      type: feature?.type ?? "quota",
      unit: feature?.unit ?? "",
    },
  });
  const type = watch("type");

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
        const description = values.description || undefined;
        const unit = values.type === "flag" ? undefined : values.unit || undefined;
        if (feature) {
          // Null clears a field the user emptied.
          updateFeature.mutate(
            { name: values.name, description: description ?? null, unit: unit ?? null },
            done("Feature updated")
          );
        } else {
          createFeature.mutate(
            { key: values.key, name: values.name, type: values.type, description, unit },
            done("Feature created")
          );
        }
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {mutation.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{featureErrorMessage(mutation.error)}</AlertDescription>
          </Alert>
        )}
        <FormInput
          autoFocus={!feature}
          control={control}
          description="Lowercase with underscores. What your app refers to, e.g. api_calls."
          disabled={!!feature}
          label="Key"
          name="key"
          placeholder="api_calls"
        />
        <FormInput control={control} label="Name" name="name" placeholder="API calls" />
        <FormSelect
          control={control}
          disabled={!!feature}
          items={TYPE_ITEMS}
          label="Type"
          name="type"
        />
        {type !== "flag" && (
          <FormInput
            control={control}
            description="Shown next to limits, e.g. request or seat."
            label="Unit (optional)"
            name="unit"
          />
        )}
        <FormTextarea control={control} label="Description (optional)" name="description" />
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={mutation.isPending} type="submit">
          {feature ? "Save" : "Create feature"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
