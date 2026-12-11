"use client";

import { KeyRoundIcon, MoreHorizontalIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import type { TenantResponse } from "@lofibill/contract/staff";

import { RenameTenantDialog } from "@/components/tenant/rename-tenant-dialog";
import { RotateApiKeysDialog } from "@/components/tenant/rotate-api-keys-dialog";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";

type OpenDialog = "rename" | "rotate" | null;

export function TenantRowActions({ tenant }: { tenant: TenantResponse }) {
  const [dialog, setDialog] = useState<OpenDialog>(null);

  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button aria-label={`Actions for ${tenant.name}`} size="icon-sm" variant="ghost" />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setDialog("rename")}>
            <PencilIcon aria-hidden="true" />
            Rename
          </MenuItem>
          <MenuItem onClick={() => setDialog("rotate")}>
            <KeyRoundIcon aria-hidden="true" />
            Regenerate API keys
          </MenuItem>
        </MenuPopup>
      </Menu>
      <RenameTenantDialog
        onOpenChange={(open) => setDialog(open ? "rename" : null)}
        open={dialog === "rename"}
        tenant={tenant}
      />
      <RotateApiKeysDialog
        onOpenChange={(open) => setDialog(open ? "rotate" : null)}
        open={dialog === "rotate"}
        tenant={tenant}
      />
    </>
  );
}
