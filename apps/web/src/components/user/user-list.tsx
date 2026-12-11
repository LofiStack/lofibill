"use client";

import { MoreHorizontalIcon, PencilIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { useState } from "react";

import {
  USER_ROLES,
  USER_STATUSES,
  type UserRole,
  type UserStatus,
} from "@lofibill/contract/common";
import type { UserResponse } from "@lofibill/contract/staff";

import { useAuth } from "@/hooks/use-auth";
import { useDeleteUser, useUsers } from "@/hooks/use-users";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toastManager } from "@/components/ui/toast";
import { CreateUserButton, EditUserDialog } from "@/components/user/user-dialog";

const ALL = "all";
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const roleItems = [
  { value: ALL, label: "All roles" },
  ...USER_ROLES.map((v) => ({ value: v, label: v })),
];
const statusItems = [
  { value: ALL, label: "All statuses" },
  ...USER_STATUSES.map((v) => ({ value: v, label: v })),
];

export function UserList() {
  const me = useAuth();
  // Mirrors the API's UserPolicy: every staff member can look, only a SuperAdmin changes users.
  const canManage = me.role === "SuperAdmin";
  const [role, setRole] = useState<UserRole | typeof ALL>(ALL);
  const [status, setStatus] = useState<UserStatus | typeof ALL>(ALL);
  const query = useUsers({
    role: role === ALL ? undefined : role,
    status: status === ALL ? undefined : status,
  });
  const users = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Users</h1>
        {canManage && <CreateUserButton />}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="w-40">
          <Select
            items={roleItems}
            onValueChange={(v) => v && setRole(v as typeof role)}
            value={role}
          >
            <SelectTrigger aria-label="Filter by role">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {roleItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="w-40">
          <Select
            items={statusItems}
            onValueChange={(v) => v && setStatus(v as typeof status)}
            value={status}
          >
            <SelectTrigger aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {statusItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : query.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Couldn't load users</EmptyTitle>
            <EmptyDescription>Check your connection and try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={query.isFetching} onClick={() => query.refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : users.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon />
            </EmptyMedia>
            <EmptyTitle>No users found</EmptyTitle>
            <EmptyDescription>
              {role === ALL && status === ALL
                ? "There are no users yet."
                : "No user matches these filters."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                {canManage && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell className="font-medium">
                    {user.name}
                    {user.id === me.id && (
                      <Badge className="ms-2" variant="outline">
                        You
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {user.email}
                    {!user.email_verified && (
                      <span className="text-muted-foreground ms-2 text-xs">unverified</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{user.role}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={user.status === "Active" ? "success" : "secondary"}>
                      {user.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateFormat.format(new Date(user.created_at))}
                  </TableCell>
                  {canManage && (
                    <TableCell className="text-end">
                      <UserRowActions isSelf={user.id === me.id} user={user} />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.hasNextPage && (
            <Button
              className="self-center"
              loading={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
              variant="outline"
            >
              Load more
            </Button>
          )}
        </>
      )}
    </>
  );
}

function UserRowActions({ user, isSelf }: { user: UserResponse; isSelf: boolean }) {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deleteUser = useDeleteUser();

  return (
    <>
      <Menu>
        <MenuTrigger
          render={<Button aria-label={`Actions for ${user.name}`} size="icon-sm" variant="ghost" />}
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            Edit
          </MenuItem>
          {/* Deleting yourself would end your own access, so it's left out. */}
          {!isSelf && (
            <MenuItem onClick={() => setConfirmingDelete(true)} variant="destructive">
              <Trash2Icon aria-hidden="true" />
              Delete
            </MenuItem>
          )}
        </MenuPopup>
      </Menu>
      <EditUserDialog onOpenChange={setEditing} open={editing} user={user} />
      <AlertDialog onOpenChange={setConfirmingDelete} open={confirmingDelete}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {user.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {user.email} will no longer be able to sign in. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <Button
              loading={deleteUser.isPending}
              onClick={() =>
                deleteUser.mutate(user.id, {
                  onSuccess: () => {
                    toastManager.add({ title: "User deleted", type: "success" });
                    setConfirmingDelete(false);
                  },
                  onError: () =>
                    toastManager.add({ title: "Couldn't delete the user", type: "error" }),
                })
              }
              variant="destructive"
            >
              Delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
