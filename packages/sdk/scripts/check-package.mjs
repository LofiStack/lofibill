// Proves the packed SDK installs and type-checks outside the monorepo. `npm install` needs the
// registry. Run after `pnpm build`.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sdk = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "lofibill-sdk-"));

const consumer = `import { createLofibillClient, LofibillApiError } from "@lofibill/sdk";

export async function checkout(apiKey: string, checkoutKey: string, email: string) {
  const lofibill = createLofibillClient({ apiKey, baseUrl: "https://api.example.com" });
  const { data: plans } = await lofibill.plans.list();
  const plan = plans[0];
  if (!plan) throw new Error("no plan");

  const customer = await lofibill.customers
    .create({ name: "Ada Lovelace", email, currency: plan.currency })
    .catch(async (error) => {
      if (!(error instanceof LofibillApiError) || error.status !== 409) throw error;
      const { data } = await lofibill.customers.list({ email });
      if (!data[0]) throw error;
      return data[0];
    });

  return lofibill.subscriptions.create(
    { customer_id: customer.id, plan_id: plan.id },
    { idempotencyKey: checkoutKey }
  );
}

export function withoutKey(lofibill: ReturnType<typeof createLofibillClient>) {
  // @ts-expect-error an idempotency key is required (and the types aren't \`any\`)
  return lofibill.subscriptions.create({ customer_id: "a", plan_id: "b" });
}
`;

const run = (command, args, cwd = dir) => execFileSync(command, args, { cwd, stdio: "inherit" });
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

try {
  run("pnpm", ["pack", "--pack-destination", dir], sdk);
  const tarball = readdirSync(dir).find((file) => file.endsWith(".tgz"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", `./${tarball}`, "typescript"]);

  const installed = join(dir, "node_modules/@lofibill/sdk");
  const files = readdirSync(installed, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(installed.length + 1));
  console.log("packed files:", files.sort().join(", "));
  for (const file of files) {
    assert(/^(dist\/.*\.(js|d\.ts)|package\.json|README\.md)$/.test(file), `unexpected ${file}`);
    if (!file.startsWith("dist/")) continue;
    const content = readFileSync(join(installed, file), "utf8");
    assert(!content.includes("@lofibill/contract"), `${file} imports @lofibill/contract`);
    assert(!content.includes("PERMISSIONS"), `${file} contains staff schemas`);
  }
  const { dependencies } = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
  assert(Object.keys(dependencies).join() === "zod", "zod must be the only dependency");

  writeFileSync(
    join(dir, "import.js"),
    `import { createLofibillClient } from "@lofibill/sdk";
if (typeof createLofibillClient !== "function") throw new Error("no createLofibillClient");`
  );
  run("node", ["import.js"]);

  writeFileSync(join(dir, "consumer.ts"), consumer);
  // skipLibCheck stays off: with it, an import the .d.ts can't resolve would quietly become `any`.
  run("npx", ["tsc", "--strict", "--noEmit", "--module", "nodenext", "consumer.ts"]);
  console.log("check:package passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
