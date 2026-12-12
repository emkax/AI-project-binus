import { getAiProvider } from '../../ai';
import type { AiInlineAttachment } from '../../ai/ai-provider';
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
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { parseDeadline, resolveTimeZone } from '../../lib/time';
import { taskInclude, toTaskDto } from '../tasks/task.dto';
import { priorityLevelFromScore } from '../tasks/task.priority';
import type { ParsedBrainDumpFile } from './brain-dump.controller';
import type { BrainDumpInput } from './brain-dump.schema';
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

export async function processBrainDump(
  userId: string,
  input: BrainDumpInput,
  context: ProcessBrainDumpContext = {},
) {
  const timeZone = resolveTimeZone(input.timezone);
  const files = context.files ?? [];
  const urls = context.urls ?? extractUrlsFromText(input.text);
  const links = await fetchLinksContent(urls);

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
  };

  const provider = getAiProvider();
  const systemPrompt = buildBrainDumpSystemPrompt();
  const userPrompt = buildBrainDumpUserPrompt(input.text, timeZone, extras);

  const rawSummaryText = [
    input.text,
    ...textAttachments.map((file) => file.content),
    ...links.filter((link) => link.status === 'ok').map((link) => link.title ?? link.url),
  ]
    .filter(Boolean)
    .join('\n');

  const firstRawResponse = await provider.generate({
    systemPrompt,
    userPrompt,
    rawInput: rawSummaryText,
    attachments: binaryAttachments,
  });

  let attempts = 1;
  let parsedResponse = parseAndValidate(firstRawResponse);

  if (!parsedResponse.success) {
    attempts = 2;

    const repairPrompt = buildBrainDumpRepairPrompt({
      rawText: input.text,
      previousResponse: firstRawResponse,
      issues: parsedResponse.issues,
      timeZone,
      extras,
    });

    const repairRawResponse = await provider.generate({
      systemPrompt,
      userPrompt: repairPrompt,
      rawInput: rawSummaryText,
      attachments: binaryAttachments,
    });

    parsedResponse = parseAndValidate(repairRawResponse);

    if (!parsedResponse.success) {
      throw new AppError(
        502,
        'AI_INVALID_RESPONSE',
        'AI tidak mengembalikan format tugas yang valid setelah percobaan perbaikan',
        {
          issues: parsedResponse.issues,
          rawPreview: truncate(repairRawResponse, 1000),
        },
      );
    }
  }

  const aiTasks = parsedResponse.data.tasks;

  const creates = aiTasks.map((task) =>
    prisma.task.create({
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
    }),
  );

  const createdTasks = await prisma.$transaction(creates);

  return {
    tasks: createdTasks.map(toTaskDto),
    meta: {
      provider: provider.name,
      model: provider.model,
      taskCount: createdTasks.length,
      timezone: timeZone,
      attempts,
      generatedAt: new Date().toISOString(),
      links: links.map((link) => ({
        url: link.url,
        ...(link.title ? { title: link.title } : {}),
        status: link.status,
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
