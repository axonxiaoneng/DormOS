import type { DormEvent, DormEventType, EventSource } from '../types/dormos';

export type DormEventListener = (event: DormEvent) => void;

export interface EventListenerError {
  eventId: string;
  eventType: DormEventType;
  timestamp: number;
  error: unknown;
}

export const MAX_EVENT_DEPTH = 4;
const MAX_HISTORY_SIZE = 40;
const MAX_LISTENER_ERRORS = 40;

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
  private listenerErrors: EventListenerError[] = [];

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

  private invokeListenerSafely(listener: DormEventListener, event: DormEvent): void {
    try {
      listener(event);
    } catch (error) {
      // AUD-001 constraint: isolate single listener errors without aborting siblings or recursively dispatching events
      this.listenerErrors.unshift({
        eventId: event.id,
        eventType: event.type,
        timestamp: event.timestamp,
        error,
      });
      if (this.listenerErrors.length > MAX_LISTENER_ERRORS) {
        this.listenerErrors.length = MAX_LISTENER_ERRORS;
      }
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error(
          `[DormEventBus] Listener failed for ${event.type} (${event.id}):`,
          error,
        );
      }
    }
  }

  /**
   * Publishes an already-constructed DormEvent from the unified event pipeline.
   * Enforces MAX_EVENT_DEPTH guard and isolates individual subscriber exceptions.
   */
  publish<TPayload = Record<string, unknown>>(
    event: DormEvent<TPayload>,
  ): DormEvent<TPayload> | null {
    if (event.depth > MAX_EVENT_DEPTH) {
      return null;
    }

    this.history.unshift(event as DormEvent);
    if (this.history.length > MAX_HISTORY_SIZE) {
      this.history.length = MAX_HISTORY_SIZE;
    }

    const typedListeners = this.listeners.get(event.type);
    if (typedListeners) {
      // Snapshot listener set so subscribe/unsubscribe during broadcast never skips siblings
      for (const listener of Array.from(typedListeners)) {
        this.invokeListenerSafely(listener, event as DormEvent);
      }
    }

    const wildcardListeners = this.listeners.get('*');
    if (wildcardListeners) {
      for (const listener of Array.from(wildcardListeners)) {
        this.invokeListenerSafely(listener, event as DormEvent);
      }
    }

    return event;
  }

  /**
   * Backwards-compatible helper for external callers/tests.
   * Delegates directly to publish() so depth guard & error isolation remain single-source.
   */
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

    return this.publish(event);
  }

  getHistory(): readonly DormEvent[] {
    return this.history;
  }

  clearHistory(): void {
    this.history = [];
  }

  getListenerErrors(): readonly EventListenerError[] {
    return this.listenerErrors;
  }

  clearListenerErrors(): void {
    this.listenerErrors = [];
  }
}
