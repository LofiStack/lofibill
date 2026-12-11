import { Building2Icon, ReceiptTextIcon, SlidersHorizontalIcon } from "lucide-react";

import { ThemeToggle } from "@/components/layout/theme-toggle";

const highlights = [
  {
    icon: ReceiptTextIcon,
    title: "Plans and pricing",
    description: "Prices in any currency, billing cycles and trials.",
  },
  {
    icon: SlidersHorizontalIcon,
    title: "Entitlements",
    description: "Flags, quotas and capacities, granted plan by plan.",
  },
  {
    icon: Building2Icon,
    title: "Tenants and accounts",
    description: "Every customer and their API keys in one place.",
  },
];

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="font-heading inline-flex size-9 items-center justify-center rounded-lg bg-white/10 font-semibold tracking-tight ring-1 ring-white/15 ring-inset">
        LB
      </div>
      <span className="font-heading text-lg font-semibold tracking-tight">LofiBill</span>
    </div>
  );
}

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Brand panel: dark in both themes, so the form side is the one that follows the theme. */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-neutral-950 p-10 text-neutral-50 lg:flex">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-linear-to-br from-white/10 via-transparent to-transparent"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 [background-image:linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_at_30%_20%,black,transparent_70%)] [background-size:36px_36px] opacity-[0.07]"
        />

        <div className="relative">
          <BrandMark />
        </div>

        <div className="relative flex max-w-md flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h2 className="font-heading text-4xl leading-tight font-semibold tracking-tight text-balance">
              Billing that knows what each customer can do.
            </h2>
            <p className="text-base text-neutral-400">
              Set up pricing plans, decide what each one includes, and manage the tenants and
              accounts that use them.
            </p>
          </div>
          <ul className="flex flex-col gap-4">
            {highlights.map((item) => (
              <li className="flex items-start gap-3" key={item.title}>
                <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/8 ring-1 ring-white/10 ring-inset">
                  <item.icon aria-hidden="true" className="size-4" />
                </span>
                <div>
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-sm text-neutral-400">{item.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-neutral-500">Staff access only.</p>
      </aside>

      <div className="relative flex flex-col">
        <div className="absolute end-4 top-4">
          <ThemeToggle />
        </div>
        {children}
      </div>
    </div>
  );
}
