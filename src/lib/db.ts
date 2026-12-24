import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function datasourceUrl(): string {
  const url = process.env.DATABASE_URL ?? "";
  const hasLimit = /[?&]connection_limit=/.test(url);
  const hasTimeout = /[?&]pool_timeout=/.test(url);
  const sep = url.includes("?") ? "&" : "?";
  let out = url;
  if (!hasLimit) out += `${sep}connection_limit=20`;
  if (!hasTimeout) out += `${hasLimit ? "&" : sep}pool_timeout=30`;
  return out;
}

const RETRYABLE_CODES = new Set(["P1001", "P1017", "P2024"]);

function isRetryableDbError(error: unknown): boolean {
  const prismaError = error as { code?: string; message?: string };
  const code = prismaError.code;
  const message = prismaError.message ?? String(error);
  return (
    (typeof code === "string" && RETRYABLE_CODES.has(code)) ||
    /Can't reach database server/i.test(message) ||
    /P2024|connection pool/i.test(message)
  );
}

const basePrisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: datasourceUrl() } },
  });

// Reuse one client across hot reloads so dev does not exhaust Neon connections.
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = basePrisma;

/** Prisma client that automatically retries read/write queries up to 2 times
 * with a 2000ms backoff when Neon free-tier cold starts (P1001), idle connection
 * resets (P1017), or the connection pool times out (P2024). Both run-evals and live
 * serverless routes share this client so neither is stranded by a database cold start. */
export const prisma = (basePrisma.$extends({
  query: {
    $allModels: {
      $allOperations: async ({ args, query }) => {
        let lastError: unknown;
        for (let attempt = 0; attempt <= 2; attempt++) {
          try {
            return await query(args);
          } catch (error) {
            lastError = error;
            if (!isRetryableDbError(error) || attempt === 2) throw error;
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        throw lastError;
      },
    },
  },
}) as unknown) as PrismaClient;
