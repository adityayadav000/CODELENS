import assert from 'node:assert/strict';
import { chunkSourceFile, type CodeChunkPiece } from './chunkFile.js';

function names(chunks: CodeChunkPiece[]): (string | null)[] {
  return chunks.map(function getName(c) {
    return c.symbol_name;
  });
}

async function runTests(): Promise<void> {
  console.log('🧪 Running Universal Polyglot Unit Tests...\n');

  // 1. TypeScript + TSX + CommonJS + Express route
  const tsChunks = await chunkSourceFile('export function add(a: number) { return a; }', 'math.ts');
  assert.deepEqual(names(tsChunks), ['add']);

  const cjsChunks = await chunkSourceFile('exports.login = function () {};', 'auth.js');
  assert.deepEqual(names(cjsChunks), ['login']);

  const routeChunks = await chunkSourceFile('router.post("/predict", function () {});', 'routes.js');
  assert.deepEqual(names(routeChunks), ['router.post(/predict)']);

  const tsxChunks = await chunkSourceFile('export function Card() { return <div>Hi</div>; }', 'Card.tsx');
  assert.deepEqual(names(tsxChunks), ['Card']);

  // 2. Python (class, method, and @decorator route)
  const pyChunks = await chunkSourceFile(
    '@app.post("/predict")\ndef predict(): pass\n\nclass Auth:\n    def login(self): pass',
    'auth.py',
  );
  assert.deepEqual(names(pyChunks), ['predict', 'Auth', 'Auth.login']);

  // 3. Go, Java, Rust, C++
  const goChunks = await chunkSourceFile('package main\nfunc GetUser() string { return "" }', 'main.go');
  assert.deepEqual(names(goChunks), ['GetUser']);

  const javaChunks = await chunkSourceFile('public class Service {\n    public void run() {}\n}', 'Service.java');
  assert.deepEqual(names(javaChunks), ['Service', 'Service.run']);

  const rustChunks = await chunkSourceFile('pub fn start_server() {}\nstruct Config {}', 'lib.rs');
  assert.deepEqual(names(rustChunks), ['start_server', 'Config']);

  const cppChunks = await chunkSourceFile('int calculate(int x) { return x * 2; }\nclass Pool {};', 'main.cpp');
  assert.deepEqual(names(cppChunks), ['calculate', 'Pool']);

  // 4. Shell script / docs fallback
  const shChunks = await chunkSourceFile('#!/bin/bash\necho "ok"\n', 'health.sh');
  assert.equal(shChunks.length, 1);
  assert.equal(shChunks[0]?.kind, 'MODULE');

  console.log('🎉 ALL assertions passed across 6 languages + routes + decorators + scripts!');
}

runTests().catch(function onTestFail(err) {
  console.error('❌ Test failed:', err);
  process.exit(1);
});