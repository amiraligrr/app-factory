import { useEffect, useState } from 'react';
import type { ResearchSession } from '../lib/types';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { Pause, Play, Square, Loader2 } from 'lucide-react';

export function ResearchControls({ session, onChanged, compact = false }: { session: ResearchSession | null; onChanged: () => void; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [local, setLocal] = useState<ResearchSession | null>(session);

  useEffect(() => { setLocal(session); }, [session]);

  const act = async (action: 'pause' | 'resume' | 'stop') => {
    setBusy(action);
    try {
      const result = await api.post<{ session: ResearchSession }>(`/research/${action}`);
      setLocal(result.session);
      toast.push(action === 'stop' ? 'درخواست توقف پژوهش ثبت شد.' : action === 'pause' ? 'پژوهش در اولین نقطهٔ امن متوقف می‌شود.' : 'پژوهش ادامه یافت.', 'success');
      onChanged();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!local) {
    if (compact) return <span className="muted small">پژوهش فعالی نیست</span>;
    return null;
  }

  const running = local.status === 'running' || local.status === 'queued';
  const paused = local.status === 'paused';

  return (
    <div className="research-controls">
      <div className="research-status-line">
        <span className={`live-orb ${running ? 'is-live' : paused ? 'is-paused' : ''}`} />
        <span>{local.status === 'running' ? 'پژوهش در حال اجراست' : local.status === 'queued' ? 'در صف' : local.status === 'paused' ? 'متوقف شده' : local.status}</span>
        {!compact && <span className="muted small">· فاز {local.phaseIndex || 1} از ۱۲</span>}
      </div>
      <div className="control-buttons">
        {running && (
          <button className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void act('pause')}>
            {busy === 'pause' ? <Loader2 size={15} className="spin" /> : <Pause size={15} />} Pause
          </button>
        )}
        {paused && (
          <button className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void act('resume')}>
            {busy === 'resume' ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Resume
          </button>
        )}
        {(running || paused) && (
          <button className="btn btn-danger-ghost btn-sm" disabled={busy !== null} onClick={() => void act('stop')}>
            {busy === 'stop' ? <Loader2 size={15} className="spin" /> : <Square size={14} />} Stop
          </button>
        )}
      </div>
    </div>
  );
}
