// Clone a repo and store code chunks + embeddings in Postgres
import 'dotenv/config';
import process from 'node:process';
import path from 'node:path';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sql } from './db.js';
import { getEmbedding } from './embed.js';
import { chunkSourceFile } from './chunkFile.js';
import type { IngestJobProgress } from './queue.js';

// execFile uses callbacks; promisify lets us use await
const execFileAsync = promisify(execFile);

// Skip very large files (memory / embedding cost)
const MAX_FILE_BYTES = 200_000;
const MAX_FILES_PER_REPO = 150;
// Only these extensions are treated as source code
const CODE_EXT = new Set([
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs',
  '.py',
  '.go',
  '.java',
  '.rs',
  '.cpp', '.cc', '.cxx', '.c', '.hpp', '.h',
   '.md', '.sh', '.yml', '.yaml', '.json', '.toml',
]);

const SKIP_FILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

export type ProgressCallback = (progress: IngestJobProgress) => Promise<void> | void;

/** ".../is-plain-obj.git" → "is-plain-obj" */
// this updated part  will prevent same name collisions
function repoNameFromUrl(url: string): { owner: string; name: string; folder: string } {
  const cleaned = url.replace(/\.git$/, '').replace(/\/$/, '');
  const parts = cleaned.split('/');
  const name = parts[parts.length - 1] || 'repo';
  const owner = parts[parts.length - 2] || 'owner';
  return { owner, name, folder: `${owner}_${name}` };
}

/**
 * Build a stable positive id from the URL so ON CONFLICT works.
 * Uses 7 hex chars so the number fits Postgres INTEGER safely.
 */
function githubIdFromUrl(url: string): number {
  const hex = createHash('sha256').update(url).digest('hex').slice(0, 7);
  return parseInt(hex, 16);
}

/**
 * Walk a folder tree and return full paths of code files.
 * Skips node_modules, .git, dist, build, coverage.
 */
async function listCodeFiles(dir: string): Promise<string[]> {
  const out: string[] = [];

  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (err) {
      console.error('Cannot read dir:', current, err);
      return;
    }

    for (const entry of entries) {
      const full = path.join(current, entry.name);

      if (entry.isDirectory()) {
        if (
          entry.name === 'node_modules' ||
          entry.name === '.git' ||
          entry.name === 'dist' ||
          entry.name === 'build' ||
          entry.name === 'coverage'
        ) {
          continue; // do not enter these folders
        }
        await walk(full);
            } else if (entry.isFile()) {
        if (SKIP_FILES.has(entry.name)) {
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (CODE_EXT.has(ext) || entry.name === 'Dockerfile') {
          out.push(full);
        }
      }
    }
  }

  await walk(dir);
  return out;
}

export async function ingestRepoFromUrl(
  repoUrl: string,
  onProgress?: ProgressCallback,
): Promise<{ filesIndexed: number; chunksIndexed: number }> {
  // Fail fast if DB URL missing
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is missing. Add it to .env');
  }

    const { owner, name, folder } = repoNameFromUrl(repoUrl);
  const localRoot = path.join(process.cwd(), 'local-repos', folder);
  console.log('Repo URL:', repoUrl);
  console.log('Local path:', localRoot);
  // 0. Check repo size via GitHub API BEFORE running git clone
  const MAX_REPO_KB = 15_000; // ~15 MB cap
  try {
    const metaRes = await fetch(`https://api.github.com/repos/${owner}/${name}`, {
      headers: { 'User-Agent': 'CodeLens-Indexer' },
    });
    if (metaRes.status === 404) {
      throw new Error(`Repository "${owner}/${name}" not found (or is private).`);
    }
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { size?: number };
      if (typeof meta.size === 'number' && meta.size > MAX_REPO_KB) {
        throw new Error(
          `Repository is ${Math.round(meta.size / 1024)} MB, exceeding the 15 MB limit for this hosted demo.`,
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && (err.message.includes('not found') || err.message.includes('limit'))) {
      throw err;
    }
    console.warn('GitHub pre-check skipped:', err);
  }
  // 1. Report Progress: Starting Clone
  await onProgress?.({
    stage: 'cloning',
    percent: 10,
    message: `Cloning repository ${name}...`,
  });

  // ----- Clone only if folder does not exist -----
  let exists = true;
  try {
    await stat(localRoot);
  } catch {
    exists = false;
  }

  if (!exists) {
    await mkdir(path.join(process.cwd(), 'local-repos'), { recursive: true });
    console.log('Cloning (shallow)...');
    try {
      await execFileAsync('git', ['clone', '--depth', '1', repoUrl, localRoot], {
        windowsHide: true,
      });
    } catch (err) {
      console.error('git clone failed. Is git installed and on PATH?');
      throw err;
    }
    } else {
    console.log('Folder already exists — pulling latest changes...');
    try {
      await execFileAsync('git', ['pull', '--ff-only'], {
        cwd: localRoot,
        windowsHide: true,
      });
    } catch (err) {
      console.warn('git pull failed, using existing clone:', err);
    }
  }  // now it will see new pushed changes on github repo instead of seeing the old folder on disk and skip cloning
  

// Get REAL git commit SHA and message
  let realSha = `sha-${Date.now()}`;
  let realMessage = `Indexed ${owner}/${name}`;
  try {
    const { stdout: shaOut } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: localRoot });
    realSha = shaOut.trim();
    const { stdout: msgOut } = await execFileAsync('git', ['log', '-1', '--pretty=%B'], { cwd: localRoot });
    realMessage = msgOut.trim().split('\n')[0] || realMessage;
  } catch (err) {
    console.warn('Could not read real git commit metadata, using fallback:', err);
  }
// ----- Discover source files -----
  const files = await listCodeFiles(localRoot);
  console.log('Code files found:', files.length);

  if (files.length > MAX_FILES_PER_REPO) {
    throw new Error(
      `Repository has ${files.length} files, which exceeds the ${MAX_FILES_PER_REPO}-file limit for this hosted demo.`,
    );
  }

  // 2. Report Progress: Files Discovered
  await onProgress?.({
    stage: 'listing',
    percent: 25,
    message: `Discovered ${files.length} code files to index.`,
    total: files.length,
  });

  if (files.length === 0) {
    console.log('No matching source files. Nothing to index.');
    return { filesIndexed: 0, chunksIndexed: 0 };
  }

  // ----- repositories row (upsert by github_repo_id) -----
  const githubRepoId = githubIdFromUrl(repoUrl);

  const [repo] = await sql`
    INSERT INTO repositories (
      github_repo_id,
      full_name,
      clone_url,
      default_branch,
      status
    ) VALUES (
      ${githubRepoId},
      ${`${owner}/${name}`},
      ${repoUrl},
      ${'main'},
      ${'READY'}
    )
    ON CONFLICT (github_repo_id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      clone_url = EXCLUDED.clone_url,
      updated_at = now()
    RETURNING id, full_name
  `;

  if (!repo) {
    throw new Error('Failed to insert repository');
  }
  // ----- commits row = one indexed snapshot -----
   const [commit] = await sql`
    INSERT INTO commits (
      repository_id,
      sha,
      message,
      committed_at,
      indexed_at
    ) VALUES (
      ${repo.id},
      ${realSha},
      ${realMessage},
      now(),
      now()
    )
    ON CONFLICT (repository_id, sha) DO UPDATE SET
      message = EXCLUDED.message,
      indexed_at = now()
    RETURNING id, sha
  `;
  
  if (!commit) {
    throw new Error('Failed to insert commit');
  }

  

  let fileIndex = 0;
  let totalChunks = 0;

  // ----- Each file → chunk → embed → code_chunks -----
  for (const fullPath of files) {
    fileIndex++;
    const rel = path.relative(localRoot, fullPath).split(path.sep).join('/');
    const fileStat = await stat(fullPath);

    if (fileStat.size > MAX_FILE_BYTES) {
      console.log('Skip (too big):', rel);
      continue;
    }

    // 3. Report Progress: Embedding
    const percent = Math.round(25 + (fileIndex / files.length) * 65);
    await onProgress?.({
      stage: 'embedding',
      percent,
      message: `Embedding ${rel} (${fileIndex}/${files.length})`,
      current: fileIndex,
      total: files.length,
    });

    const content = await readFile(fullPath, 'utf8');
    const pieces = await chunkSourceFile(content,rel);// Passes filename so TSX/JSX parses properly!

    for (const piece of pieces) {
      totalChunks++;
      const contentHash = createHash('sha256')
        .update(piece.content)
        .digest('hex');

      const embedding = await getEmbedding(piece.content);
      const embeddingLiteral = `[${embedding.join(',')}]`;

      await sql`
        INSERT INTO code_chunks (
          commit_id,
          path,
          symbol_name,
          kind,
          start_line,
          end_line,
          content,
          content_hash,
          embedding
        ) VALUES (
          ${commit.id},
          ${rel},
          ${piece.symbol_name},
          ${piece.kind},
          ${piece.start_line},
          ${piece.end_line},
          ${piece.content},
          
          ${contentHash},
          ${embeddingLiteral}::vector
        )
        ON CONFLICT (commit_id, path, kind, start_line, end_line) DO UPDATE SET
          content = EXCLUDED.content,
          content_hash = EXCLUDED.content_hash,
          symbol_name = EXCLUDED.symbol_name,
          embedding = EXCLUDED.embedding
      `;
    }
  }

  // 4. Report Progress: Done!
  await onProgress?.({
    stage: 'done',
    percent: 100,
    message: `Done! Indexed ${files.length} files (${totalChunks} chunks).`,
    total: files.length,
  });

  console.log(`Done. Indexed ${files.length} files and ${totalChunks} chunks.`);
  return { filesIndexed: files.length, chunksIndexed: totalChunks };
}

// Run from terminal only: npx tsx src/ingest-repo.ts <url>
const isCli = process.argv[1] && process.argv[1].includes('ingest-repo');

if (isCli) {
  const url =
    process.argv[2] ||
    'https://github.com/sindresorhus/is-plain-obj.git';

  ingestRepoFromUrl(url, (p) => {
    console.log(`[Progress ${p.percent}%] ${p.message}`);
  })
    .then((result) => {
      console.log('Result:', result);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    })
    .finally(async () => {
      await sql.end();
    });
}