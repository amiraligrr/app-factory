export function formatMb(mb: number | undefined): string {
  if (mb === undefined || !Number.isFinite(mb)) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function formatDate(value: number | string | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
}

export function relativeTime(value: number | null | undefined): string {
  if (!value) return 'never';
  const diff = Date.now() - value;
  if (diff < 0) return 'just now';
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return 'just now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

export function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function scoreTone(score: number): 'good' | 'mid' | 'low' {
  if (score >= 70) return 'good';
  if (score >= 45) return 'mid';
  return 'low';
}

const STATUS_FA: Record<string, string> = {
  new: 'جدید', approved: 'تأییدشده', rejected: 'ردشده', needs_more: 'نیاز به بررسی',
  built: 'ساخته‌شده', revisit: 'بعداً', running: 'در حال اجرا', queued: 'در صف',
  completed: 'تکمیل‌شده', failed: 'ناموفق', paused: 'متوقف', stopped: 'متوقف‌شده',
};
export function statusLabel(status: string): string {
  return STATUS_FA[status] || status.replace(/_/g, ' ').toUpperCase();
}

export const phaseLabels = [
  'کشف نیاز کاربران',
  'خوشه‌بندی شکایت‌های تکراری',
  'ساخت کاندیدهای راه‌حل',
  'بررسی حافظهٔ پژوهش',
  'بررسی رقبا',
  'جستجوی مایکت',
  'جستجوی کافه‌بازار',
  'اعتبارسنجی تقاضای بین‌المللی',
  'تحلیل درآمدزایی',
  'برآورد فنی',
  'امتیازدهی فرصت‌ها',
  'تولید گزارش',
];
const PHASE_FA: Record<string, string> = {
  'Discover user problems': 'کشف نیاز کاربران',
  'Cluster repeated complaints': 'خوشه‌بندی شکایت‌های تکراری',
  'Generate candidate solutions': 'ساخت کاندیدهای راه‌حل',
  'Check research memory': 'بررسی حافظهٔ پژوهش',
  'Investigate competitors': 'بررسی رقبا',
  'Search Myket': 'جستجوی مایکت',
  'Search Cafe Bazaar': 'جستجوی کافه‌بازار',
  'Validate international demand': 'اعتبارسنجی تقاضای بین‌المللی',
  'Analyze monetization': 'تحلیل درآمدزایی',
  'Estimate technical feasibility': 'برآورد فنی',
  'Score opportunities': 'امتیازدهی فرصت‌ها',
  'Generate reports': 'تولید گزارش',
  queued: 'در صف', completed: 'تکمیل‌شده', failed: 'ناموفق', stopped: 'متوقف', paused: 'متوقف موقت', running: 'در حال اجرا',
};
export function phaseFa(phase: string | undefined | null): string {
  if (!phase) return 'نامشخص';
  return PHASE_FA[phase] || phase;
}

export function severityClass(level: string): string {
  if (level === 'critical' || level === 'fail') return 'danger';
  if (level === 'warning' || level === 'warn') return 'warn';
  if (level === 'pass' || level === 'normal' || level === 'ok') return 'ok';
  return 'neutral';
}

export function confidenceFa(value: string): string {
  return value === 'high' ? 'بالا' : value === 'medium' ? 'متوسط' : value === 'low' ? 'پایین' : value;
}
export function complexityFa(value: string): string {
  return value === 'EASY' ? 'آسان' : value === 'MEDIUM' ? 'متوسط' : value === 'HARD' ? 'سخت' : value;
}
