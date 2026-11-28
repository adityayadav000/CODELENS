import { Queue } from 'bullmq';
import 'dotenv/config';
import { Redis } from 'ioredis';

// 1. Connection factory for Redis (supports cloud rediss:// or local host/port)
export function createRedisClient(): Redis {
  const client = process.env.REDIS_URL
    ? new Redis(process.env.REDIS_URL, {
        maxRetriesPerRequest: null,
        tls: { rejectUnauthorized: false },
      })
    : new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
        maxRetriesPerRequest: null,
      });

  client.on('error', function onClientError(err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && (err as { code: string }).code === 'ECONNRESET') {
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('⚠️ [Redis Connection Notice]', msg);
  });

  return client;
}

export const redisConnection = createRedisClient();

export const INGEST_QUEUE_NAME = 'repo-ingestion';

// 2. TypeScript interface for Job Input Data
export interface IngestJobData {
  repoUrl: string;
}

// 3. TypeScript interface for Live Progress Updates
export interface IngestJobProgress {
  stage: 'cloning' | 'listing' | 'embedding' | 'done';
  percent: number;
  message: string;
  current?: number;
  total?: number;
}

// 4. The shared BullMQ Queue instance with its own dedicated client
export const ingestQueue = new Queue<IngestJobData>(INGEST_QUEUE_NAME, {
  connection: createRedisClient(),
});