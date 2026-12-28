import { Body, Controller, Get, HttpCode, Post, Query } from "@nestjs/common";
import { MAX_PUSH_BATCH, SyncDiscardRequest } from "@lumbung/shared";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../common/auth-user";
import { ZodPipe } from "../common/zod.pipe";
import { SyncService } from "./sync.service";

// Items are validated one by one in the service, so a single bad item cannot reject the whole batch.
const PushBody = z.object({
  deviceId: z.string().min(1).max(64),
  transactions: z.array(z.unknown()).min(1).max(MAX_PUSH_BATCH),
});
const PullQuery = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

@Controller("sync")
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Post("push")
  @HttpCode(200)
  async push(@CurrentUser() user: AuthUser, @Body(new ZodPipe(PushBody)) body: z.infer<typeof PushBody>) {
    return { results: await this.sync.push(user, body.deviceId, body.transactions) };
  }

  @Post("discard")
  @HttpCode(200)
  discard(@CurrentUser() user: AuthUser, @Body(new ZodPipe(SyncDiscardRequest)) body: SyncDiscardRequest) {
    return this.sync.discard(user, body.id, body.reason);
  }

  @Get("pull")
  pull(@CurrentUser() user: AuthUser, @Query(new ZodPipe(PullQuery)) q: z.infer<typeof PullQuery>) {
    return this.sync.pull(user, q.since, q.limit);
  }
}
