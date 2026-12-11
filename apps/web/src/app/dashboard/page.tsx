import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dashboard",
};

export default function DashboardPage() {
  return (
    <main className="flex-1 p-4">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">Dashboard</h1>
    </main>
  );
}
