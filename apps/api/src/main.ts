import { Logger } from "nestjs-pino";

import { StandardSchemaValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";

import { AppModule } from "./app.module.js";
import type { Env } from "./config/env.schema.js";
import { createCrash, installCrashHandlers } from "./logger/crash.js";
import { setupSwagger } from "./swagger.js";

const crash = createCrash();
installCrashHandlers(crash);

async function bootstrap() {
  // abortOnError: false makes a failed startup throw, so it is logged below instead of printed raw.
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    abortOnError: false,
    logger: false,
  });

  app.useLogger(app.get(Logger)); // flushes the buffered startup logs through pino
  app.enableShutdownHooks(); // SIGTERM/SIGINT run onModuleDestroy etc. and close the server cleanly

  app.useGlobalPipes(new StandardSchemaValidationPipe());
  setupSwagger(app);

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  await app.listen(config.get("PORT", { infer: true }));
}

try {
  await bootstrap();
} catch (error) {
  crash("Application failed to start", error);
}
