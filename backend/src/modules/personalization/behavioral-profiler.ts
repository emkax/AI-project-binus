import { DateTime } from 'luxon';
import { prisma } from '../../lib/prisma';
import { resolveTimeZone } from '../../lib/time';

export interface CategoryBehaviorStat {
  category: string;
  completed: number;
  cancelled: number;
  total: number;
  completionRate: number;
  isHighFriction: boolean;
}

export interface DurationBucketStat {
  bucket: 'short' | 'medium' | 'long';
  label: string;
  completed: number;
  cancelled: number;
  total: number;
  completionRate: number;
}

export interface UserBehaviorProfile {
  hasEnoughData: boolean;
  totalEvaluatedSessions: number;
  completedSessions: number;
  cancelledSessions: number;
  overallCompletionRate: number;
  recommendedStepMinutes: number;
  peakProductivityWindow: 'pagi' | 'siang' | 'sore' | 'malam' | null;
  highFrictionCategories: string[];
  categoryStats: CategoryBehaviorStat[];
  durationBuckets: DurationBucketStat[];
  promptSummary: string | null;
}

export interface FocusSessionBehaviorRecord {
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | string;
  durationMinutes: number;
  startedAt: Date;
  taskCategory: string | null;
}

export interface TaskBehaviorRecord {
  status: string;
  category: string | null;
}

function toRate(completed: number, total: number): number {
  return total === 0 ? 0 : Math.round((completed / total) * 100) / 100;
}

function getBucketForDuration(minutes: number): 'short' | 'medium' | 'long' {
  if (minutes <= 7) return 'short';
  if (minutes <= 11) return 'medium';
  return 'long';
}

function getWindowLabel(hour: number): 'pagi' | 'siang' | 'sore' | 'malam' {
  if (hour >= 5 && hour < 11) return 'pagi';
  if (hour >= 11 && hour < 15) return 'siang';
  if (hour >= 15 && hour < 19) return 'sore';
  return 'malam';
}

export function computeBehaviorProfileFromRecords(
  records: {
    sessions: FocusSessionBehaviorRecord[];
    tasks?: TaskBehaviorRecord[];
  },
  timeZone = 'Asia/Jakarta',
): UserBehaviorProfile {
  const evaluated = records.sessions.filter(
    (s) => s.status === 'COMPLETED' || s.status === 'CANCELLED',
  );

  const completedSessions = evaluated.filter((s) => s.status === 'COMPLETED').length;
  const cancelledSessions = evaluated.filter((s) => s.status === 'CANCELLED').length;
  const totalEvaluatedSessions = evaluated.length;
  const overallCompletionRate = toRate(completedSessions, totalEvaluatedSessions);
  const hasEnoughData = totalEvaluatedSessions >= 3;

  const categoryMap = new Map<string, { completed: number; cancelled: number }>();
  const bucketMap: Record<'short' | 'medium' | 'long', { completed: number; cancelled: number }> = {
    short: { completed: 0, cancelled: 0 },
    medium: { completed: 0, cancelled: 0 },
    long: { completed: 0, cancelled: 0 },
  };
  const windowCounts: Record<'pagi' | 'siang' | 'sore' | 'malam', number> = {
    pagi: 0,
    siang: 0,
    sore: 0,
    malam: 0,
  };

  for (const session of evaluated) {
    const category = session.taskCategory?.trim() || 'Lainnya';
    const cat = categoryMap.get(category) ?? { completed: 0, cancelled: 0 };
    const bucket = getBucketForDuration(session.durationMinutes);

    if (session.status === 'COMPLETED') {
      cat.completed++;
      bucketMap[bucket].completed++;

      const local = DateTime.fromJSDate(session.startedAt).setZone(timeZone);
      if (local.isValid) {
        windowCounts[getWindowLabel(local.hour)]++;
      }
    } else {
      cat.cancelled++;
      bucketMap[bucket].cancelled++;
    }

    categoryMap.set(category, cat);
  }

  const categoryStats: CategoryBehaviorStat[] = Array.from(categoryMap.entries())
    .map(([category, counts]) => {
      const total = counts.completed + counts.cancelled;
      const completionRate = toRate(counts.completed, total);
      const cancellationRate = toRate(counts.cancelled, total);
      return {
        category,
        completed: counts.completed,
        cancelled: counts.cancelled,
        total,
        completionRate,
        isHighFriction: counts.cancelled >= 2 && cancellationRate >= 0.4,
      };
    })
    .sort((a, b) => b.total - a.total);

  const highFrictionCategories = categoryStats
    .filter((c) => c.isHighFriction)
    .map((c) => c.category);

  const bucketLabels: Record<'short' | 'medium' | 'long', string> = {
    short: '5-7 menit',
    medium: '8-11 menit',
    long: '12-15 menit',
  };

  const durationBuckets: DurationBucketStat[] = (['short', 'medium', 'long'] as const).map(
    (bucket) => {
      const counts = bucketMap[bucket];
      const total = counts.completed + counts.cancelled;
      return {
        bucket,
        label: bucketLabels[bucket],
        completed: counts.completed,
        cancelled: counts.cancelled,
        total,
        completionRate: toRate(counts.completed, total),
      };
    },
  );

  const shortStat = durationBuckets[0];
  const longStat = durationBuckets[2];

  let recommendedStepMinutes = 10;
  if (hasEnoughData) {
    const longCancelRate = longStat.total > 0 ? longStat.cancelled / longStat.total : 0;
    if (
      (longStat.total >= 2 && longCancelRate >= 0.5) ||
      (highFrictionCategories.length > 0 && shortStat.completionRate >= longStat.completionRate)
    ) {
      recommendedStepMinutes = 5;
    } else {
      const bestBucket = [...durationBuckets]
        .filter((b) => b.total >= 2)
        .sort((a, b) => b.completionRate - a.completionRate)[0];

      if (bestBucket?.bucket === 'short') recommendedStepMinutes = 6;
      else if (bestBucket?.bucket === 'medium') recommendedStepMinutes = 10;
      else if (bestBucket?.bucket === 'long') recommendedStepMinutes = 12;
    }
  }

  let peakProductivityWindow: UserBehaviorProfile['peakProductivityWindow'] = null;
  if (completedSessions >= 2) {
    const topWindow = (Object.entries(windowCounts) as Array<[
      'pagi' | 'siang' | 'sore' | 'malam',
      number,
    ]>).sort((a, b) => b[1] - a[1])[0];
    if (topWindow && topWindow[1] > 0) {
      peakProductivityWindow = topWindow[0];
    }
  }

  let promptSummary: string | null = null;
  if (hasEnoughData) {
    const lines = [
      `- Tingkat penyelesaian sesi fokus: ${Math.round(overallCompletionRate * 100)}% (${completedSessions}/${totalEvaluatedSessions} sesi).`,
      `- Durasi firstMicroStep yang paling efektif untuk pengguna ini: ${recommendedStepMinutes} menit.`,
    ];
    if (highFrictionCategories.length > 0) {
      lines.push(
        `- Kategori dengan friksi tinggi (sering dibatalkan): ${highFrictionCategories.join(', ')} — pecah langkah awal menjadi aksi fisik sangat kecil (<= ${recommendedStepMinutes} menit).`,
      );
    }
    if (peakProductivityWindow) {
      lines.push(`- Waktu fokus tersukses pengguna cenderung di ${peakProductivityWindow} hari.`);
    }
    promptSummary = lines.join('\n');
  }

  return {
    hasEnoughData,
    totalEvaluatedSessions,
    completedSessions,
    cancelledSessions,
    overallCompletionRate,
    recommendedStepMinutes,
    peakProductivityWindow,
    highFrictionCategories,
    categoryStats,
    durationBuckets,
    promptSummary,
  };
}

export async function getUserBehaviorProfile(
  userId: string,
  timeZoneInput?: string,
): Promise<UserBehaviorProfile> {
  const timeZone = resolveTimeZone(timeZoneInput);

  const [sessions, tasks] = await prisma.$transaction([
    prisma.focusSession.findMany({
      where: { userId, status: { in: ['COMPLETED', 'CANCELLED'] } },
      select: {
        status: true,
        durationMinutes: true,
        startedAt: true,
        task: {
          select: { category: true },
        },
      },
      orderBy: { startedAt: 'desc' },
      take: 100,
    }),
    prisma.task.findMany({
      where: { userId },
      select: { status: true, category: true },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    }),
  ]);

  return computeBehaviorProfileFromRecords(
    {
      sessions: sessions.map((s) => ({
        status: s.status,
        durationMinutes: s.durationMinutes,
        startedAt: s.startedAt,
        taskCategory: s.task.category,
      })),
      tasks,
    },
    timeZone,
  );
}
