import type { ConnectorCapability, ConnectorInfo, ConnectorStatus } from '@ai-os/shared';

export interface ConnectorContext {
  /** Decrypted credential, when one has been stored. */
  secret: string | null;
}

/**
 * A connector adapter. The office only ever talks to this interface, so
 * swapping a mock provider for live OAuth changes nothing above it.
 */
export interface ConnectorAdapter {
  id: string;
  info: Omit<ConnectorInfo, 'status' | 'health'>;
  /** Resolve status from whether a credential is present and valid-looking. */
  status(ctx: ConnectorContext): ConnectorStatus;
  /** Invoke a capability. Mutating capabilities must already be approved. */
  call(
    capability: string,
    params: Record<string, unknown>,
    ctx: ConnectorContext,
  ): Promise<unknown>;
}

export function cap(
  id: string,
  en: string,
  ar: string,
  opts: { tokenFree?: boolean; mutating?: boolean } = {},
): ConnectorCapability {
  return {
    id,
    name: { en, ar },
    tokenFree: opts.tokenFree ?? true,
    mutating: opts.mutating ?? false,
  };
}
