"use client";

import { CircleAlertIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { zodResolver } from "@hookform/resolvers/zod";

import { USER_ROLES, USER_STATUSES } from "@lofibill/contract/common";
import {
  type CreateUser,
  containsEmailName,
  passwordSchema,
  type UpdateUser,
  type UserResponse,
} from "@lofibill/contract/staff";

import { useAuth } from "@/hooks/use-auth";
import { useCreateUser, useUpdateUser } from "@/hooks/use-users";
import { isApiError } from "@/lib/api";

import { FormInput } from "@/components/form/form-input";
import { FormPasswordInput } from "@/components/form/form-password-input";
import { FormSelect } from "@/components/form/form-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Label } from "@/components/ui/label";
import { toastManager } from "@/components/ui/toast";

const ROLE_ITEMS = USER_ROLES.map((value) => ({ value, label: value }));
const STATUS_ITEMS = USER_STATUSES.map((value) => ({ value, label: value }));

const userFormSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name").max(200),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Enter an email")
      .pipe(z.email("Enter a valid email")),
    // Empty means "keep the current one" when editing; creating requires it (checked below).
    password: z.string(),
    role: z.enum(USER_ROLES),
    status: z.enum(USER_STATUSES),
    email_verified: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.password === "") return;
    const result = passwordSchema.safeParse(values.password);
    if (!result.success) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: result.error.issues[0]?.message ?? "Choose a stronger password",
      });
    } else if (containsEmailName(values.password, values.email)) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Must not contain the email name",
      });
    }
  });
type UserForm = z.infer<typeof userFormSchema>;

function userErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 409) return "A user with this email already exists.";
    if (error.status === 404) return "This user no longer exists.";
    if (error.status === 400) return error.message;
    if (error.status === 403) return "Only a SuperAdmin can manage users.";
  }
  return "Something went wrong. Try again.";
}

export function CreateUserButton() {
  const [open, setOpen] = useState(false);

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button />}>
        <PlusIcon aria-hidden="true" />
        New user
      </DialogTrigger>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>New user</DialogTitle>
          <DialogDescription>A staff member who can sign in to this dashboard.</DialogDescription>
        </DialogHeader>
        <UserFormBody onDone={() => setOpen(false)} />
      </DialogPopup>
    </Dialog>
  );
}

export function EditUserDialog({
  user,
  open,
  onOpenChange,
}: {
  user: UserResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>Leave the password empty to keep the current one.</DialogDescription>
        </DialogHeader>
        <UserFormBody onDone={() => onOpenChange(false)} user={user} />
      </DialogPopup>
    </Dialog>
  );
}

function UserFormBody({ user, onDone }: { user?: UserResponse; onDone: () => void }) {
  const router = useRouter();
  const me = useAuth();
  // Changing your own role or status could lock you out, so that stays with another SuperAdmin.
  const isSelf = user?.id === me.id;
  const createUser = useCreateUser();
  const updateUser = useUpdateUser(user?.id ?? "");
  const mutation = user ? updateUser : createUser;

  const { control, handleSubmit, setError } = useForm<UserForm>({
    resolver: zodResolver(userFormSchema),
    defaultValues: {
      name: user?.name ?? "",
      email: user?.email ?? "",
      password: "",
      role: user?.role ?? "Viewer",
      status: user?.status ?? "Active",
      email_verified: user?.email_verified ?? false,
    },
  });

  return (
    <Form
      className="contents"
      onSubmit={handleSubmit((values) => {
        const done = (title: string) => ({
          onSuccess: () => {
            toastManager.add({ title, type: "success" });
            // The signed-in user comes from the server render, so refresh it after editing yourself.
            if (isSelf) router.refresh();
            onDone();
          },
        });

        if (user) {
          const changes: UpdateUser = {
            name: values.name,
            email: values.email,
            email_verified: values.email_verified,
            ...(isSelf ? {} : { role: values.role, status: values.status }),
            ...(values.password && { password: values.password }),
          };
          updateUser.mutate(changes, done("User updated"));
        } else {
          if (!values.password) {
            setError("password", { message: "Enter a password" });
            return;
          }
          const body: CreateUser = { ...values };
          createUser.mutate(body, done("User created"));
        }
      })}
    >
      <DialogPanel className="flex flex-col gap-4">
        {mutation.isError && (
          <Alert variant="error">
            <CircleAlertIcon />
            <AlertDescription>{userErrorMessage(mutation.error)}</AlertDescription>
          </Alert>
        )}
        <FormInput autoFocus control={control} label="Name" name="name" />
        <FormInput autoComplete="off" control={control} label="Email" name="email" type="email" />
        <FormPasswordInput
          autoComplete="new-password"
          control={control}
          description="At least 8 characters with upper and lower case and a special character."
          label={user ? "New password (optional)" : "Password"}
          name="password"
        />
        {!isSelf && (
          <div className="grid grid-cols-2 gap-4">
            <FormSelect control={control} items={ROLE_ITEMS} label="Role" name="role" />
            <FormSelect control={control} items={STATUS_ITEMS} label="Status" name="status" />
          </div>
        )}
        <Controller
          control={control}
          name="email_verified"
          render={({ field }) => (
            <Label>
              <Checkbox checked={field.value} onCheckedChange={field.onChange} />
              Email verified
            </Label>
          )}
        />
      </DialogPanel>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="ghost" />}>Cancel</DialogClose>
        <Button loading={mutation.isPending} type="submit">
          {user ? "Save" : "Create user"}
        </Button>
      </DialogFooter>
    </Form>
  );
}
