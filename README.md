# CodeLens 🔍

> **A Distributed, Self-Correcting Codebase Intelligence Engine**  
> Built with React, TypeScript, Node.js, PostgreSQL (`pgvector`), Redis (`BullMQ`), and an Agentic Reflexion Loop.

### 🌐 Live Demo
* **Frontend (React + TypeScript on Vercel):** [https://codelens-two-lyart.vercel.app](https://codelens-two-lyart.vercel.app)
* **Backend API & Worker (Render + Neon PostgreSQL + Upstash Redis):** `https://codelens-engine-rwmm.onrender.com`  
*(Render's free backend sleeps after 15 min of inactivity, so the first API request may show `● Waking up...` for ~30–50s before flipping to `● Live`.)*

---

## 🏗️ System Architecture

CodeLens is designed as a **decoupled full-stack, event-driven system** capable of ingesting git repositories asynchronously and delivering citation-backed code Q&A with relevance thresholding and adversarial grounding verification.

```text
                  [ React + TypeScript UI (Vercel) ]
                                  │
                 ┌────────────────┴────────────────┐
   (POST /index) │                                 │ (POST /ask)
                 ▼                                 ▼
    [ Express API (Producer) ]            [ Hybrid Retrieval Engine ]
                 │                                 │
       (Pushes Job into Queue)                     │ 1. Vector Search (384-d HNSW)
                 ▼                                 │ 2. PostgreSQL Full-Text (GIN)
        [ REDIS (BullMQ) ]                         │ 3. Reciprocal Rank Fusion (RRF)
                 │                                 │ 4. Relevance Cutoff + Repo Scope
       (Pulls Job Asynchronously)                  ▼
                 ▼                        [ Scoped Code Chunks ]
   [ Ingestion Worker (Consumer) ]                 │
     • Shallow Git Clone / Pull                    ▼
     • Polyglot AST Parsing (TS + Tree-sitter)  [ AGENTIC REFLEXION LOOP ]
     • Local MiniLM Embeddings (384-d)             │
     • Real-Time Progress via Redis                ├──► [ Writer Agent ] (Plain-English Markdown)
                 │                                 │        │
                 ▼                                 │        ▼
      [ PostgreSQL + pgvector ]                    └──► [ Critic Agent ]
        (HNSW + GIN Indexes)                              │
                                                          ├── PASS ──► [ Redis Cache → Client ]
                                                          └── FAIL ──► [ Self-Correction ]
                                                                         (Bounded max retries: 2)
```

---

## ⚡ Core Engineering Highlights

### 1. Decoupled React + TypeScript Frontend (Vercel)
* **Workspace UI:** Built with React 19, TypeScript, and Vite (`frontend/`) featuring a 2-column sidebar + Q&A thread workspace, live `/health` status indicator, `react-markdown` formatting, copyable answers, and collapsible code citation cards.
* **Cross-Origin API Integration:** Express configures `CORS` (`CORS_ORIGIN`) and `trust proxy` so the Vercel frontend communicates cleanly with the Render API while preserving per-visitor rate limiting.

### 2. Asynchronous Ingestion with Redis & BullMQ (Producer-Consumer Pattern)
* **The Problem:** Indexing repositories takes time and can cause HTTP gateway timeouts (`504`) while blocking the Node.js event loop.
* **The Solution:** The API server pushes an `index-repo` job to **Redis** and immediately returns an HTTP `202 Accepted` with a `jobId` in **< 15ms**.
* **Decoupled Workers:** A BullMQ background worker pulls jobs, enforces repo size limits (`150` files max on the hosted demo), runs `git pull` on re-index, records real commit SHAs, and updates progress (`cloning` → `listing` → `embedding` → `done`).

### 3. Repository Scoping & Commit Snapshot Pinning
* **Per-Repository Filtering:** Search queries are scoped to a user-selected repository via foreign key filtering (`cm.repository_id = selected_id`), preventing cross-repo result leakage.
* **HEAD Snapshot Pinning:** Queries only target chunks from the **most recent commit snapshot**, preventing duplicate results across re-indexing runs.
* **Automated Verification:** Verified via automated integration tests (`npm run test:isolation`).

### 4. Confidence Thresholding & Agentic Reflexion Loop
* **Relevance Threshold & Graceful Abstention:** Before calling the LLM, chunks below `Meaning >= 0.12` and `Keyword >= 0.03` are filtered out. When no relevant code exists, CodeLens answers the user's question honestly (`draftNoMatchAnswer`) with **0 misleading citations** and skips the Critic loop.
* **Actor-Critic Reflexion:** When evidence is found, a **Writer Agent** drafts plain-English answers strictly from retrieved chunks (truncated safely within Groq's token-per-minute budget), and an adversarial **Critic Agent** verifies paths, symbols, and line ranges. If the second attempt still fails verification, the UI flags it with a `Critic FAIL` pill and refuses to cache it in Redis.

### 5. Hybrid Polyglot AST Parsing (TypeScript + Tree-sitter WASM)
* Uses the official **TypeScript Compiler API** (`ts.createSourceFile`) for TypeScript/JavaScript/TSX, and **Tree-sitter via WebAssembly** (`web-tree-sitter`) for Python, Go, Java, Rust, and C/C++.
* Extracts top-level functions, classes, and methods across 6 languages (plus Express routes in TS/JS, `@decorator` handlers in Python, and docs/scripts like `README.md`/`.sh`/`.yml`/`Dockerfile` as module chunks) with **exact line spans** and zero C++ build dependencies.

### 6. Reciprocal Rank Fusion (RRF) for Hybrid Retrieval
* **The Problem:** Naively combining vector similarity scores (0.0–1.0) with PostgreSQL `ts_rank` scores (0.0–0.06) in a weighted sum causes the keyword signal to degrade vector precision.
* **The Solution:** Top-50 vector matches (HNSW) and top-50 OR-based keyword matches (GIN) are independently ranked, then fused using RRF with asymmetric *k*-weighting (*k*=20 for dense, *k*=120 for sparse). Keywords **boost** exact identifier matches without overruling semantic meaning.

### 7. Verified Redis Query Caching & Rate Limiting
* Verified answers are cached in Redis with a 1-hour TTL so repeat queries return in < 2ms. Only Critic-verified answers are stored.
* Public API routes (`/ask` and `/index`) are protected by a Redis-backed fixed-window rate limiter (`INCR` + `EXPIRE`) with `trust proxy` support.

### 8. Local-First Zero-Cost Embeddings
* Uses `@xenova/transformers` running `Xenova/all-MiniLM-L6-v2` directly on the host machine.
* Generates 384-dimensional dense vectors locally on-device with **zero external embedding API costs**.

---

## 📊 Empirical Evaluation & Benchmark (Ablation Study)

Evaluated across an 8-query starter benchmark dataset spanning conceptual, exact-name, and mixed queries, measuring **Recall@K**, **Mean Reciprocal Rank (MRR)**, and **Latency**:

| Search Strategy | Recall@1 (%) | Recall@5 (%) | MRR | Avg Latency |
|---|---|---|---|---|
| **Keyword-Only (PostgreSQL FTS)** | 25.0% | 75.0% | 0.385 | 20 ms |
| **Vector-Only (all-MiniLM-L6-v2)** | 62.5% | 100% | 0.781 | 33 ms |
| **CodeLens Hybrid (RRF)** | **75.0%** | **100%** | **0.844** | **~7–20 ms** |

> **Key Finding:** Reciprocal Rank Fusion (RRF) with asymmetric weighting outperforms both individual strategies on exact-name and mixed queries while preserving vector search's semantic recall. (`npm run eval` directly evaluates your live `searchChunks()` engine.)

---

## 🚀 Quickstart

### Option 1: One-Click Docker Compose
```bash
# 1. Clone repository
git clone https://github.com/adityayadav000/CODELENS.git
cd CODELENS

# 2. Add your Groq API key in .env
echo "GROQ_API_KEY=your_key_here" > .env

# 3. Launch all microservices (API, Worker, Postgres, Redis)
docker compose up -d --build
```
Open `http://localhost:3000` in your browser.

---

### Option 2: Local Development Setup (Full Stack)

#### Prerequisites
* Node.js v22+
* Docker Desktop (for Postgres & Redis)

```bash
# 1. Install backend & frontend dependencies
npm ci
npm --prefix frontend ci

# 2. Start PostgreSQL & Redis
docker compose up -d postgres redis

# 3. Terminal 1: Start API Server
npm start

# 4. Terminal 2: Start Background Worker (or set START_WORKER=true in .env)
npm run worker

# 5. Terminal 3: Start React + Vite Frontend (proxies API calls to :3000)
npm --prefix frontend run dev
```
Open `http://localhost:5173` in your browser.

---

## 🧪 Automated Testing & Verification

```bash
# Strict TypeScript compilation check (Backend & Frontend)
npm run typecheck
npm --prefix frontend run build

# Run unit tests (strict assertions across 6 languages, routes, decorators, and scripts)
npm test

# Run repository isolation integration test
npm run test:isolation

# Run empirical retrieval benchmark (MRR & Recall@K)
npm run eval
```

---

## 🛠️ Tech Stack

* **Frontend:** React 19, TypeScript, Vite, `react-markdown` (deployed on **Vercel**)
* **Runtime & Backend:** Node.js (v22), TypeScript (Strict Mode), Express.js
* **Distributed Queue & Rate Limiting:** BullMQ + Redis 7 (`ioredis`)
* **Query Cache:** Redis (1-hour TTL, Critic-verified answers only)
* **Database & Vector Store:** PostgreSQL 16 + `pgvector` (HNSW Cosine Index) + Full-Text Search (GIN Index)
* **Code Parsing:** TypeScript Compiler AST (`ts.createSourceFile`) + Tree-sitter WebAssembly (`web-tree-sitter` for Python, Go, Java, Rust, C++)
* **Local Embeddings:** `@xenova/transformers` (`all-MiniLM-L6-v2`, 384 dimensions)
* **Retrieval Fusion:** Reciprocal Rank Fusion (RRF) with asymmetric *k*-weighting
* **Inference LLM:** Groq API (`openai/gpt-oss-20b`)
* **Infrastructure & Cloud:** Vercel (Frontend), Render (CI-gated API/Worker), Neon Serverless PostgreSQL, Upstash Redis, Docker Compose, GitHub Actions CI, Kubernetes manifests, Terraform (local Docker provider)

---

## ⚠️ Current Scope & Known Limitations
* **Single-Pass Top-5 Retrieval:** Each `/ask` query retrieves up to 5 RRF-ranked chunks in one shot; deep multi-file call chains across large repositories may require re-querying specific symbols.
* **Same-Model Critic:** Both Writer and Critic currently use `openai/gpt-oss-20b` on Groq.
* **Small Benchmark Dataset:** The `npm run eval` ablation uses an 8-query starter dataset (the table above reflects baseline runs prior to the `OR`-based FTS update; re-run `npm run eval` against your local DB for updated metrics).
* **Hosted Demo Guardrails:** The public Render demo enforces Redis rate limiting and a `150`-file cap per repository to stay within free-tier RAM and API limits.
* **Deployment vs Local IaC:** Live demo runs on Vercel + Render + Neon + Upstash; `k8s/` and `terraform/` are included for local Docker Desktop orchestration and IaC practice.