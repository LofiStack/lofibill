import { Building2Icon, LayoutDashboardIcon, UsersIcon } from "lucide-react";

import { AppSidebarButton } from "@/components/layout/app-sidebar-button";
import { UserMenu } from "@/components/layout/user-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";

const navItems = [
  { title: "Dashboard", href: "/dashboard", icon: LayoutDashboardIcon, exact: true },
  { title: "Tenants", href: "/dashboard/tenants", icon: Building2Icon },
  { title: "Users", href: "/dashboard/users", icon: UsersIcon },
];

export function AppSidebar() {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="flex-row items-center">
        <div className="font-heading bg-muted inline-flex size-8 items-center justify-center rounded-lg font-semibold tracking-tight">
          LB
        </div>
        <div className="tracking-tight group-data-[collapsible=icon]:hidden">LofiBill</div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.href}>
                  <AppSidebarButton exact={item.exact} href={item.href} title={item.title}>
                    <item.icon aria-hidden="true" />
                    <span>{item.title}</span>
                  </AppSidebarButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
