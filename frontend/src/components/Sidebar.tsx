import type { Repo } from '../App';
import { IndexRepoForm } from './IndexRepoForm';

interface SidebarProps {
  apiBase: string;
  repos: Repo[];
  selectedRepoId: string;
  isApiOnline: boolean;
  onSelectRepo: (id: string) => void;
  onIndexed: () => void;
}

export function Sidebar(props: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-title">
          <span className="brand-icon">◈</span>
          <h1>CodeLens</h1>
        </div>
        <span className={`health-pill ${props.isApiOnline ? 'online' : 'offline'}`}>
          ● {props.isApiOnline ? 'Live' : 'Waking up...'}
        </span>
      </div>

      {/* Nest IndexRepoForm right inside the sidebar */}
      <IndexRepoForm apiBase={props.apiBase} onIndexed={props.onIndexed} />

      <div className="repo-list-wrap">
        <div className="repo-list-title">Repositories ({props.repos.length})</div>

        <button
          type="button"
          className={`repo-item ${props.selectedRepoId === '' ? 'active' : ''}`}
          onClick={function selectAll() {
            props.onSelectRepo('');
          }}
        >
          <span className="repo-name">All Indexed Repositories</span>
          <span className="repo-count">Global</span>
        </button>

        {props.repos.map(function renderRepoItem(repo) {
          const isActive = props.selectedRepoId === repo.id;
          return (
            <button
              key={repo.id}
              type="button"
              className={`repo-item ${isActive ? 'active' : ''}`}
              onClick={function selectOne() {
                props.onSelectRepo(repo.id);
              }}
            >
              <span className="repo-name">{repo.full_name}</span>
              <span className="repo-count">{repo.chunk_count} chunks</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}