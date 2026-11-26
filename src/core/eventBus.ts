import type { DormEvent, DormEventType, EventSource } from '../types/dormos';

export type DormEventListener = (event: DormEvent) => void;

export const MAX_EVENT_DEPTH = 4;
const MAX_HISTORY_SIZE = 40;

let eventCounter = 0;

function createId(prefix: string): string {
  eventCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${eventCounter}`;
}

export interface EmitEventOptions<TPayload = Record<string, unknown>> {
  type: DormEventType;
  source: EventSource;
  simMinutes: number;
  payload?: TPayload;
  correlationId?: string;
  depth?: number;
}

export class DormEventBus {
  private listeners = new Map<DormEventType | '*', Set<DormEventListener>>();
  private history: DormEvent[] = [];

  subscribe(type: DormEventType | '*', listener: DormEventListener): () => void {
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set<DormEventListener>();
      this.listeners.set(type, bucket);
    }
    bucket.add(listener);
    return () => {
      bucket?.delete(listener);
    };
  }

  emit<TPayload = Record<string, unknown>>(
    options: EmitEventOptions<TPayload>,
  ): DormEvent<TPayload> | null {
    const depth = options.depth ?? 0;
    if (depth > MAX_EVENT_DEPTH) {
      return null;
    }

    const event: DormEvent<TPayload> = {
      id: createId('evt'),
      type: options.type,
      timestamp: Date.now(),
      simMinutes: options.simMinutes,
      source: options.source,
      correlationId: options.correlationId ?? createId('corr'),
      depth,
      payload: (options.payload ?? {}) as TPayload,
    };

    this.history.unshift(event as DormEvent);
    if (this.history.length > MAX_HISTORY_SIZE) {
      this.history.length = MAX_HISTORY_SIZE;
    }

    const typedListeners = this.listeners.get(event.type);
    if (typedListeners) {
      typedListeners.forEach((listener) => listener(event as DormEvent));
    }

    const wildcardListeners = this.listeners.get('*');
    if (wildcardListeners) {
      wildcardListeners.forEach((listener) => listener(event as DormEvent));
    }

    return event;
  }

  getHistory(): readonly DormEvent[] {
    return this.history;
  }
}
