/**
 * Port allocation (ADR 008): the engine hands each job its ports, so two jobs never share one (two
 * lab lanes once clashed on 8741). A port is free when handed out and stays reserved until the job
 * that holds it ends.
 */
import { createServer } from "node:net";

export interface PortPool {
  /** A port that was free on 127.0.0.1 a moment ago and that no other job holds. */
  allocate(): Promise<number>;
  release(port: number): void;
}

export function portPool(): PortPool {
  const held = new Set<number>();
  return {
    async allocate() {
      for (;;) {
        const port = await freePort();
        if (held.has(port)) continue;
        held.add(port);
        return port;
      }
    },
    release: (port) => {
      held.delete(port);
    },
  };
}

/** Asks the OS for an unused port by binding port 0, then lets it go. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    // With two @types/node versions installed, Server loses its EventEmitter methods at type level.
    (server as unknown as { once(event: "error", listener: (e: Error) => void): void }).once(
      "error",
      reject,
    );
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("no port was assigned"))));
    });
  });
}
