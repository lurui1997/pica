import type { WireProtocol } from '../src/types/pica';
import type { PrefixChangeCause } from './prefix';
import type { FidelityLedger } from './fidelity';
import type { UsageSource } from './usageTap';
import type { UpstreamErrorClass } from './errorClass';

export interface FailoverAttempt {
  providerId: string;
  modelSlug: string;
  errorClass?: UpstreamErrorClass;
  status?: number;
  cooldownSec?: number;
  summary: string;
  outcome: 'success' | 'failover' | 'skipped' | 'returned_error';
}

export interface CacheAffinityTrace {
  prefixHash: string;
  rawPrefixHash?: string;
  status: 'hit' | 'miss' | 'first';
  pinReason?: string;
  changeCause: PrefixChangeCause;
}

export interface RequestTrace {
  id: string;
  timestamp: string;
  sourceProtocol: WireProtocol;
  targetProtocol: WireProtocol;
  model: string;
  providerId: string;
  routingDecision: string;
  failoverChain: FailoverAttempt[];
  fidelity: FidelityLedger;
  cacheAffinity: CacheAffinityTrace;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    usageSource: UsageSource;
    costUsd: number;
    cacheSavingsUsd: number;
  };
  maskedCount: number;
}

const MAX_TRACES = 200;
const traces: RequestTrace[] = [];

export function recordTrace(trace: RequestTrace): void {
  traces.unshift(trace);
  if (traces.length > MAX_TRACES) traces.length = MAX_TRACES;
}

export function listTraces(): RequestTrace[] {
  return traces.slice();
}

export function clearTraces(): void {
  traces.length = 0;
}

export function createTraceId(): string {
  return `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
