# CodeLens 🔍

> **A Distributed, Self-Correcting Codebase Intelligence Engine**  
> Built with Node.js, TypeScript, PostgreSQL (`pgvector`), Redis (`BullMQ`), and an Agentic Reflexion Loop.

### 🌐 Live Demo
**Try CodeLens Live:** [https://codelens-engine-rwmm.onrender.com](https://codelens-engine-rwmm.onrender.com)  
*(Deployed on Render + Neon Serverless PostgreSQL + Upstash Redis. Free tier sleeps after 15 min of inactivity, so first load may take ~30–50s to wake up.)*

---

## 🏗️ System Architecture

CodeLens is designed as a **distributed, event-driven multi-service system** capable of ingesting large git repositories asynchronously and delivering citation-backed code Q&A with adversarial grounding verification.

```text
                           [ Client (Browser UI) ]
                                      │
                   ┌──────────────────┴──────────────────┐
     (POST /index) │                                     │ (POST /ask)
                   ▼                                     ▼
      [ Express API (Producer) ]               [ Hybrid Retrieval Engine ]
                   │                                     │
         (Pushes Job into Queue)                         │ 1. Vector Search (384-d Cosine)
                   ▼                                     │ 2. PostgreSQL Full-Text (GIN)
          [ REDIS (BullMQ) ]                             │ 3. Reciprocal Rank Fusion (RRF)
                   │                                     │ 4. Repository Scoping (HEAD)
         (Pulls Job Asynchronously)                      ▼
                   ▼                             [ Scoped Code Chunks ]
     [ Ingestion Worker (Consumer) ]                     │
       • Shallow Git Clone                               ▼
       • TypeScript Compiler AST Parsing        [ AGENTIC REFLEXION LOOP ]
       • Local MiniLM Embeddings (384-d)                 │
       • Real-Time Progress via Redis                    ├──► [ Writer Agent ] (Drafts answer)
                   │                                     │        │
                   ▼                                     │        ▼
        [ PostgreSQL + pgvector ]                        └──► [ Critic Agent ]
          (HNSW + GIN Indexes)                                    │
                                                                  ├── PASS ──► [ Redis Cache → Client ]
                                                                  └── FAIL ──► [ Self-Correction ]
                                                                                 (Bounded max retries: 2)
```

---

## ⚡ Core Engineering Highlights

### 1. Asynchronous Ingestion with Redis & BullMQ (Producer-Consumer Pattern)
* **The Problem:** Indexing repositories with hundreds of files takes minutes. Doing this in a synchronous HTTP request causes gateway timeouts (`504`) and blocks the Node.js event loop.
* **The Solution:** The API server pushes an `index-repo` job to **Redis** and immediately returns an HTTP `202 Accepted` with a `jobId` in **< 15ms**.
* **Decoupled Workers:** A dedicated BullMQ background worker pulls jobs, tracks concurrency (`concurrency: 2`), and updates real-time progress percentages (`cloning` → `listing` → `embedding` → `done`).

### 2. Repository Scoping & Commit Snapshot Pinning
* **Per-Repository Filtering:** Search queries are scoped to a user-selected repository via foreign key filtering (`cm.repository_id = selected_id`), preventing cross-repo result leakage.
* **HEAD Snapshot Pinning:** Queries only target chunks from the **most recent commit snapshot**, preventing duplicate results across re-indexing runs.
* **Automated Verification:** Verified via automated integration tests (`npm run test:isolation`).

### 3. Agentic Reflexion Loop (Adversarial Verification)
* **Actor-Critic Architecture:** A specialized **Writer Agent** drafts answers strictly from retrieved evidence, while an adversarial **Critic Agent** inspects file paths, function symbols, and line ranges.
* **Reflexion (Self-Correction):** If the Critic detects a factual mismatch or unsupported claim, it generates targeted critique notes. The Writer autonomously digests the critique and rewrites the answer before the user ever sees it.

 ### 4. Hybrid Polyglot AST Parsing (TypeScript + Tree-sitter WASM)
* Replaces naive regex with a hybrid AST parsing architecture: uses the official **TypeScript Compiler API** (`ts.createSourceFile`) for TypeScript/JavaScript/TSX, and **Tree-sitter via WebAssembly** (`web-tree-sitter`) for Python, Go, Java, Rust, and C/C++.
* Extracts functions, classes, struct methods, and route definitions across 6 major programming languages with **exact token-level line spans**—with zero C++ compiler dependencies.

### 5. Reciprocal Rank Fusion (RRF) for Hybrid Retrieval
* **The Problem:** Naively combining vector similarity scores (0.0–1.0) with PostgreSQL `ts_rank` scores (0.0–0.06) in a weighted sum causes the keyword signal to degrade vector precision.
* **The Solution:** Both retrieval lists are independently ranked, then fused using RRF with asymmetric *k*-weighting (*k*=20 for dense, *k*=120 for sparse). Keywords can **boost** a good vector match but can never **overrule** one.

### 6. Verified Redis Query Caching
* Verified answers are cached in Redis with a 1-hour TTL.
* Repeated queries return in sub-millisecond in-memory lookups (< 2ms) without hitting PostgreSQL or the LLM. Only Critic-verified answers are stored.

### 7. Local-First Zero-Cost Embeddings
* Uses `@xenova/transformers` running `Xenova/all-MiniLM-L6-v2` directly on the host machine.
* Generates 384-dimensional dense vectors locally on-device with **zero external embedding API costs**.

---

## 📊 Empirical Evaluation & Benchmark (Ablation Study)

Evaluated across an 8-query benchmark dataset spanning conceptual, exact-name, and mixed queries, measuring **Recall@K**, **Mean Reciprocal Rank (MRR)**, and **Latency**:

| Search Strategy | Recall@1 (%) | Recall@5 (%) | MRR | Avg Latency |
|---|---|---|---|---|
| **Keyword-Only (PostgreSQL FTS)** | 25.0% | 75.0% | 0.385 | 20 ms |
| **Vector-Only (all-MiniLM-L6-v2)** | 62.5% | 100% | 0.781 | 33 ms |
| **CodeLens Hybrid (RRF)** | **75.0%** | **100%** | **0.844** | **~7–20 ms** |

> **Key Finding:** Reciprocal Rank Fusion (RRF) with asymmetric weighting outperforms both individual strategies. Pure keyword search fails on conceptual queries (e.g. *"how does authentication work"* → `loginUser`), while pure vector search misranks chunks with strong lexical overlap. RRF combines ordinal rankings from both signals, achieving **0.844 MRR** and **75% Recall@1**, matching vector retrieval speed while improving precision on exact-name and mixed queries.

---

## 🚀 Quickstart

### Option 1: One-Click Docker Compose (Production Setup)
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

### Option 2: Local Development Setup

#### Prerequisites
* Node.js v22+
* Docker Desktop (for Postgres & Redis)

```bash
# 1. Install dependencies
npm ci

# 2. Start PostgreSQL & Redis
docker compose up -d postgres redis

# 3. Terminal 1: Start API Server
npm start

# 4. Terminal 2: Start Background Worker
npm run worker
```

---

## 🧪 Automated Testing & Verification

```bash
# Strict TypeScript compilation check
npm run typecheck

# Run unit tests (AST chunking logic across 5 real-world patterns)
npm test

# Run repository isolation integration test
npm run test:isolation

# Run empirical retrieval benchmark (MRR & Recall@K)
npm run eval
```

---

## 🛠️ Tech Stack

* **Runtime & Language:** Node.js (v22), TypeScript (Strict Mode)
* **API Framework:** Express.js
* **Distributed Queue:** BullMQ + Redis 7
* **Query Cache:** Redis (1-hour TTL, verified answers only)
* **Database & Vector Store:** PostgreSQL 16 + `pgvector` (HNSW Cosine Index) + Full-Text Search (GIN Index)
* **Code Parsing:** TypeScript Compiler AST (`ts.createSourceFile`) + Tree-sitter WebAssembly (`web-tree-sitter` for Python, Go, Java, Rust, C++)
* **Local Embeddings:** `@xenova/transformers` (`all-MiniLM-L6-v2`, 384 dimensions)
* **Retrieval Fusion:** Reciprocal Rank Fusion (RRF) with asymmetric *k*-weighting
* **Inference LLM:** Groq API (`openai/gpt-oss-20b`)
* **Infrastructure:** Docker Compose, GitHub Actions CI/CD, Kubernetes manifests, Terraform IaC