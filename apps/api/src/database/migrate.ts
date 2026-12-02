import { Migrator } from "kysely/migration";

import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

import { AppConfigModule } from "@/config/config.module.js";

import { DatabaseModule } from "./database.module.js";
import { DatabaseService } from "./database.service.js";
import { migrationProvider } from "./migrations/index.js";

/** Just enough of the app to read the validated config and get a database connection. */
@Module({ imports: [AppConfigModule, DatabaseModule] })
class MigrateModule {}

/** `up` applies every pending migration, `down` reverts the last one. Usage: `node dist/database/migrate.js [up|down]`. */
async function main(direction: string) {
  if (direction !== "up" && direction !== "down") {
    throw new Error(`Unknown direction "${direction}", expected "up" or "down"`);
  }

  const app = await NestFactory.createApplicationContext(MigrateModule, {
    logger: ["error", "warn"],
  });
  try {
    const { kysely: db } = app.get(DatabaseService);
    const migrator = new Migrator({ db, provider: migrationProvider });
    const { error, results = [] } =
      direction === "up" ? await migrator.migrateToLatest() : await migrator.migrateDown();

    for (const result of results) {
      console.log(`${result.direction} ${result.migrationName}: ${result.status}`);
    }
    if (results.length === 0 && !error) console.log("Nothing to do");
    if (error) throw error;
  } finally {
    await app.close();
  }
}

try {
  await main(process.argv[2] ?? "up");
} catch (error) {
  console.error("Migration failed", error);
  process.exitCode = 1;
}
