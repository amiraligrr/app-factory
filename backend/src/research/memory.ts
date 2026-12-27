import { jaccard, normalizeText } from '../lib/text.js';
import { listNormalizedCandidates } from '../db/research.js';

export interface DuplicateMatch {
  id: string;
  title: string;
  similarity: number;
  status: string;
}

export function normalizeCandidate(title: string, problem: string, concept = ''): string {
  return normalizeText(`${title} ${concept} ${problem}`).slice(0, 2400);
}

// Lightweight product-topic signatures. They catch near-duplicates that use
// different titles ("همراه دارو" vs "دارویار") without another AI call.
const TOPIC_KEYWORDS: Record<string, string[]> = {
  medication: ['دارو', 'نسخه', 'دوز', 'مصرف', 'پزشک', 'بیمار', 'درمان', 'سلامت', 'prescription', 'medication', 'medicine', 'dose', 'pill', 'patient'],
  documents: ['سند', 'مدرک', 'pdf', 'docx', 'odt', 'document', 'file', 'editor', 'reader'],
  notes: ['یادداشت', 'نوت', 'note', 'notes', 'ایده', 'idea', 'فرمول', 'formula'],
  travel_map: ['نقشه', 'مسیر', 'دیدنی', 'رومینگ', 'map', 'route', 'city guide', 'offline map'],
  travel_expense: ['خرج', 'بودجه', 'هزینه', 'expense', 'budget', 'spending'],
  audio_recording: ['ضبط', 'صدا', 'رکوردر', 'recorder', 'audio', 'voice', 'شاهد', 'evidence'],
  shared_tables: ['جدول', 'اشتراک', 'لینک', 'table', 'shared', 'sheet', 'club', 'class'],
  lottery: ['قرعه', 'دورهمی', 'هدیه', 'lottery', 'raffle', 'gift', 'draw'],
  finance: ['مالی', 'پول', 'حساب', 'خرید', 'money', 'finance', 'bank'],
  education: ['درس', 'آموزش', 'دانشجو', 'یادگیری', 'امتحان', 'study', 'student', 'exam', 'learn'],
};

export function topicOf(text: string): string | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  let best: { topic: string; hits: number } | null = null;
  for (const [topic, words] of Object.entries(TOPIC_KEYWORDS)) {
    const hits = words.filter(word => normalized.includes(normalizeText(word))).length;
    if (hits >= 2 && (!best || hits > best.hits)) best = { topic, hits };
  }
  return best?.topic || null;
}

/** Cheap local duplicate detection: normalized token Jaccard, no external AI required. */
export function findDuplicate(title: string, problem: string, threshold = 0.54, concept = ''): DuplicateMatch | null {
  const target = normalizeCandidate(title, problem, concept);
  if (!target.trim()) return null;
  const targetTopic = topicOf(`${title} ${concept} ${problem}`);
  let best: DuplicateMatch | null = null;
  for (const candidate of listNormalizedCandidates(500)) {
    const candidateText = `${candidate.title} ${candidate.normalized || ''}`;
    const similarity = jaccard(target, candidate.normalized || candidate.title);
    const titleSimilarity = jaccard(title, candidate.title);
    const sameTopic = Boolean(targetTopic && topicOf(candidateText) === targetTopic);
    const duplicate = similarity >= threshold
      || titleSimilarity >= 0.62
      || sameTopic;
    if (duplicate && (!best || similarity > best.similarity)) {
      best = { id: candidate.id, title: candidate.title, similarity: Math.max(similarity, titleSimilarity), status: candidate.status };
    }
  }
  return best;
}

/** Lazily imported language heuristic so future agents can add embeddings without changing callers. */
export function detectLanguage(text: string): 'fa' | 'en' | 'mixed' {
  const persian = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (persian > latin * 0.5) return 'fa';
  if (persian < 10) return 'en';
  return 'mixed';
}
