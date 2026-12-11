/** TCP relay in front of the e2e PostgreSQL: `cut()` makes the database really unreachable for the app. */
import { createServer, connect, type Server, type Socket } from "node:net";

export interface PgProxy {
  /** The database URL rewritten to go through the relay. */
  readonly url: string;
  /** Bytes the app has sent to PostgreSQL so far (any query, including throttle buckets). */
  readonly bytesToDatabase: () => number;
  /** Drops every open connection and refuses new ones (ECONNREFUSED), like a database host going away. */
  readonly cut: () => Promise<void>;
}

export async function startPgProxy(databaseUrl: string): Promise<PgProxy> {
  const target = new URL(databaseUrl);
  const sockets = new Set<Socket>();
  let sent = 0;
  const server: Server = createServer((client) => {
    const upstream = connect(Number(target.port || "5432"), target.hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.on("close", () => sockets.delete(socket));
    }
    client.on("data", (chunk: Buffer) => {
      sent += chunk.length;
    });
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("proxy has no port");
  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String(address.port);
  return {
    url: url.toString(),
    bytesToDatabase: () => sent,
    cut: async () => {
      const closed = new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      for (const socket of sockets) socket.destroy();
      await closed;
    },
  };
}
