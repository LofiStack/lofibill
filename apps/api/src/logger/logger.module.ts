import { randomUUID } from "node:crypto";
import { LoggerModule } from "nestjs-pino";

import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "../config/env.schema.js";
import { buildPinoOptions } from "./pino-options.js";

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        pinoHttp: buildPinoOptions({
          NODE_ENV: config.get("NODE_ENV", { infer: true }),
          LOG_LEVEL: config.get("LOG_LEVEL", { infer: true }),
          genId: randomUUID,
        }),
      }),
    }),
  ],
})
export class AppLoggerModule {}
