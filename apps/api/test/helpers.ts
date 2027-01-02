import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { loadConfig } from "@regula/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import type { ChatServices } from "../src/chat/ask";

export const PASSWORD = "test-password-1";

async function withClient<T>(
  url: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Starts the API on a free port against a new, migrated database that only
 * this test file uses. The database in DATABASE_URL is never written to.
 */
export async function startApi(
  env: Record<string, string> = {},
  services?: ChatServices,
) {
  const adminUrl = loadConfig().databaseUrl;
  const name = `regula_test_${randomBytes(6).toString("hex")}`;
  const testUrl = new URL(adminUrl);
  testUrl.pathname = `/${name}`;
  const databaseUrl = testUrl.toString();

  await withClient(adminUrl, (c) => c.query(`CREATE DATABASE ${name}`));
  const dropDatabase = () =>
    withClient(adminUrl, (c) => c.query(`DROP DATABASE ${name} WITH (FORCE)`));

  try {
    await withClient(databaseUrl, async (client) => {
      await client.query("CREATE EXTENSION IF NOT EXISTS vector");
      await migrate(drizzle(client), {
        migrationsFolder: resolve(__dirname, "../drizzle"),
      });
    });

    Object.assign(process.env, {
      LOG_LEVEL: "silent",
      ...env,
      DATABASE_URL: databaseUrl,
    });
    // Imported here because the app reads its configuration when it loads
    const { createServer } = await import("../src/server");
    const { closeDb } = await import("../src/db");

    const server = createServer(services);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    async function request(
      method: string,
      path: string,
      options: { body?: unknown; cookie?: string } = {},
    ) {
      const res = await fetch(base + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(options.cookie && { Cookie: options.cookie }),
        },
        body:
          options.body === undefined
            ? undefined
            : typeof options.body === "string"
              ? options.body
              : JSON.stringify(options.body),
      });
      const setCookie = res.headers.get("set-cookie");
      return {
        status: res.status,
        body: (await res.json()) as any,
        headers: res.headers,
        setCookie,
        cookie: setCookie?.split(";")[0],
      };
    }

    return {
      base,
      request,
      query: (sql: string, params?: unknown[]) =>
        withClient(databaseUrl, (c) => c.query(sql, params)),
      /** Registers a user and returns its session cookie. */
      async register(email: string): Promise<string> {
        const res = await request("POST", "/auth/register", {
          body: { email, password: PASSWORD },
        });
        if (res.status !== 201 || !res.cookie) {
          throw new Error(`Register failed: ${res.status}`);
        }
        return res.cookie;
      },
      async stop() {
        server.closeAllConnections();
        await new Promise((done) => server.close(done));
        await closeDb();
        await dropDatabase();
      },
    };
  } catch (error) {
    await dropDatabase();
    throw error;
  }
}

export type TestApi = Awaited<ReturnType<typeof startApi>>;
