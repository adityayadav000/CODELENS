import express from 'express';
import process from 'node:process';
import { searchChunks } from './search.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { critiqueAnswer } from './critic.js';
import { draftAnswerFromEvidence, draftNoMatchAnswer } from './answer.js';
import { ingestRepoFromUrl } from './ingest-repo.js';
import { ingestQueue } from './queue.js';
import { sql } from './db.js';
import { createRedisClient } from './queue.js';

// Dedicated Redis client for fast in-memory caching
const redisCache = createRedisClient();



const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Serve the simple UI from /public
app.use(express.static(path.join(__dirname, '..', 'public')));

// Allow cross-origin requests from our Vercel React frontend (CORS)
app.use(function allowCors(req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', process.env.CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

app.use(express.json());
function createRateLimiter(name: string, maxRequests: number, windowSeconds: number) {
  return async function rateLimitMiddleware(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) {
    try {
      const ip = req.ip || 'unknown';
      const key = `ratelimit:${name}:${ip}`;

      const count = await redisCache.incr(key);
      if (count === 1) {
        await redisCache.expire(key, windowSeconds);
      }

      if (count > maxRequests) {
        res.status(429).json({
          error: `Too many requests (limit: ${maxRequests} per ${Math.round(windowSeconds / 60)} min). Try again later.`,
        });
        return;
      }
    } catch (err) {
      console.warn(`Rate limiter [${name}] skipped:`, err);
    }
    next();
  };
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// Return all indexed repositories and their chunk counts
app.get('/repos', async (_req, res) => {
  try {
    const repos = await sql`
         SELECT
      r.id,
      r.full_name,
      r.clone_url,
      r.updated_at,
      (
        SELECT count(c.id) 
        FROM code_chunks c
        JOIN commits cm ON c.commit_id = cm.id
        WHERE cm.repository_id = r.id
        AND cm.id = (
          SELECT id FROM commits 
          WHERE repository_id = r.id 
          ORDER BY created_at DESC 
          LIMIT 1
        )
      ) AS chunk_count
    FROM repositories r
    ORDER BY r.updated_at DESC
    `;
    res.json({ ok: true, repositories: repos });
  } catch (err) {
    console.error('Failed to list repos:', err);
    res.status(500).json({ error: 'Failed to retrieve repositories' });
  }
});

app.post('/ask',createRateLimiter('ask', 25, 3600), async (req, res) => {
  try {
       const question = req.body?.question;
    const repoId = req.body?.repoId ? String(req.body.repoId) : undefined; // <--- READ REPO ID

    if (typeof question !== 'string' || question.trim() === '') {
      res.status(400).json({
        error: 'Send JSON: { "question": "your question" }',
      });
      return;
    }
     // 1. Check Redis Cache first!
    const cacheKey = `cache:ask:${repoId || 'all'}:${question.trim().toLowerCase()}`;
    try {
      const cached = await redisCache.get(cacheKey);
      if (cached) {
        console.log(`⚡ [Cache Hit] Returning instant answer from Redis for: "${question.trim()}"`);
        res.json({ ...JSON.parse(cached), cached: true });
        return;
      }
    } catch (cacheErr) {
      console.warn('Cache read failed, falling back to search:', cacheErr);
    }
    // Pass repoId to searchChunks so it only searches that repo!
    const rows = await searchChunks(question.trim(), repoId);

        // Drop irrelevant matches (e.g. 0.05-0.07 noise when a topic doesn't exist in the repo)
    const relevantRows = rows.filter(function isRelevant(row) {
      return Number(row.meaning_score) >= 0.12 || Number(row.keyword_score) >= 0.03;
    });

    if (relevantRows.length === 0) {
      res.json({
        question,
        answer: await draftNoMatchAnswer(question.trim()),
        citations: [],
        critic: { pass: true, notes: 'Abstained cleanly — no evidence met the minimum relevance threshold.' },
        attempts: 0,
        history: [],
        cached: false,
      });
      return;
    }

    

    const citations = relevantRows.map((row) => ({
      repo_name: row.repo_name,
      path: row.path,
      start_line: row.start_line,
      end_line: row.end_line,
      kind: row.kind,
      meaning_score: row.meaning_score,
      keyword_score: row.keyword_score,
      preview: row.content_preview,
    }));

     const evidenceChunks = relevantRows.map((row) => ({
      path: String(row.path),
      start_line: Number(row.start_line),
      end_line: Number(row.end_line),
      content_preview: String(row.content ?? row.content_preview ?? '').slice(0, 1200),
    }));

    // ===== AGENTIC REFLEXION LOOP =====
    const MAX_ATTEMPTS = 2;
    let attempts = 0;
    let answer = '';
    let critic = { pass: false, notes: 'Critic did not run' };
    const history: Array<{ attempt: number; answer: string; critic: typeof critic }> = [];

    while (attempts < MAX_ATTEMPTS) {
      attempts++;
      console.log(`\n🤖 [Agent Loop] Starting Attempt ${attempts} of ${MAX_ATTEMPTS}...`);

      // On attempt 2+, pass the previous draft and critic notes for self-correction!
      const previousDraft = attempts > 1 ? answer : undefined;
      const criticFeedback = attempts > 1 ? critic.notes : undefined;

      try {
        answer = await draftAnswerFromEvidence(
          question.trim(),
          evidenceChunks,
          previousDraft,
          criticFeedback
        );
      } catch (err) {
        console.error(`Draft attempt ${attempts} failed:`, err);
                answer =
          previousDraft ||
          (relevantRows.length === 0
            ? 'I could not find relevant code for this question.'
            : 'LLM drafting unavailable.');
        break;
      }

      // Critic verifies the draft against evidence
      try {
        critic = await critiqueAnswer(question.trim(), answer, evidenceChunks);
      } catch (err) {
        console.error(`Critic attempt ${attempts} failed:`, err);
        critic = {
          pass: false,
          notes: 'Critic failed: ' + (err instanceof Error ? err.message : String(err)),
        };
      }

      history.push({ attempt: attempts, answer, critic });

      // If the Critic verifies the answer, we break early! (Success)
      if (critic.pass) {
        console.log(`✅ [Agent Loop] Verified successfully on attempt ${attempts}!`);
        break;
      } else {
        console.warn(`⚠️ [Agent Loop] Critic rejected attempt ${attempts}. Reason: ${critic.notes}`);
      }
    }

        console.log(`Sending verified response to client (Completed in ${attempts} attempts).`);
    const responsePayload = {
      question,
      answer,
      citations,
      critic,
      attempts,
      history,
      cached: false,
    };

        // 2. ONLY cache verified answers (never cache critic rejections or hallucinations!)
    if (critic.pass) {
      try {
        await redisCache.set(cacheKey, JSON.stringify(responsePayload), 'EX', 3600);
        console.log(`💾 [Cache Stored] Saved verified answer to Redis for: "${question.trim()}"`);
      } catch (cacheErr) {
        console.warn('Failed to save to Redis cache:', cacheErr);
      }
    } else {
      console.warn(`⚠️ [Cache Skipped] Did not cache unverified answer for: "${question.trim()}"`);
    }

    res.json(responsePayload);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong while answering.' });
  }
});

// 1. PRODUCER: Queue a new repo ingestion job
app.post('/index',createRateLimiter('index', 5, 3600), async (req, res) => {
  try {
       const rawUrl = req.body?.url;
    let validUrl: URL;
    try {
      validUrl = new URL(String(rawUrl));
      if (validUrl.hostname !== 'github.com') {
        throw new Error('Only github.com is supported');
      }
    } catch {
      res.status(400).json({
        error: 'Invalid URL. Must be a valid "https://github.com/owner/repo" URL.',
      });
      return;
    }
    const url = validUrl.toString();

       // Push job to Redis queue (fail fast after 10s if Redis is unreachable)
    const job = await Promise.race([
      ingestQueue.add('index-repo', { repoUrl: url.trim() }),
      new Promise<never>(function onTimeout(_resolve, reject) {
        setTimeout(function rejectTimeout() {
          reject(new Error('Redis queue timed out after 10s. Check REDIS_URL in Render.'));
        }, 10000);
      }),
    ]);
    console.log(`📥 [API] Enqueued job ${job.id} for ${url.trim()}`);

    // Return 202 Accepted immediately
    res.status(202).json({
      ok: true,
      message: 'Indexing job enqueued successfully.',
      jobId: job.id,
    });
  } catch (err) {
    console.error('Failed to queue job:', err);
    res.status(500).json({ error: 'Failed to queue ingestion job' });
  }
});

// 2. CONSUMER STATUS: Polled by UI for live progress
app.get('/index/status/:jobId', async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await ingestQueue.getJob(jobId);

    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const state = await job.getState(); // 'waiting' | 'active' | 'completed' | 'failed'

    res.json({
      id: job.id,
      state,
      progress: job.progress || { percent: 0, message: 'Waiting in queue...' },
      result: job.returnvalue,
      failedReason: job.failedReason,
    });
  } catch (err) {
    console.error('Failed to get job status:', err);
    res.status(500).json({ error: 'Failed to retrieve job status' });
  }
});

app.listen(PORT, '0.0.0.0', function onServerListen() {
  console.log(`CodeLens API running on http://localhost:${PORT}`);
  if (process.env.START_WORKER === 'true' || process.env.NODE_ENV === 'production') {
    console.log('🔄 [Server] Auto-starting BullMQ Background Worker in same process...');
    import('./worker.js').catch(function onWorkerError(err) {
      console.error('❌ Failed to start BullMQ Worker:', err);
    });
  }
});