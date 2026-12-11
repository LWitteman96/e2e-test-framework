import { RedisClient } from "bun";

/**
 * Bun's RedisClient stops working for good once reconnecting has timed out
 * (after about 10 seconds), and connect() doesn't revive it. Only a new client
 * does.
 */
export function createRedis(url: string) {
  let client = new RedisClient(url);

  return {
    connect: () => client.connect(),
    close: () => client.close(),
    async send(command: string, args: string[]) {
      const used = client;
      try {
        return await used.send(command, args);
      } catch (error) {
        if (!used.connected && used === client) {
          used.close();
          client = new RedisClient(url);
        }
        throw error;
      }
    },
  };
}
