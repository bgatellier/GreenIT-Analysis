/**
 * Minimal WebDriver BiDi client, over a single WebSocket connection.
 *
 * Firefox exposes its BiDi server on the URL it prints at startup
 * ("WebDriver BiDi listening on ws://127.0.0.1:<port>"), and the session
 * endpoint is `<url>/session` — not the root of the port. Requires a runtime
 * with a global `WebSocket` (Bun, or Node >= 22).
 */

export interface BidiEvent {
  method: string;
  params: unknown;
}

export interface BidiEvaluateResult {
  type: 'success' | 'exception';
  realm: string;
  result?: {
    type: string;
    value?: unknown;
  };
}

interface PendingCommand {
  method: string;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export class BidiClient {
  private nextId = 0;
  private readonly pending = new Map<number, PendingCommand>();
  private eventHandler: ((event: BidiEvent) => void) | undefined;

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => this.onMessage(event));
    socket.addEventListener('close', () => this.onClose());
  }

  /** Connect to a BiDi session endpoint, e.g. `ws://127.0.0.1:9222/session`. */
  static async connect(url: string, timeoutMs = 10_000): Promise<BidiClient> {
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`BiDi WebSocket connection timeout: ${url}`));
      }, timeoutMs);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`BiDi WebSocket connection failed: ${url}`));
      }, { once: true });
    });
    return new BidiClient(socket);
  }

  /** Register a handler for unsolicited events (after `session.subscribe`). */
  onEvent(handler: (event: BidiEvent) => void): void {
    this.eventHandler = handler;
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`BiDi command timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    this.socket.close();
  }

  private onMessage(event: MessageEvent): void {
    let raw: unknown;
    try {
      raw = JSON.parse(String(event.data));
    } catch {
      return; // Not JSON: ignore.
    }
    if (!raw || typeof raw !== 'object') return;
    const message = raw as {
      id?: unknown;
      method?: unknown;
      params?: unknown;
      result?: unknown;
      error?: unknown;
    };

    if (typeof message.id === 'number') {
      const command = this.pending.get(message.id);
      if (!command) return;
      this.pending.delete(message.id);
      if (message.error) {
        // Firefox sometimes returns the error as a plain string.
        const detail = typeof message.error === 'string'
          ? message.error
          : ((message.error as { message?: string }).message ?? JSON.stringify(message.error));
        command.reject(new Error(`BiDi ${command.method} failed: ${detail}`));
      } else {
        command.resolve(message.result);
      }
      return;
    }
    if (typeof message.method === 'string') {
      this.eventHandler?.({ method: message.method, params: message.params });
    }
  }

  private onClose(): void {
    for (const command of this.pending.values()) {
      command.reject(new Error(`BiDi WebSocket closed during ${command.method}`));
    }
    this.pending.clear();
  }
}
