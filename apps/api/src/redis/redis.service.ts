import { Redis } from "ioredis";

import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import type { Env } from "@/config/env.schema.js";

/** The one Redis connection of the API (sessions today), closed on shutdown. */
@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;

  constructor(configService: ConfigService<Env, true>) {
    this.client = new Redis(configService.get("REDIS_URL", { infer: true }));
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit();
  }
}
