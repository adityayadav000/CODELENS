import { useState } from 'react';
import Markdown from 'react-markdown';
import { CitationList } from './CitationList';

export interface Citation {
  repo_name: string;
  path: string;
  start_line: number;
  end_line: number;
  kind: string;
  meaning_score: number;
  keyword_score: number;
  preview: string;
}

export interface AskResponse {
  answer: string;
  cached: boolean;
  attempts: number;
  critic: { pass: boolean; notes: string };
  citations: Citation[];
}

interface ThreadItem {
  id: string;
  question: string;
  response: AskResponse;
}

interface AskSectionProps {
  apiBase: string;
  repoId: string;
}

const SAMPLE_QUESTIONS = [
  'What does this repository do?',
  'How does authentication work?',
  'Where are the API routes defined?',
];

export function AskSection(props: AskSectionProps) {
  const [question, setQuestion] = useState<string>('');
  const [pendingQuestion, setPendingQuestion] = useState<string>('');
  const [errorText, setErrorText] = useState<string>('');
  const [thread, setThread] = useState<ThreadItem[]>([]);
  const [copiedId, setCopiedId] = useState<string>('');

  const isAsking = pendingQuestion !== '';

  async function submitQuestion(rawQuestion: string) {
    const cleanQ = rawQuestion.trim();
    if (!cleanQ || isAsking) return;

    setPendingQuestion(cleanQ);
    setQuestion('');
    setErrorText('');

    try {
      const res = await fetch(`${props.apiBase}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: cleanQ,
          repoId: props.repoId || undefined,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorText(data.error || 'Request failed.');
        return;
      }

      const newItem: ThreadItem = {
        id: `${Date.now()}`,
        question: cleanQ,
        response: data,
      };
      setThread(function appendItem(prev) {
        return [...prev, newItem];
      });
    } catch {
      setErrorText('Could not reach API. Is the backend running?');
    } finally {
      setPendingQuestion('');
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitQuestion(question);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitQuestion(question);
    }
  }

  async function handleCopy(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    window.setTimeout(function clearCopied() {
      setCopiedId('');
    }, 1500);
  }

  return (
    <div className="ask-workspace">
      <div className="thread-area">
        {/* Welcome / Empty State before first question */}
        {thread.length === 0 && !pendingQuestion && (
          <div className="welcome-box">
            <h2>Ask anything about your codebase</h2>
            <p>
              CodeLens searches AST code chunks using Hybrid Vector + Full-Text RRF and verifies every claim with an AI Critic.
            </p>
            <div className="chips">
              {SAMPLE_QUESTIONS.map(function renderChip(sample) {
                return (
                  <button
                    key={sample}
                    type="button"
                    className="chip"
                    onClick={function askSample() {
                      submitQuestion(sample);
                    }}
                  >
                    ✨ {sample}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Q&A History Thread */}
        {thread.map(function renderItem(item) {
          const { response } = item;
          return (
            <article key={item.id} className="qa-turn">
              <div className="user-bubble">{item.question}</div>

              <div className="answer-card">
                <div className="answer-toolbar">
                  <div className="badges">
                    <span className="meta-pill">
                      {response.cached ? '⚡ Redis Cache (2ms)' : '🔍 Hybrid RRF + AI'}
                    </span>
                    <span
                      className={`critic-pill ${response.critic.pass ? 'pass' : 'fail'}`}
                      title={response.critic.notes}
                    >
                      {response.critic.pass ? '✓ Critic PASS' : '⚠ Critic FAIL'} · Try {response.attempts}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="copy-btn"
                    onClick={function onCopyClick() {
                      handleCopy(item.id, response.answer);
                    }}
                  >
                    {copiedId === item.id ? '✓ Copied' : 'Copy'}
                  </button>
                </div>

                <div className="answer-markdown">
                  <Markdown>{response.answer}</Markdown>
                </div>

                <p className="critic-note">
                  <strong>Critic note:</strong> {response.critic.notes}
                </p>

                <CitationList citations={response.citations} />
              </div>
            </article>
          );
        })}

        {/* Live thinking state while waiting for /ask */}
        {pendingQuestion && (
          <article className="qa-turn">
            <div className="user-bubble">{pendingQuestion}</div>
            <div className="answer-card thinking">
              <span className="spinner" /> Searching code chunks & verifying with Critic...
            </div>
          </article>
        )}
      </div>

      {/* Pinned bottom input bar */}
      <form onSubmit={handleFormSubmit} className="composer">
        {errorText && <p className="status-text error">{errorText}</p>}
        <div className="composer-box">
          <textarea
            className="composer-input"
            placeholder="Ask a question... (Enter to send, Shift+Enter for new line)"
            rows={2}
            value={question}
            onChange={function onQuestionChange(e) {
              setQuestion(e.target.value);
            }}
            onKeyDown={handleKeyDown}
          />
          <button type="submit" className="btn" disabled={isAsking || !question.trim()}>
            {isAsking ? 'Thinking...' : 'Ask ↑'}
          </button>
        </div>
      </form>
    </div>
  );
}