import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/api/server";
import { AuthProvider } from "@/providers/auth-provider";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ToastProvider } from "@/components/ui/toast";

// Reads the session cookie on every request, so the route can't be prerendered. Blocking here is
// intended: the visitor is redirected before any page is sent, with nothing to flash.
export const instant = false;

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  if (!user) redirect("/");

  return (
    <AuthProvider user={user}>
      <ToastProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset>
            <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
              <SidebarTrigger />
              <div className="ms-auto">
                <ThemeToggle />
              </div>
            </header>
            {children}
          </SidebarInset>
        </SidebarProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
