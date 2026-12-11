"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { zodResolver } from "@hookform/resolvers/zod";

import {
  BILLING_INTERVALS,
  CURRENCY_EXPONENTS,
  type CurrencyCode,
  isCurrencyCode,
} from "@lofibill/contract/common";
import { createPlanSchema, type PlanResponse } from "@lofibill/contract/staff";

import { useCreatePlan, useUpdatePlan } from "@/hooks/use-plans";
import { isApiError } from "@/lib/api";
import { majorToMinor, minorToMajor } from "@/lib/money";

import { FormCombobox } from "@/components/form/form-combobox";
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

const CURRENCY_ITEMS = (Object.keys(CURRENCY_EXPONENTS) as CurrencyCode[])
  .sort()
  .map((code) => ({ value: code, label: code }));
const INTERVAL_ITEMS = BILLING_INTERVALS.map((value) => ({ value, label: value }));

const wholeNumber = (min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, "Enter a whole number")
    .refine((v) => Number(v) >= min && Number(v) <= max, `Enter a number from ${min} to ${max}`);

// Inputs hold text: the price is typed in major units ("29.00") and turned into minor units on submit.
const planFormSchema = z
  .object({
    code: createPlanSchema.shape.code,
    name: createPlanSchema.shape.name,
    description: z.string().trim().max(1000),
    currency: z
      .string()
      .refine((code) => Object.hasOwn(CURRENCY_EXPONENTS, code), "Choose a currency"),
    amount: z.string().trim().min(1, "Enter a price"),
    billing_interval: z.enum(BILLING_INTERVALS),
    interval_count: wholeNumber(1, 36),
    trial_days: wholeNumber(0, 365),
  })
  .superRefine((values, ctx) => {
    if (values.amount && majorToMinor(values.amount, values.currency) === null) {
      const exponent = isCurrencyCode(values.currency) ? CURRENCY_EXPONENTS[values.currency] : 2;
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message:
          exponent === 0
            ? "Enter a whole amount"
            : `Enter an amount with up to ${exponent} decimals, like ${(29).toFixed(exponent)}`,
      });
    }
  });
type PlanForm = z.infer<typeof planFormSchema>;

function planErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409)
      return "A plan with this code already exists, or the plan is archived.";
    if (error.status === 404) return "This plan no longer exists.";
    if (error.status === 400) return error.message;
  }
  return "Something went wrong. Try again.";
}

export function CreatePlanButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button />}>
        <PlusIcon aria-hidden="true" />
        New plan
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>New plan</DialogTitle>
          <DialogDescription>
            The code and currency can't be changed later. You'll add features on the next page.
          </DialogDescription>
        </DialogHeader>
        <PlanFormBody onDone={() => setOpen(false)} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

interface EditPlanDialogProps {
  tenantId: string;
  plan: PlanResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditPlanDialog({ tenantId, plan, open, onOpenChange }: EditPlanDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Edit plan</DialogTitle>
          <DialogDescription>The code and currency can't be changed.</DialogDescription>
        </DialogHeader>
        <PlanFormBody onDone={() => onOpenChange(false)} plan={plan} tenantId={tenantId} />
      </DialogPopup>
    </Dialog>
  );
}

function PlanFormBody({
  tenantId,
  plan,
  onDone,
}: {
  tenantId: string;
  plan?: PlanResponse;
  onDone: () => void;
}) {
  const router = useRouter();
  const createPlan = useCreatePlan(tenantId);
  const updatePlan = useUpdatePlan(tenantId, plan?.id ?? "");
  const mutation = plan ? updatePlan : createPlan;

  const { control, handleSubmit } = useForm<PlanForm>({
    resolver: zodResolver(planFormSchema),
    defaultValues: {
      code: plan?.code ?? "",
      name: plan?.name ?? "",
      description: plan?.description ?? "",
      currency: plan?.currency ?? "USD",
      amount: plan ? minorToMajor(plan.amount, plan.currency) : "",
      billing_interval: plan?.billing_interval ?? "month",
      interval_count: String(plan?.interval_count ?? 1),
      trial_days: String(plan?.trial_days ?? 0),
    },
  });

  return (
    <Form
      className="contents"
      onSubmit={handleSubmit((values) => {
        // The schema already checked both, so neither of these returns early.
        const amount = majorToMinor(values.amount, values.currency);
        if (amount === null || !isCurrencyCode(values.currency)) return;
        const terms = {
          name: values.name,
          amount,
          billing_interval: values.billing_interval,
          interval_count: Number(values.interval_count),
          trial_days: Number(values.trial_days),
        };
        if (plan) {
          updatePlan.mutate(
            { ...terms, description: values.description || null },
            {
              onSuccess: () => {
                toastManager.add({ title: "Plan updated", type: "success" });
                onDone();
              },
            }
          );
        } else {
          createPlan.mutate(
            {
              ...terms,
              code: values.code,
              currency: values.currency,
              description: values.description || undefined,
              interval_count: terms.interval_count,
              trial_days: terms.trial_days,
            },
            {
              onSuccess: (created) => {
                toastManager.add({ title: "Plan created", type: "success" });
                onDone();
                router.push(`/dashboard/tenants/${tenantId}/plans/${created.id}`);
              },
            }
          );
        }
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {mutation.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{planErrorMessage(mutation.error)}</AlertDescription>
          </Alert>
        )}
        <FormInput
          autoFocus={!plan}
          control={control}
          description="Lowercase letters and digits, joined by dashes."
          disabled={!!plan}
          label="Code"
          name="code"
          placeholder="pro-monthly"
        />
        <FormInput control={control} label="Name" name="name" placeholder="Pro" />
        <div className="grid grid-cols-2 gap-4">
          <FormCombobox
            control={control}
            disabled={!!plan}
            items={CURRENCY_ITEMS}
            label="Currency"
            name="currency"
            placeholder="Search..."
          />
          <FormInput
            control={control}
            inputMode="decimal"
            label="Price"
            name="amount"
            placeholder="29.00"
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <FormSelect
            control={control}
            items={INTERVAL_ITEMS}
            label="Billed per"
            name="billing_interval"
          />
          <FormInput
            control={control}
            description="2 per month is every 2 months."
            inputMode="numeric"
            label="Every"
            name="interval_count"
          />
        </div>
        <FormInput control={control} inputMode="numeric" label="Trial days" name="trial_days" />
        <FormTextarea control={control} label="Description (optional)" name="description" />
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={mutation.isPending} type="submit">
          {plan ? "Save" : "Create plan"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
