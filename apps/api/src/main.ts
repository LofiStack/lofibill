import { Logger } from "nestjs-pino";

import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";

import { AppModule } from "./app.module.js";
import type { Env } from "./config/env.schema.js";
import { configureApp } from "./configure-app.js";
import { createCrash, installCrashHandlers } from "./logger/crash.js";
import { setupSwagger } from "./swagger.js";

const crash = createCrash();
installCrashHandlers(crash);

async function bootstrap() {
  // abortOnError: false makes a failed startup throw, so it is logged below instead of printed raw.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    abortOnError: false,
    logger: false,
  });

  app.useLogger(app.get(Logger)); // flushes the buffered startup logs through pino
  app.enableShutdownHooks(); // SIGTERM/SIGINT run onModuleDestroy etc. and close the server cleanly

  configureApp(app);
  setupSwagger(app);

  const configService = app.get<ConfigService<Env, true>>(ConfigService);
  await app.listen(configService.get("PORT", { infer: true }));
}

try {
  await bootstrap();
} catch (error) {
  crash("Application failed to start", error);
}
