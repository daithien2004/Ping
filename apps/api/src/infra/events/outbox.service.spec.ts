import { describe, expect, it, vi } from 'vitest';
import { OutboxService } from './outbox.service.js';

const make = (cls: { isActive: () => boolean; getId: () => string }) => {
  const create = vi.fn().mockResolvedValue(undefined);
  const service = new OutboxService({} as never, cls as never);
  const tx = { outboxEvent: { create } } as never;
  return { service, tx, create };
};

describe('OutboxService requestId', () => {
  it('stores the current request id so API and worker logs share one id', async () => {
    const { service, tx, create } = make({ isActive: () => true, getId: () => 'req-1' });
    await service.write(tx, { aggregateType: 'message', type: 'message.created', payload: {} });
    expect(create.mock.calls[0]![0].data.requestId).toBe('req-1');
  });

  it('stores null outside a request (background job)', async () => {
    const { service, tx, create } = make({
      isActive: () => false,
      getId: () => {
        throw new Error('no cls context');
      },
    });
    await service.write(tx, { aggregateType: 'message', type: 'message.created', payload: {} });
    expect(create.mock.calls[0]![0].data.requestId).toBeNull();
  });
});
