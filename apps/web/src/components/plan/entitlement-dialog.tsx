"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { zodResolver } from "@hookform/resolvers/zod";

import { ENFORCEMENTS, RESET_PERIODS } from "@lofibill/contract/common";
import type { PlanEntitlementResponse } from "@lofibill/contract/staff";

import { useAllActiveFeatures } from "@/hooks/use-features";
import { useUpsertEntitlement } from "@/hooks/use-plans";
import { isApiError } from "@/lib/api";

import { FormInput } from "@/components/form/form-input";
import { FormSelect } from "@/components/form/form-select";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Form } from "@/components/ui/form";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toastManager } from "@/components/ui/toast";

const RESET_ITEMS = RESET_PERIODS.filter((value) => value !== "none").map((value) => ({
  value,
  label: value === "billing_cycle" ? "Each billing cycle" : `Every ${value}`,
}));
const ENFORCEMENT_ITEMS = ENFORCEMENTS.map((value) => ({
  value,
  label: value === "hard" ? "Hard: deny at the limit" : "Soft: allow and record the overage",
}));

const entitlementFormSchema = z.object({
  feature_id: z.string().min(1, "Choose a feature"),
  is_enabled: z.boolean(),
  limit_value: z
    .string()
    .trim()
    .regex(/^\d*$/, "Enter a whole number, or leave empty for unlimited")
    .refine((v) => Number.isSafeInteger(Number(v)), "That number is too large"),
  reset_period: z.enum(RESET_PERIODS),
  enforcement: z.enum(ENFORCEMENTS),
});
type EntitlementForm = z.infer<typeof entitlementFormSchema>;

function entitlementErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return "The plan or the feature is archived.";
    if (error.status === 404) return "The plan or the feature no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

export function AddEntitlementButton({
  tenantId,
  planId,
  takenFeatureIds,
}: {
  tenantId: string;
  planId: string;
  takenFeatureIds: string[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon aria-hidden="true" />
        Add feature
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Add a feature</DialogTitle>
          <DialogDescription>
            Choose what this plan grants. A feature the plan doesn't list is not included.
          </DialogDescription>
        </DialogHeader>
        <EntitlementFormBody
          onDone={() => setOpen(false)}
          planId={planId}
          takenFeatureIds={takenFeatureIds}
          tenantId={tenantId}
        />
      </DialogPopup>
    </Dialog>
  );
}

export function EditEntitlementDialog({
  tenantId,
  planId,
  entitlement,
  open,
  onOpenChange,
}: {
  tenantId: string;
  planId: string;
  entitlement: PlanEntitlementResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Edit {entitlement.name}</DialogTitle>
          <DialogDescription>
            Changes apply to this plan only. Saving replaces the current terms.
          </DialogDescription>
        </DialogHeader>
        <EntitlementFormBody
          entitlement={entitlement}
          onDone={() => onOpenChange(false)}
          planId={planId}
          takenFeatureIds={[]}
          tenantId={tenantId}
        />
      </DialogPopup>
    </Dialog>
  );
}

function EntitlementFormBody({
  tenantId,
  planId,
  entitlement,
  takenFeatureIds,
  onDone,
}: {
  tenantId: string;
  planId: string;
  entitlement?: PlanEntitlementResponse;
  takenFeatureIds: string[];
  onDone: () => void;
}) {
  const { features, isPending: featuresPending } = useAllActiveFeatures(tenantId);
  const upsert = useUpsertEntitlement(tenantId, planId);

  const { control, handleSubmit, watch } = useForm<EntitlementForm>({
    resolver: zodResolver(entitlementFormSchema),
    defaultValues: {
      feature_id: entitlement?.feature_id ?? "",
      is_enabled: entitlement?.is_enabled ?? true,
      limit_value: entitlement?.limit_value?.toString() ?? "",
      reset_period:
        entitlement && entitlement.reset_period !== "none" ? entitlement.reset_period : "month",
      enforcement: entitlement?.enforcement ?? "hard",
    },
  });

  const available = features.filter((feature) => !takenFeatureIds.includes(feature.id));
  const featureId = watch("feature_id");
  const type = entitlement?.type ?? features.find((feature) => feature.id === featureId)?.type;
  const unit = features.find((feature) => feature.id === featureId)?.unit;

  // Nothing to choose from: say why, instead of showing a form that can't be submitted.
  if (!entitlement && !featuresPending && available.length === 0) {
    const noFeatures = features.length === 0;
    return (
      <>
        <DialogPanel>
          <Empty>
            <EmptyHeader>
              <EmptyTitle>
                {noFeatures ? "No features yet" : "Every feature is already added"}
              </EmptyTitle>
              <EmptyDescription>
                {noFeatures
                  ? "Create a feature for this tenant first, then add it to the plan."
                  : "All of this tenant's active features are in this plan. Edit one from the table."}
              </EmptyDescription>
            </EmptyHeader>
            {noFeatures && (
              <Button
                render={<Link href={`/dashboard/tenants/${tenantId}/features`} />}
                variant="outline"
              >
                Go to features
              </Button>
            )}
          </Empty>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="ghost" />}>Close</DialogClose>
        </DialogFooter>
      </>
    );
  }

  return (
    <Form
      className="contents"
      onSubmit={handleSubmit((values) => {
        if (!type) return;
        const limit = values.limit_value === "" ? null : Number(values.limit_value);
        // The API rejects terms that don't fit the type, so send exactly what each type allows.
        const terms =
          type === "flag"
            ? {
                is_enabled: values.is_enabled,
                limit_value: null,
                reset_period: "none" as const,
                enforcement: null,
              }
            : {
                is_enabled: values.is_enabled,
                limit_value: limit,
                reset_period: type === "quota" ? values.reset_period : ("none" as const),
                enforcement: values.enforcement,
              };
        upsert.mutate(
          { featureId: values.feature_id, terms },
          {
            onSuccess: () => {
              toastManager.add({ title: "Plan updated", type: "success" });
              onDone();
            },
          }
        );
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {upsert.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{entitlementErrorMessage(upsert.error)}</AlertDescription>
          </Alert>
        )}
        {!entitlement && (
          <FormSelect
            control={control}
            items={available.map((feature) => ({
              value: feature.id,
              label: `${feature.name} (${feature.key})`,
            }))}
            label="Feature"
            name="feature_id"
            placeholder={
              featuresPending
                ? "Loading features..."
                : available.length === 0
                  ? "No features left to add"
                  : "Choose a feature"
            }
          />
        )}
        {type && (
          <Controller
            control={control}
            name="is_enabled"
            render={({ field }) => (
              <Label>
                <Switch checked={field.value} onCheckedChange={field.onChange} />
                Included in this plan
              </Label>
            )}
          />
        )}
        {(type === "quota" || type === "capacity") && (
          <>
            <FormInput
              control={control}
              description={`Leave empty for unlimited. 0 allows none${unit ? `, counted in ${unit}s` : ""}.`}
              inputMode="numeric"
              label={type === "quota" ? "Limit per period" : "Maximum at once"}
              name="limit_value"
            />
            {type === "quota" && (
              <FormSelect
                control={control}
                items={RESET_ITEMS}
                label="Resets"
                name="reset_period"
              />
            )}
            <FormSelect
              control={control}
              items={ENFORCEMENT_ITEMS}
              label="At the limit"
              name="enforcement"
            />
          </>
        )}
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button disabled={!type} loading={upsert.isPending} type="submit">
          Save
        </Button>
      </DialogFooter>
    </Form>
  );
}
