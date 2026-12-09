import { PasswordHasher } from "@nestjs/authentication";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";

import { AppConfigModule } from "@/config/config.module.js";
import type { Env } from "@/config/env.schema.js";
import { DatabaseModule } from "@/database/database.module.js";
import { DatabaseService } from "@/database/database.service.js";

import { assertSeedCredentialsAreSafe, seedSuperAdmin } from "./seed-superadmin.js";

/** Just enough of the app to read the validated config and get a database connection. */
@Module({ imports: [AppConfigModule, DatabaseModule] })
class SeedModule {}

/** Creates the SuperAdmin from the `SEED_SUPERADMIN_*` env variables. Usage: `node dist/database/seed/seed.js`. */
async function main() {
  const app = await NestFactory.createApplicationContext(SeedModule, {
    logger: ["error", "warn"],
  });
  try {
    const configService = app.get<ConfigService<Env, true>>(ConfigService);
    const env = {
      NODE_ENV: configService.get("NODE_ENV", { infer: true }),
      SEED_SUPERADMIN_NAME: configService.get("SEED_SUPERADMIN_NAME", { infer: true }),
      SEED_SUPERADMIN_EMAIL: configService.get("SEED_SUPERADMIN_EMAIL", { infer: true }),
      SEED_SUPERADMIN_PASSWORD: configService.get("SEED_SUPERADMIN_PASSWORD", { infer: true }),
    };
    assertSeedCredentialsAreSafe(env);

    const result = await seedSuperAdmin(app.get(DatabaseService).kysely, {
      name: env.SEED_SUPERADMIN_NAME,
      email: env.SEED_SUPERADMIN_EMAIL,
      passwordHash: await new PasswordHasher().hash(env.SEED_SUPERADMIN_PASSWORD),
    });
    console.log(
      result === "created"
        ? `Created SuperAdmin ${env.SEED_SUPERADMIN_EMAIL}`
        : "A SuperAdmin already exists, nothing to do"
    );
  } finally {
    await app.close();
  }
}

try {
  await main();
} catch (error) {
  console.error("Seeding failed", error);
  process.exitCode = 1;
}
