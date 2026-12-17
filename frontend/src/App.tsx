import { useEffect, useState } from 'react';
import './App.css';
import { AskSection } from './components/AskSection';
import { Sidebar } from './components/Sidebar';

export interface Repo {
  id: string;
  full_name: string;
  chunk_count: string;
}

const API_BASE = import.meta.env.VITE_API_URL || '';

function App() {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [isApiOnline, setIsApiOnline] = useState<boolean>(false);

  async function loadRepositories() {
    try {
      const res = await fetch(`${API_BASE}/repos`);
      const data = await res.json();
      if (data.ok && data.repositories) {
        setRepos(data.repositories);
        setIsApiOnline(true);
      }
    } catch (err) {
      console.error('Failed to load repos:', err);
      setIsApiOnline(false);
    }
  }

  useEffect(function onMount() {
    async function init() {
      await loadRepositories();
    }
    init();
  }, []);

  // Find the friendly name of whichever repo is currently selected
  const activeRepo = repos.find(function matchRepo(r) {
    return r.id === selectedRepoId;
  });
  const activeRepoName = activeRepo ? activeRepo.full_name : 'All Indexed Repositories';

  return (
    <div className="app-shell">
      <Sidebar
        apiBase={API_BASE}
        repos={repos}
        selectedRepoId={selectedRepoId}
        isApiOnline={isApiOnline}
        onSelectRepo={setSelectedRepoId}
        onIndexed={loadRepositories}
      />

      <main className="main-workspace">
        <div className="workspace-topbar">
          <span className="workspace-label">Searching in:</span>
          <span className="workspace-badge">{activeRepoName}</span>
        </div>

        <AskSection apiBase={API_BASE} repoId={selectedRepoId} />
      </main>
    </div>
  );
}

export default App;
