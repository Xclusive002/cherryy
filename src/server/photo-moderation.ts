import type { ModerationStatus } from './db/schema'

export interface ModerationProvider {
  review(image: Uint8Array): Promise<ModerationStatus>
}

export class ManualQueueModerationProvider implements ModerationProvider {
  async review(image: Uint8Array): Promise<ModerationStatus> {
    void image
    return 'pending'
  }
}

export class ExternalModerationProviderStub implements ModerationProvider {
  async review(image: Uint8Array): Promise<ModerationStatus> {
    void image
    throw new Error('External photo moderation is not configured.')
  }
}

export function createModerationProvider(): ModerationProvider {
  return new ManualQueueModerationProvider()
}
