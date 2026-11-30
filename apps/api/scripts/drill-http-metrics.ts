// Fixture mô phỏng 3 vai trò (api | realtime | worker) bằng MetricsService THẬT, adapter DB/Redis giả.
// Dùng để kiểm stack giám sát production cục bộ (ops/monitoring/compose.prod-drill.yml). Dữ liệu là mô phỏng.
// Chạy: pnpm --filter api exec tsx scripts/drill-http-metrics.ts <api|realtime|worker> <port>
import { EventEmitter } from 'node:events';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../src/config/env.schema.js';
import { MetricsService } from '../src/infra/metrics/metrics.service.js';
import type { PrismaService } from '../src/infra/prisma/prisma.service.js';
import type { RedisProvider } from '../src/infra/redis/redis.module.js';

const [role = 'api', portArg = '4001'] = process.argv.slice(2);
const metrics = new MetricsService(
  {
    aiUsage: { aggregate: async () => ({ _sum: { costUsd: 0 } }) },
    $queryRaw: async () => [],
  } as unknown as PrismaService,
  { isUp: true, ping: async () => 'PONG' } as unknown as RedisProvider,
  new ConfigService({ AI_DAILY_BUDGET_USD: 10 }) as ConfigService<Env, true>,
);
const port = await metrics.listen(Number(portArg));
console.log(`SYNTHETIC ${role} metrics fixture on ${port}`);

const routes = [
  '/api/v1/servers/:serverId',
  '/api/v1/channels/:channelId/messages',
  '/api/v1/auth/login',
];
function fakeRequest(route: string, status: number, delayMs: number): void {
  const req = { method: 'GET', baseUrl: '', route: { path: route } } as unknown as Request;
  const res = Object.assign(new EventEmitter(), { statusCode: status }) as unknown as Response;
  metrics.middleware(req, res, () => undefined);
  setTimeout(() => res.emit('finish'), delayMs);
}
let open = 0;
const timer = setInterval(() => {
  if (role === 'api') {
    for (let i = 0; i < 20; i++) {
      const status = i === 0 ? 500 : i % 7 === 0 ? 404 : 200;
      fakeRequest(routes[i % routes.length]!, status, i % 5 === 0 ? 700 : 30);
    }
  } else if (role === 'realtime') {
    for (let i = 0; i < 3; i++) {
      metrics.socketOpened();
      open++;
    }
    if (open > 8) {
      metrics.socketClosed();
      open--;
    }
  } else {
    metrics.outboxPending.set(2);
    metrics.outboxLagSeconds.set(0.4);
    metrics.outboxDead.set(0);
    metrics.consumerLag.set(0);
    metrics.attachmentJobs.inc({ outcome: 'ready' });
  }
}, 3_000);
const close = () => {
  clearInterval(timer);
  void metrics.onModuleDestroy();
};
process.once('SIGINT', close);
process.once('SIGTERM', close);
