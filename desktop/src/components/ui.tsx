import type { ComponentType, ReactNode } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { statusLabel } from '../lib/format';

export function GlassCard({ children, className = '', glow = false }: { children: ReactNode; className?: string; glow?: boolean }) {
  return <div className={`glass-card ${glow ? 'glass-glow' : ''} ${className}`}>{children}</div>;
}

export function SectionHeader({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="section-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && <div className="section-action">{action}</div>}
    </div>
  );
}

export function ScoreRing({ score, size = 62, label = true }: { score: number; size?: number; label?: boolean }) {
  const safe = Math.max(0, Math.min(100, Number(score) || 0));
  return (
    <div className={`score-ring tone-${safe >= 70 ? 'good' : safe >= 45 ? 'mid' : 'low'}`} style={{ width: size, height: size, ['--score' as string]: `${safe * 3.6}deg` }}>
      <div className="score-ring-inner">
        <span className="score-value">{Math.round(safe)}</span>
        {label && <span className="score-label">امتیاز</span>}
      </div>
    </div>
  );
}

export function StatusDot({ tone = 'neutral', pulse = false }: { tone?: 'ok' | 'warn' | 'danger' | 'neutral' | 'info'; pulse?: boolean }) {
  return <span className={`status-dot ${tone} ${pulse ? 'pulse' : ''}`} aria-hidden="true" />;
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' | 'purple' }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function MetricBar({ label, value, max, caption, tone = 'purple' }: { label: string; value: number; max: number; caption?: string; tone?: 'purple' | 'cyan' | 'green' | 'amber' | 'red' }) {
  const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="metric-bar">
      <div className="metric-bar-head">
        <span>{label}</span>
        <span className="metric-bar-value">{caption || `${Math.round(percent)}%`}</span>
      </div>
      <div className="metric-track"><div className={`metric-fill fill-${tone}`} style={{ width: `${percent}%` }} /></div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <span className="spinner-wrap"><Loader2 size={16} className="spin" /> {label || 'در حال بارگذاری'}</span>;
}

export function EmptyState({ icon: Icon, title, description, action }: { icon: ComponentType<{ size?: number }>; title: string; description: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon size={22} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function LinkOut({ url, children }: { url: string; children?: ReactNode }) {
  const safe = /^https?:\/\//i.test(url) ? url : undefined;
  if (!safe) return <span className="muted">{children || url || 'unavailable'}</span>;
  return (
    <a className="link-out" href={safe} target="_blank" rel="noreferrer noopener">
      {children || safe.replace(/^https?:\/\//, '').slice(0, 60)} <ArrowUpRight size={12} />
    </a>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const tone = status === 'approved' || status === 'built' ? 'ok'
    : status === 'rejected' ? 'danger'
      : status === 'needs_more' || status === 'revisit' ? 'warn'
        : status === 'running' ? 'info' : 'neutral';
  return <Badge tone={tone}>{statusLabel(status)}</Badge>;
}
