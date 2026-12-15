import { getAiProvider } from '../../ai';
import type { AiInlineAttachment, AiTokenUsage } from '../../ai/ai-provider';
import { extractJsonObject, truncate } from '../../ai/json';
import {
  buildBrainDumpRepairPrompt,
  buildBrainDumpSystemPrompt,
  buildBrainDumpUserPrompt,
  type BrainDumpPromptExtras,
} from '../../ai/prompts/brain-dump.prompt';
import {
  aiBrainDumpSchema,
  normalizeAiBrainDumpPayload,
  type AiBrainDumpResult,
  type AiTask,
} from '../../ai/schemas/brain-dump.schema';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { parseDeadline, resolveTimeZone } from '../../lib/time';
import { getUserBehaviorProfile } from '../personalization/behavioral-profiler';
import { taskInclude, toTaskDto, type TaskDto } from '../tasks/task.dto';
import { priorityLevelFromScore } from '../tasks/task.priority';
import type { ParsedBrainDumpFile } from './brain-dump.controller';
import type { BrainDumpInput } from './brain-dump.schema';
import {
  findLikelyDuplicateTask,
  loadActiveTaskContext,
  normalizeTaskTitle,
  type ActiveTaskContext,
} from './context-grounding';
import { extractUrlsFromText, fetchLinksContent } from './link-fetcher';

interface ParsedAiResponse {
  success: true;
  data: AiBrainDumpResult;
}

interface InvalidAiResponse {
  success: false;
  issues: string[];
}

export interface ProcessBrainDumpContext {
  files?: ParsedBrainDumpFile[];
  urls?: string[];
}

interface SkippedDuplicateInfo {
  title: string;
  matchedTaskId: string;
  matchedTaskTitle: string;
  reason: 'ai_detected' | 'deterministic_similarity';
}

interface MergedTaskInfo {
  taskId: string;
  title: string;
  addedSteps: number;
}

function parseAndValidate(rawResponse: string): ParsedAiResponse | InvalidAiResponse {
  try {
    const parsed = extractJsonObject(rawResponse);
    const normalized = normalizeAiBrainDumpPayload(parsed);
    const result = aiBrainDumpSchema.safeParse(normalized);

    if (!result.success) {
      return {
        success: false,
        issues: result.error.issues.map(
          (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
        ),
      };
    }

    return { success: true, data: result.data };
  } catch (error) {
    return {
      success: false,
      issues: [error instanceof Error ? error.message : 'Respons AI tidak valid'],
    };
  }
}

function buildMicroStepCreates(task: AiTask) {
  return [task.firstMicroStep, ...task.additionalSteps].map((step, index) => ({
    title: step.title,
    estimatedMinutes: step.estimatedMinutes,
    order: index,
  }));
}

function mergeUsage(a?: AiTokenUsage, b?: AiTokenUsage): AiTokenUsage | undefined {
  if (!a && !b) return undefined;
  const promptTokens = (a?.promptTokens ?? 0) + (b?.promptTokens ?? 0);
  const completionTokens = (a?.completionTokens ?? 0) + (b?.completionTokens ?? 0);
  const totalTokens = (a?.totalTokens ?? 0) + (b?.totalTokens ?? 0);
  return { promptTokens, completionTokens, totalTokens };
}

function selectPreferredModel(inputLength: number, fileCount: number, urlCount: number): string | undefined {
  const isSimpleTextOnly = fileCount === 0 && urlCount === 0 && inputLength < 400;
  if (isSimpleTextOnly && env.GEMINI_FALLBACK_MODEL.trim()) {
    return env.GEMINI_FALLBACK_MODEL.trim();
  }
  return undefined;
}

export async function processBrainDump(
  userId: string,
  input: BrainDumpInput,
  context: ProcessBrainDumpContext = {},
) {
  const timeZone = resolveTimeZone(input.timezone);
  const files = context.files ?? [];
  const urls = context.urls ?? extractUrlsFromText(input.text);

  const [links, activeTasks, behaviorProfile] = await Promise.all([
    fetchLinksContent(urls),
    loadActiveTaskContext(userId),
    getUserBehaviorProfile(userId, timeZone),
  ]);

  const textAttachments = files
    .filter((file): file is ParsedBrainDumpFile & { textContent: string } =>
      file.kind === 'text' && typeof file.textContent === 'string',
    )
    .map((file) => ({ name: file.name, content: file.textContent }));

  const binaryAttachments: AiInlineAttachment[] = files
    .filter((file): file is ParsedBrainDumpFile & { dataBase64: string } =>
      file.kind === 'binary' && typeof file.dataBase64 === 'string',
    )
    .map((file) => ({
      name: file.name,
      mimeType: file.mimeType,
      dataBase64: file.dataBase64,
    }));

  const extras: BrainDumpPromptExtras = {
    textAttachments,
    binaryAttachmentNames: binaryAttachments.map((item) => item.name),
    links,
    activeTasks,
    behaviorProfileSummary: behaviorProfile.promptSummary,
  };

  const provider = getAiProvider();
  const systemPrompt = buildBrainDumpSystemPrompt();
  const userPrompt = buildBrainDumpUserPrompt(input.text, timeZone, extras);
  const preferredModel = selectPreferredModel(input.text.length, files.length, urls.length);

  const rawSummaryText = [
    input.text,
    ...textAttachments.map((file) => file.content),
    ...links.filter((link) => link.status === 'ok').map((link) => link.title ?? link.url),
  ]
    .filter(Boolean)
    .join('\n');

  const firstGen = await provider.generateWithMeta({
    systemPrompt,
    userPrompt,
    rawInput: rawSummaryText,
    attachments: binaryAttachments,
    preferredModel,
    taskType: 'brain_dump',
  });

  let attempts = 1;
  let totalLatencyMs = firstGen.latencyMs;
  let totalUsage = firstGen.usage;
  let modelUsed = firstGen.modelUsed;
  let fallbackUsed = firstGen.fallbackUsed;

  let parsedResponse = parseAndValidate(firstGen.text);

  if (!parsedResponse.success) {
    attempts = 2;

    const repairPrompt = buildBrainDumpRepairPrompt({
      rawText: input.text,
      previousResponse: firstGen.text,
      issues: parsedResponse.issues,
      timeZone,
      extras,
    });

    const repairGen = await provider.generateWithMeta({
      systemPrompt,
      userPrompt: repairPrompt,
      rawInput: rawSummaryText,
      attachments: binaryAttachments,
      preferredModel,
      taskType: 'brain_dump',
    });

    totalLatencyMs += repairGen.latencyMs;
    totalUsage = mergeUsage(totalUsage, repairGen.usage);
    modelUsed = repairGen.modelUsed;
    fallbackUsed = fallbackUsed || repairGen.fallbackUsed;

    parsedResponse = parseAndValidate(repairGen.text);

    if (!parsedResponse.success) {
      throw new AppError(
        502,
        'AI_INVALID_RESPONSE',
        'AI tidak mengembalikan format tugas yang valid setelah percobaan perbaikan',
        {
          issues: parsedResponse.issues,
          rawPreview: truncate(repairGen.text, 1000),
        },
      );
    }
  }

  const activeById = new Map<string, ActiveTaskContext>(activeTasks.map((t) => [t.id, t]));
  const tasksToCreate: AiTask[] = [];
  const appendTargets: Array<{ targetTaskId: string; task: AiTask }> = [];
  const skippedDuplicates: SkippedDuplicateInfo[] = [];

  for (const aiTask of parsedResponse.data.tasks) {
    const referencedTask = aiTask.duplicateOfTaskId
      ? activeById.get(aiTask.duplicateOfTaskId)
      : undefined;

    if (aiTask.action === 'SKIP_DUPLICATE' && referencedTask) {
      skippedDuplicates.push({
        title: aiTask.title,
        matchedTaskId: referencedTask.id,
        matchedTaskTitle: referencedTask.title,
        reason: 'ai_detected',
      });
      continue;
    }

    if (aiTask.action === 'APPEND_STEPS' && referencedTask) {
      appendTargets.push({ targetTaskId: referencedTask.id, task: aiTask });
      continue;
    }

    const deterministicMatch = findLikelyDuplicateTask(aiTask.title, activeTasks);
    if (deterministicMatch) {
      skippedDuplicates.push({
        title: aiTask.title,
        matchedTaskId: deterministicMatch.task.id,
        matchedTaskTitle: deterministicMatch.task.title,
        reason: 'deterministic_similarity',
      });
      continue;
    }

    tasksToCreate.push(aiTask);
  }

  const mergedTasks: MergedTaskInfo[] = [];
  const updatedExistingTasks: TaskDto[] = [];

  const createdTasks = await prisma.$transaction(async (transaction) => {
    const created = [];

    for (const task of tasksToCreate) {
      const record = await transaction.task.create({
        data: {
          userId,
          title: task.title,
          description: task.description || null,
          category: task.category || 'Lainnya',
          estimatedMinutes: task.estimatedMinutes,
          priorityScore: task.priorityScore,
          priorityLevel: priorityLevelFromScore(task.priorityScore),
          priorityReason: task.priorityReason || null,
          deadline: parseDeadline(task.deadline, timeZone),
          source: 'BRAIN_DUMP',
          microSteps: {
            create: buildMicroStepCreates(task),
          },
        },
        include: taskInclude,
      });
      created.push(record);
    }

    for (const item of appendTargets) {
      const existing = await transaction.task.findFirst({
        where: { id: item.targetTaskId, userId },
        include: taskInclude,
      });
      if (!existing) continue;

      const existingStepTitles = new Set(
        existing.microSteps.map((s) => normalizeTaskTitle(s.title)),
      );
      const nextSteps = buildMicroStepCreates(item.task).filter(
        (step) => !existingStepTitles.has(normalizeTaskTitle(step.title)),
      );

      if (nextSteps.length === 0) {
        skippedDuplicates.push({
          title: item.task.title,
          matchedTaskId: existing.id,
          matchedTaskTitle: existing.title,
          reason: 'ai_detected',
        });
        continue;
      }

      const maxOrder = existing.microSteps.reduce((max, s) => Math.max(max, s.order), -1);

      await transaction.microStep.createMany({
        data: nextSteps.map((step, idx) => ({
          taskId: existing.id,
          title: step.title,
          estimatedMinutes: step.estimatedMinutes,
          order: maxOrder + 1 + idx,
        })),
      });

      const refreshed = await transaction.task.findUnique({
        where: { id: existing.id },
        include: taskInclude,
      });

      if (refreshed) {
        updatedExistingTasks.push(toTaskDto(refreshed));
        mergedTasks.push({
          taskId: refreshed.id,
          title: refreshed.title,
          addedSteps: nextSteps.length,
        });
      }
    }

    return created;
  });

  const responseTasks = [...createdTasks.map(toTaskDto), ...updatedExistingTasks];

  return {
    tasks: responseTasks,
    meta: {
      provider: provider.name,
      model: modelUsed,
      taskCount: createdTasks.length,
      timezone: timeZone,
      attempts,
      generatedAt: new Date().toISOString(),
      deduplication: {
        createdCount: createdTasks.length,
        mergedCount: mergedTasks.length,
        skippedDuplicates,
        mergedTasks,
      },
      telemetry: {
        modelUsed,
        fallbackUsed,
        latencyMs: totalLatencyMs,
        usage: totalUsage,
        repairAttempts: attempts - 1,
        activeTasksGrounded: activeTasks.length,
        behaviorProfileUsed: behaviorProfile.hasEnoughData,
      },
      links: links.map((link) => ({
        url: link.url,
        ...(link.title ? { title: link.title } : {}),
        status: link.status,
        ...(link.cached ? { cached: true } : {}),
        ...(link.reason ? { reason: link.reason } : {}),
      })),
      attachments: files.map((file) => ({
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
      })),
    },
  };
}
