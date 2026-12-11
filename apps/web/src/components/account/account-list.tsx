"use client";

import { LockIcon, MoreHorizontalIcon, PencilIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";

import type { AccountResponse } from "@lofibill/contract/staff";

import { useAccounts, useCloseAccount } from "@/hooks/use-accounts";
import { useAuth } from "@/hooks/use-auth";
import { isApiError } from "@/lib/api";

import { CreateAccountButton, EditAccountDialog } from "@/components/account/account-dialog";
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

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function AccountList({ tenantId }: { tenantId: string }) {
  const user = useAuth();
  const canWrite = user.role !== "Viewer";
  const query = useAccounts(tenantId);
  const accounts = query.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      {canWrite && (
        <div className="flex justify-end">
          <CreateAccountButton tenantId={tenantId} />
        </div>
      )}

      {query.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : query.isError ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {isApiError(query.error) && query.error.status === 404
                ? "Tenant not found"
                : "Couldn't load accounts"}
            </EmptyTitle>
            <EmptyDescription>Check the address or try again.</EmptyDescription>
          </EmptyHeader>
          <Button loading={query.isFetching} onClick={() => query.refetch()} variant="outline">
            Try again
          </Button>
        </Empty>
      ) : accounts.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UserRoundIcon />
            </EmptyMedia>
            <EmptyTitle>No accounts yet</EmptyTitle>
            <EmptyDescription>
              {canWrite
                ? "Create an account for a customer of this tenant."
                : "Accounts will show up here once an admin creates them."}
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
                <TableHead>Currency</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Created</TableHead>
                {canWrite && (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((account) => (
                <TableRow key={account.id}>
                  <TableCell className="font-medium">
                    {account.name}
                    {account.closed_at && (
                      <Badge className="ms-2" variant="secondary">
                        Closed
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>{account.email}</TableCell>
                  <TableCell>{account.currency}</TableCell>
                  <TableCell className="text-muted-foreground">{account.country ?? "-"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateFormat.format(new Date(account.created_at))}
                  </TableCell>
                  {canWrite && (
                    <TableCell className="text-end">
                      {!account.closed_at && (
                        <AccountRowActions account={account} tenantId={tenantId} />
                      )}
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

function AccountRowActions({ tenantId, account }: { tenantId: string; account: AccountResponse }) {
  const [editing, setEditing] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const closeAccount = useCloseAccount(tenantId);

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={`Actions for ${account.name}`} size="icon-sm" variant="ghost" />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setEditing(true)}>
            <PencilIcon aria-hidden="true" />
            Edit
          </MenuItem>
          <MenuItem onClick={() => setConfirmingClose(true)} variant="destructive">
            <LockIcon aria-hidden="true" />
            Close account
          </MenuItem>
        </MenuPopup>
      </Menu>
      <EditAccountDialog
        account={account}
        onOpenChange={setEditing}
        open={editing}
        tenantId={tenantId}
      />
      <AlertDialog onOpenChange={setConfirmingClose} open={confirmingClose}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Close {account.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              A closed account stays readable but can't be edited. Accounts are never deleted, and
              closing can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>Cancel</AlertDialogClose>
            <Button
              loading={closeAccount.isPending}
              onClick={() =>
                closeAccount.mutate(account.id, {
                  onSuccess: () => {
                    toastManager.add({ title: "Account closed", type: "success" });
                    setConfirmingClose(false);
                  },
                  onError: () =>
                    toastManager.add({ title: "Couldn't close the account", type: "error" }),
                })
              }
              variant="destructive"
            >
              Close account
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
