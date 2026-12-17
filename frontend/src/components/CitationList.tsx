import type { Citation } from './AskSection';

interface CitationListProps {
  citations: Citation[];
}

export function CitationList(props: CitationListProps) {
  if (props.citations.length === 0) {
    return null; // Nothing to draw if there are 0 citations
  }

  return (
    <div className="citations">
      <h3 className="citations-heading">Evidence & Citations ({props.citations.length})</h3>

      {props.citations.map(function renderCitation(c) {
        const key = `${c.path}:${c.start_line}-${c.end_line}`;
        return (
          <div key={key} className="citation-card">
            <div className="citation-header">
              <span className="citation-path">
                {c.repo_name ? `[${c.repo_name}] ` : ''}
                {c.path} (lines {c.start_line}–{c.end_line})
              </span>
              <span className="citation-scores">
                Meaning: {Number(c.meaning_score).toFixed(2)} | Keyword: {Number(c.keyword_score).toFixed(2)}
              </span>
            </div>
            <pre className="citation-code">{c.preview}</pre>
          </div>
        );
      })}
    </div>
  );
}