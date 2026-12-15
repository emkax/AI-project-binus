import { TaskStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';

export interface ActiveTaskContext {
  id: string;
  title: string;
  category: string | null;
  deadline: string | null;
  priorityScore: number;
  status: string;
  estimatedMinutes: number;
  remainingSteps: number;
}

const ABBREVIATIONS: Array<[RegExp, string]> = [
  [/\blaprak\b/gi, 'laporan praktikum'],
  [/\btubes\b/gi, 'tugas besar'],
  [/\bbasdat\b/gi, 'basis data'],
  [/\bjarkom\b/gi, 'jaringan komputer'],
  [/\bmatkul\b/gi, 'mata kuliah'],
  [/\bpr\b/gi, 'pekerjaan rumah'],
  [/\bskrip\b/gi, 'skripsi'],
  [/\bppt\b/gi, 'presentasi'],
];

const STOPWORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'untuk',
  'ini',
  'itu',
  'the',
  'and',
  'for',
  'to',
  'kerjakan',
  'mengerjakan',
  'selesaikan',
  'menyelesaikan',
  'buat',
  'membuat',
  'bikin',
  'tolong',
  'tugas',
]);

export function normalizeTaskTitle(title: string): string {
  let normalized = title.toLowerCase().trim();

  for (const [pattern, replacement] of ABBREVIATIONS) {
    normalized = normalized.replace(pattern, replacement);
  }

  return normalized
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeTitle(title: string): string[] {
  const normalized = normalizeTaskTitle(title);
  if (!normalized) return [];

  const meaningful = normalized
    .split(' ')
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));

  return meaningful.length > 0 ? meaningful : normalized.split(' ').filter(Boolean);
}

export function computeTitleSimilarity(a: string, b: string): number {
  const normA = normalizeTaskTitle(a);
  const normB = normalizeTaskTitle(b);

  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = new Set(tokenizeTitle(a));
  const tokensB = new Set(tokenizeTitle(b));

  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      intersection++;
    }
  }

  if (intersection === 0) return 0;

  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = intersection / union;
  const containment = intersection / Math.min(tokensA.size, tokensB.size);

  return Math.max(jaccard, containment * 0.85);
}

export function findLikelyDuplicateTask(
  candidateTitle: string,
  activeTasks: ActiveTaskContext[],
): { task: ActiveTaskContext; score: number } | null {
  if (activeTasks.length === 0) return null;

  let bestMatch: { task: ActiveTaskContext; score: number } | null = null;

  for (const task of activeTasks) {
    const score = computeTitleSimilarity(candidateTitle, task.title);
    if (score >= 0.72 && (!bestMatch || score > bestMatch.score)) {
      bestMatch = { task, score: Number(score.toFixed(2)) };
    }
  }

  return bestMatch;
}

export async function loadActiveTaskContext(
  userId: string,
  limit = 20,
): Promise<ActiveTaskContext[]> {
  const tasks = await prisma.task.findMany({
    where: {
      userId,
      status: { in: [TaskStatus.PENDING, TaskStatus.IN_PROGRESS] },
    },
    select: {
      id: true,
      title: true,
      category: true,
      deadline: true,
      priorityScore: true,
      status: true,
      estimatedMinutes: true,
      microSteps: {
        where: { isCompleted: false },
        select: { id: true },
      },
    },
    orderBy: [{ priorityScore: 'desc' }, { deadline: 'asc' }, { createdAt: 'desc' }],
    take: limit,
  });

  return tasks.map((task) => ({
    id: task.id,
    title: task.title,
    category: task.category,
    deadline: task.deadline?.toISOString() ?? null,
    priorityScore: task.priorityScore,
    status: task.status,
    estimatedMinutes: task.estimatedMinutes,
    remainingSteps: task.microSteps.length,
  }));
}

export function formatActiveTasksForPrompt(activeTasks: ActiveTaskContext[]): string[] {
  if (activeTasks.length === 0) return [];

  return [
    '',
    'TUGAS AKTIF PENGGUNA SAAT INI (UNTUK ANTI-DUPLIKASI & KALIBRASI PRIORITAS):',
    ...activeTasks.map((task) => {
      const parts = [
        `id=${task.id}`,
        `judul="${task.title}"`,
        `kategori=${task.category ?? 'Lainnya'}`,
        `skor=${task.priorityScore}`,
        `status=${task.status}`,
        `sisaLangkah=${task.remainingSteps}`,
      ];
      if (task.deadline) {
        parts.push(`deadline=${task.deadline}`);
      }
      return `- [${parts.join(' | ')}]`;
    }),
  ];
}
