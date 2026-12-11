"use client";

import { ChevronsUpDownIcon, KeyRoundIcon, LogOutIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useState } from "react";

import { useAuth, useSignOut } from "@/hooks/use-auth";

import { ChangePasswordDialog } from "@/components/auth/change-password-dialog";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export function UserMenu() {
  const user = useAuth();
  const { theme, setTheme } = useTheme();
  const signOut = useSignOut();
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <Menu>
          <MenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Avatar className="size-8">
              <AvatarFallback>{initials(user.name)}</AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-start text-sm leading-tight">
              <span className="truncate font-medium">{user.name}</span>
              <span className="text-muted-foreground truncate text-xs">{user.email}</span>
            </div>
            <ChevronsUpDownIcon aria-hidden="true" className="ms-auto" />
          </MenuTrigger>
          <MenuPopup align="end" side="top">
            <MenuGroup>
              <MenuGroupLabel>Theme</MenuGroupLabel>
              <MenuRadioGroup onValueChange={setTheme} value={theme ?? "system"}>
                <MenuRadioItem value="light">Light</MenuRadioItem>
                <MenuRadioItem value="dark">Dark</MenuRadioItem>
                <MenuRadioItem value="system">System</MenuRadioItem>
              </MenuRadioGroup>
            </MenuGroup>
            <MenuSeparator />
            <MenuItem onClick={() => setPasswordOpen(true)}>
              <KeyRoundIcon aria-hidden="true" />
              Change password
            </MenuItem>
            <MenuItem onClick={() => signOut.mutate()}>
              <LogOutIcon aria-hidden="true" />
              Sign out
            </MenuItem>
          </MenuPopup>
        </Menu>
        <ChangePasswordDialog onOpenChange={setPasswordOpen} open={passwordOpen} />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
