import { useState } from 'react';

// Blueprint for the props passed from App.tsx
interface IndexRepoFormProps {
  apiBase: string;
  onIndexed: () => void;
}

export function IndexRepoForm(props: IndexRepoFormProps) {
  const [repoUrl, setRepoUrl] = useState<string>('');
  const [isIndexing, setIsIndexing] = useState<boolean>(false);
  const [percent, setPercent] = useState<number>(0);
  const [statusText, setStatusText] = useState<string>('');
  const [statusTone, setStatusTone] = useState<'info' | 'success' | 'error'>('info');

  async function handleIndexSubmit(e: React.FormEvent) {
    e.preventDefault(); // Stops the browser from refreshing the page on form submit

    const cleanUrl = repoUrl.trim();
    if (!cleanUrl) {
      setStatusTone('error');
      setStatusText('Paste a GitHub URL first.');
      return;
    }

    setIsIndexing(true);
    setPercent(5);
    setStatusTone('info');
    setStatusText('Queueing job in Redis...');

    try {
      const res = await fetch(`${props.apiBase}/index`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cleanUrl }),
      });
      const data = await res.json();

      if (!res.ok) {
        setStatusTone('error');
        setStatusText(data.error || 'Failed to queue indexing job.');
        setIsIndexing(false);
        return;
      }

      const jobId = data.jobId;
      const timerId = window.setInterval(async function pollStatus() {
        try {
          const statusRes = await fetch(`${props.apiBase}/index/status/${jobId}`);
          const statusData = await statusRes.json();

          if (statusData.state === 'failed') {
            window.clearInterval(timerId);
            setStatusTone('error');
            setStatusText(`❌ Indexing failed: ${statusData.failedReason || 'Unknown error'}`);
            setIsIndexing(false);
            return;
          }

          if (statusData.progress) {
            setPercent(statusData.progress.percent || 10);
            setStatusText(`[${statusData.progress.percent || 10}%] ${statusData.progress.message}`);
          }

          if (statusData.state === 'completed') {
            window.clearInterval(timerId);
            setPercent(100);
            setStatusTone('success');
            setStatusText(
              `✅ Done! Indexed ${statusData.result?.filesIndexed || 0} files (${statusData.result?.chunksIndexed || 0} chunks).`,
            );
            setIsIndexing(false);
            props.onIndexed(); // Tell parent App.tsx to refresh the dropdown!
          }
        } catch (pollErr) {
          console.error('Polling error:', pollErr);
        }
      }, 800);
    } catch {
      setStatusTone('error');
      setStatusText('Could not reach API. Is the backend server running?');
      setIsIndexing(false);
    }
  }

  return (
    <section className="card">
      <h2 className="section-title">Index a GitHub Repository</h2>
      <form onSubmit={handleIndexSubmit} className="index-form">
        <input
          type="text"
          className="input"
          placeholder="https://github.com/owner/repo"
          value={repoUrl}
          onChange={function onUrlChange(e) {
            setRepoUrl(e.target.value);
          }}
        />
        <button type="submit" className="btn" disabled={isIndexing}>
          {isIndexing ? 'Indexing...' : 'Index Repo'}
        </button>
      </form>

      {/* Conditional Rendering: only show progress bar once a status exists */}
      {statusText && (
        <div className="progress-wrap">
          {isIndexing || statusTone === 'success' ? (
            <div className="progress-track">
              <div
                className={`progress-fill ${statusTone === 'success' ? 'success' : ''}`}
                style={{ width: `${percent}%` }}
              />
            </div>
          ) : null}
          <p className={`status-text ${statusTone}`}>{statusText}</p>
        </div>
      )}
    </section>
  );
}