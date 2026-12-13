import { sql } from './db.js';
import { getEmbedding } from './embed.js';

export function buildKeywordTsQuery(question: string): string {
  const words = question
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(function keepWord(w) {
      return w.length >= 2;
    });
  return words.join(' | ');
}

export async function searchChunks(question: string, repoId?: string) {
  // 1. Convert question to a 384-dimensional vector
  const questionEmbedding = await getEmbedding(question);

  // 2. Build the repository filter and OR-based keyword query
  const repoFilter = repoId ? sql`cm.repository_id = ${repoId}` : sql`TRUE`;
  const orTerms = buildKeywordTsQuery(question);
  const tsQueryExpr = orTerms
    ? sql`to_tsquery('english', ${orTerms})`
    : sql`plainto_tsquery('english', ${question})`;

  // 3. Reciprocal Rank Fusion (RRF) using HNSW + GIN top-50 candidates
  const rows = await sql`
    WITH vector_ranked AS (
      SELECT
        c.id,
        ROW_NUMBER() OVER (
          ORDER BY (c.embedding <=> ${JSON.stringify(questionEmbedding)}::vector) ASC
        ) AS v_rank
      FROM code_chunks c
      JOIN commits cm ON c.commit_id = cm.id
      WHERE c.embedding IS NOT NULL
        AND ${repoFilter}
        AND cm.id = (
          SELECT id FROM commits
          WHERE repository_id = cm.repository_id
          ORDER BY created_at DESC
          LIMIT 1
        )
      ORDER BY (c.embedding <=> ${JSON.stringify(questionEmbedding)}::vector) ASC
      LIMIT 50
    ),

    keyword_ranked AS (
      SELECT
        c.id,
        ROW_NUMBER() OVER (
          ORDER BY ts_rank(
            coalesce(c.content_tsv, to_tsvector('english', c.content)),
            ${tsQueryExpr}
          ) DESC
        ) AS k_rank
      FROM code_chunks c
      JOIN commits cm ON c.commit_id = cm.id
      WHERE ${repoFilter}
        AND cm.id = (
          SELECT id FROM commits
          WHERE repository_id = cm.repository_id
          ORDER BY created_at DESC
          LIMIT 1
        )
        AND coalesce(c.content_tsv, to_tsvector('english', c.content)) @@ ${tsQueryExpr}
      LIMIT 50
    ),

    combined AS (
      SELECT
        coalesce(vr.id, kr.id) AS id,
        (coalesce(1.0 / (20 + vr.v_rank), 0) + coalesce(1.0 / (120 + kr.k_rank), 0)) AS rrf_score
      FROM vector_ranked vr
      FULL OUTER JOIN keyword_ranked kr ON vr.id = kr.id
    )

    SELECT
      c.path,
      c.symbol_name,
      c.kind,
      c.start_line,
      c.end_line,
      c.content,
      left(c.content, 300) AS content_preview,
      r.full_name AS repo_name,

      1 - (c.embedding <=> ${JSON.stringify(questionEmbedding)}::vector) AS meaning_score,
      coalesce(
        ts_rank(
          coalesce(c.content_tsv, to_tsvector('english', c.content)),
          ${tsQueryExpr}
        ), 0
      ) AS keyword_score

    FROM combined cb
    JOIN code_chunks c ON c.id = cb.id
    JOIN commits cm ON c.commit_id = cm.id
    JOIN repositories r ON cm.repository_id = r.id

    ORDER BY cb.rrf_score DESC
    LIMIT 5
  `;

  return rows;
}