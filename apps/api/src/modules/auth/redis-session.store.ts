import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from "@nestjs/authentication";
import { Injectable } from "@nestjs/common";

import { RedisService } from "@/redis/redis.service.js";

/**
 * Redis drops a key a little after the session's absolute expiry. `SessionService` checks the expiry
 * itself, so the grace only keeps an expired session readable for a minute, and covers a small clock
 * difference between the API and Redis.
 */
const EXPIRY_GRACE_MS = 60_000;
const SESSION_PREFIX = "lofibill:session:";
const USER_SESSIONS_PREFIX = "lofibill:user-sessions:";

// Each is one atomic step. A session is a hash that expires on its own at the absolute expiry; a
// per-user set of session ids lets us list and revoke a user's sessions.
const TOUCH = `
local current = redis.call('HGET', KEYS[1], 'lastActiveAt')
if not current or tonumber(current) >= tonumber(ARGV[1]) then return 0 end
redis.call('HSET', KEYS[1], 'lastActiveAt', ARGV[1])
return 1`;
// The user's set key is built inside the script (not passed in KEYS): fine on one Redis, which is
// what we run. A Redis Cluster would need the key passed in, hashed to the same slot.
const DELETE = `
local userId = redis.call('HGET', KEYS[1], 'userId')
local deleted = redis.call('DEL', KEYS[1])
if userId and deleted > 0 then redis.call('SREM', ARGV[1] .. userId, ARGV[2]) end
return deleted`;

/** Staff sessions in Redis, so they survive a restart and are shared by every API instance. */
@Injectable()
export class RedisSessionStore implements SessionStore {
  constructor(
    private readonly redisService: RedisService,
    authenticationStorage: AuthenticationStorage
  ) {
    authenticationStorage.registerSource({ sessions: this });
  }

  async getSession(id: string): Promise<SessionRecord | undefined> {
    const fields = await this.redisService.client.hgetall(SESSION_PREFIX + id);
    return parse(id, fields);
  }

  async createSession(record: SessionRecord): Promise<void> {
    const key = SESSION_PREFIX + record.id;
    const userKey = USER_SESSIONS_PREFIX + record.userId;
    const expiresAt = record.expiresAt.getTime();
    const ttl = Math.max(expiresAt - Date.now(), 0) + EXPIRY_GRACE_MS;
    await this.redisService.client
      .multi()
      .hset(key, {
        userId: record.userId,
        createdAt: record.createdAt.getTime(),
        expiresAt,
        lastActiveAt: record.lastActiveAt.getTime(),
        data: JSON.stringify({ mfa: record.mfa, metadata: record.metadata }),
      })
      .pexpire(key, ttl)
      .sadd(userKey, record.id)
      // The set lives as long as the user's longest session: set it once, then only ever extend it.
      .pexpire(userKey, ttl, "NX")
      .pexpire(userKey, ttl, "GT")
      .exec();
  }

  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    await this.redisService.client.eval(TOUCH, 1, SESSION_PREFIX + id, lastActiveAt.getTime());
  }

  async deleteSession(id: string): Promise<boolean> {
    const deleted = await this.redisService.client.eval(
      DELETE,
      1,
      SESSION_PREFIX + id,
      USER_SESSIONS_PREFIX,
      id
    );
    return Number(deleted) > 0;
  }

  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    const userKey = USER_SESSIONS_PREFIX + userId;
    const ids = await this.redisService.client.smembers(userKey);
    if (ids.length === 0) return [];
    const pipeline = this.redisService.client.pipeline();
    for (const id of ids) pipeline.hgetall(SESSION_PREFIX + id);
    const results = (await pipeline.exec()) ?? [];
    const sessions: SessionRecord[] = [];
    const expired: string[] = [];
    results.forEach(([error, fields], index) => {
      const id = ids[index] as string;
      const session = error ? undefined : parse(id, fields as Record<string, string>);
      if (session) sessions.push(session);
      else expired.push(id);
    });
    // Sessions that expired on their own are still in the set: tidy it as we pass.
    if (expired.length > 0) await this.redisService.client.srem(userKey, ...expired);
    return sessions;
  }

  async deleteUserSessions(userId: string): Promise<void> {
    const userKey = USER_SESSIONS_PREFIX + userId;
    const ids = await this.redisService.client.smembers(userKey);
    const multi = this.redisService.client.multi();
    for (const id of ids) multi.del(SESSION_PREFIX + id);
    await multi.del(userKey).exec();
  }
}

function parse(id: string, fields: Record<string, string>): SessionRecord | undefined {
  if (!fields.userId) return undefined;
  const data = JSON.parse(fields.data ?? "{}") as Pick<SessionRecord, "mfa" | "metadata">;
  return {
    id,
    userId: fields.userId,
    createdAt: new Date(Number(fields.createdAt)),
    expiresAt: new Date(Number(fields.expiresAt)),
    lastActiveAt: new Date(Number(fields.lastActiveAt)),
    ...(data.mfa !== undefined && { mfa: data.mfa }),
    ...(data.metadata !== undefined && { metadata: data.metadata }),
  };
}
