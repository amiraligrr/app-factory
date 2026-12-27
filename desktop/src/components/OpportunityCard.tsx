import { memo } from 'react';
import { ArrowUpRight, CalendarDays, Layers3, Target } from 'lucide-react';
import type { Candidate } from '../lib/types';
import { complexityFa, confidenceFa, formatDate } from '../lib/format';
import { Badge, ScoreRing, StatusBadge } from './ui';

export const OpportunityCard = memo(function OpportunityCard({ candidate, onOpen }: { candidate: Candidate; onOpen: (candidate: Candidate) => void }) {
  const counts = candidate.competitorCounts || { myket: 0, cafebazaar: 0, google_play: 0 };
  const totalCompetitors = candidate.competitorCount ?? counts.myket + counts.cafebazaar + counts.google_play;
  return (
    <button className="opportunity-card glass-card" onClick={() => onOpen(candidate)}>
      <div className="opportunity-top">
        <div className="opportunity-title-wrap">
          <div className="opportunity-kicker">
            <StatusBadge status={candidate.status} />
            <Badge tone={candidate.confidence === 'high' ? 'ok' : candidate.confidence === 'medium' ? 'info' : 'neutral'}>
              اطمینان {confidenceFa(candidate.confidence)}
            </Badge>
          </div>
          <h3>{candidate.title}</h3>
          <p>{candidate.concept || candidate.problem}</p>
        </div>
        <ScoreRing score={candidate.totalScore} size={70} />
      </div>

      <div className="opportunity-meta">
        <span><Layers3 size={14} /> {complexityFa(candidate.complexity)}</span>
        <span><Target size={14} /> {totalCompetitors} رقیب</span>
        <span><CalendarDays size={14} /> {formatDate(candidate.createdAt)}</span>
      </div>

      <div className="store-pills">
        <span className={`store-pill ${counts.myket ? 'has' : ''}`}>Myket <strong>{counts.myket}</strong></span>
        <span className={`store-pill ${counts.cafebazaar ? 'has' : ''}`}>Bazaar <strong>{counts.cafebazaar}</strong></span>
        <span className={`store-pill ${counts.google_play ? 'has' : ''}`}>Play <strong>{counts.google_play}</strong></span>
        <span className="open-hint">گزارش کامل <ArrowUpRight size={14} /></span>
      </div>
    </button>
  );
});
