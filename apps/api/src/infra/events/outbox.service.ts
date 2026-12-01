import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { currentTraceparent } from '../tracing/tracing.js';

export interface OutboxEventInput {
  aggregateType: string;
  aggregateId?: string;
  type: string;
  payload: unknown;
}

@Injectable()
export class OutboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  async write(tx: Prisma.TransactionClient, event: OutboxEventInput): Promise<void> {
    await tx.outboxEvent.create({
      data: {
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        type: event.type,
        payload: event.payload as object,
        traceparent: currentTraceparent(),
        // Ngoài request (job nền) không có ngữ cảnh CLS: để null, đã có eventId làm mã riêng của event.
        requestId: this.cls.isActive() ? this.cls.getId() : null,
      },
    });
  }
}
