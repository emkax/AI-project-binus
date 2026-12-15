import { Prisma } from '@prisma/client';
import { getAiProvider } from '../../ai';
import { extractJsonObject, truncate } from '../../ai/json';
import {
  buildStepSimplifySystemPrompt,
  buildStepSimplifyUserPrompt,
} from '../../ai/prompts/brain-dump.prompt';
import { aiSimplifyStepSchema } from '../../ai/schemas/brain-dump.schema';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { getDayRange, parseDeadline, parseFilterDate, resolveTimeZone } from '../../lib/time';
import { buildPaginationMeta } from '../../lib/validators/common';
import { getUserBehaviorProfile } from '../personalization/behavioral-profiler';
import { taskInclude, toTaskDto, type TaskWithSteps } from './task.dto';
import { priorityLevelFromScore } from './task.priority';
import type {
  CreateTaskInput,
  ListTasksQuery,
  MicroStepInput,
  SimplifyMicroStepInput,
  UpdateMicroStepInput,
  UpdateTaskInput,
} from './task.schema';

async function getOwnedTaskOrThrow(userId: string, taskId: string): Promise<TaskWithSteps> {
  const task = await prisma.task.findFirst({
    where: { id: taskId, userId },
    include: taskInclude,
  });

  if (!task) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Tugas tidak ditemukan');
  }

  return task;
}

function getMicroStepOrThrow(task: TaskWithSteps, stepId: string) {
  const step = task.microSteps.find((item) => item.id === stepId);

  if (!step) {
    throw new AppError(404, 'MICRO_STEP_NOT_FOUND', 'Micro-step tidak ditemukan');
  }

  return step;
}

function buildTaskOrderBy(
  sort: ListTasksQuery['sort'],
  order: ListTasksQuery['order'],
): Prisma.TaskOrderByWithRelationInput[] {
  switch (sort) {
    case 'deadline':
      return [
        { deadline: { sort: order, nulls: 'last' } },
        { priorityScore: 'desc' },
        { createdAt: 'desc' },
      ];
    case 'estimatedMinutes':
      return [{ estimatedMinutes: order }, { createdAt: 'desc' }];
    case 'createdAt':
      return [{ createdAt: order }];
    case 'priority':
    default:
      return [
        { priorityScore: order },
        { deadline: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
      ];
  }
}

function mapMicroStepCreateInput(steps: MicroStepInput[]) {
  return steps.map((step, index) => ({
    title: step.title,
    description: step.description ?? null,
    estimatedMinutes: step.estimatedMinutes,
    order: step.order ?? index,
  }));
}

export async function createTask(userId: string, input: CreateTaskInput) {
  const task = await prisma.task.create({
    data: {
      userId,
      title: input.title,
      description: input.description ?? null,
      category: input.category ?? null,
      estimatedMinutes: input.estimatedMinutes,
      priorityScore: input.priorityScore,
      priorityLevel: priorityLevelFromScore(input.priorityScore),
      priorityReason: input.priorityReason ?? null,
      deadline: parseDeadline(input.deadline, env.APP_TIMEZONE),
      microSteps:
        input.microSteps.length > 0
          ? { create: mapMicroStepCreateInput(input.microSteps) }
          : undefined,
    },
    include: taskInclude,
  });

  return toTaskDto(task);
}

export async function listTasks(userId: string, query: ListTasksQuery) {
  const timeZone = resolveTimeZone(query.timezone);
  const where: Prisma.TaskWhereInput = { userId };

  if (query.status && query.status !== 'ALL') {
    where.status = query.status;
  }

  if (query.priority) {
    where.priorityLevel = query.priority;
  }

  if (query.category) {
    where.category = { equals: query.category, mode: 'insensitive' };
  }

  if (query.search) {
    where.OR = [
      { title: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const andConditions: Prisma.TaskWhereInput[] = [];

  if (query.date) {
    const range = getDayRange(query.date, timeZone);

    andConditions.push({
      OR: [
        { deadline: { gte: range.start, lte: range.end } },
        { deadline: null, createdAt: { gte: range.start, lte: range.end } },
      ],
    });
  }

  const deadlineFrom = parseFilterDate(query.deadlineFrom, 'deadlineFrom', 'start');
  const deadlineTo = parseFilterDate(query.deadlineTo, 'deadlineTo', 'end');

  if (deadlineFrom || deadlineTo) {
    andConditions.push({
      deadline: {
        ...(deadlineFrom ? { gte: deadlineFrom } : {}),
        ...(deadlineTo ? { lte: deadlineTo } : {}),
      },
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  const [tasks, total] = await prisma.$transaction([
    prisma.task.findMany({
      where,
      include: taskInclude,
      orderBy: buildTaskOrderBy(query.sort, query.order),
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.task.count({ where }),
  ]);

  return {
    tasks: tasks.map(toTaskDto),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getTask(userId: string, taskId: string) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  return toTaskDto(task);
}

export async function updateTask(userId: string, taskId: string, input: UpdateTaskInput) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const data: Prisma.TaskUpdateInput = {};

  if (input.title !== undefined) {
    data.title = input.title;
  }

  if (input.description !== undefined) {
    data.description = input.description;
  }

  if (input.category !== undefined) {
    data.category = input.category;
  }

  if (input.estimatedMinutes !== undefined) {
    data.estimatedMinutes = input.estimatedMinutes;
  }

  if (input.priorityScore !== undefined) {
    data.priorityScore = input.priorityScore;
    data.priorityLevel = priorityLevelFromScore(input.priorityScore);
  }

  if (input.priorityReason !== undefined) {
    data.priorityReason = input.priorityReason;
  }

  if (input.deadline !== undefined) {
    data.deadline = parseDeadline(input.deadline, env.APP_TIMEZONE);
  }

  if (Object.keys(data).length === 0) {
    return toTaskDto(task);
  }

  const updatedTask = await prisma.task.update({
    where: { id: task.id },
    data,
    include: taskInclude,
  });

  return toTaskDto(updatedTask);
}

export async function deleteTask(userId: string, taskId: string): Promise<void> {
  const result = await prisma.task.deleteMany({
    where: { id: taskId, userId },
  });

  if (result.count === 0) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Tugas tidak ditemukan');
  }
}

export async function completeTask(userId: string, taskId: string) {
  const task = await getOwnedTaskOrThrow(userId, taskId);

  if (task.status === 'COMPLETED') {
    return toTaskDto(task);
  }

  const updatedTask = await prisma.task.update({
    where: { id: task.id },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
    },
    include: taskInclude,
  });

  return toTaskDto(updatedTask);
}

export async function reopenTask(userId: string, taskId: string) {
  const task = await getOwnedTaskOrThrow(userId, taskId);

  if (task.status !== 'COMPLETED') {
    return toTaskDto(task);
  }

  const hasCompletedSteps = task.microSteps.some((step) => step.isCompleted);

  const updatedTask = await prisma.task.update({
    where: { id: task.id },
    data: {
      status: hasCompletedSteps ? 'IN_PROGRESS' : 'PENDING',
      completedAt: null,
    },
    include: taskInclude,
  });

  return toTaskDto(updatedTask);
}

export async function addMicroStep(userId: string, taskId: string, input: MicroStepInput) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const nextOrder = task.microSteps.reduce((max, step) => Math.max(max, step.order), -1) + 1;

  await prisma.microStep.create({
    data: {
      taskId: task.id,
      title: input.title,
      description: input.description ?? null,
      estimatedMinutes: input.estimatedMinutes,
      order: input.order ?? nextOrder,
    },
  });

  const updatedTask = await getOwnedTaskOrThrow(userId, task.id);
  return toTaskDto(updatedTask);
}

export async function updateMicroStep(
  userId: string,
  taskId: string,
  stepId: string,
  input: UpdateMicroStepInput,
) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const step = getMicroStepOrThrow(task, stepId);
  const data: Prisma.MicroStepUpdateInput = {};

  if (input.title !== undefined) {
    data.title = input.title;
  }

  if (input.description !== undefined) {
    data.description = input.description;
  }

  if (input.estimatedMinutes !== undefined) {
    data.estimatedMinutes = input.estimatedMinutes;
  }

  if (input.order !== undefined) {
    data.order = input.order;
  }

  if (Object.keys(data).length === 0) {
    return toTaskDto(task);
  }

  await prisma.microStep.update({
    where: { id: step.id },
    data,
  });

  const updatedTask = await getOwnedTaskOrThrow(userId, task.id);
  return toTaskDto(updatedTask);
}

export async function deleteMicroStep(userId: string, taskId: string, stepId: string) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const step = getMicroStepOrThrow(task, stepId);

  await prisma.microStep.delete({ where: { id: step.id } });

  const updatedTask = await getOwnedTaskOrThrow(userId, task.id);
  return toTaskDto(updatedTask);
}

export async function setMicroStepCompletion(
  userId: string,
  taskId: string,
  stepId: string,
  isCompleted: boolean,
) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const step = getMicroStepOrThrow(task, stepId);

  if (step.isCompleted === isCompleted) {
    return toTaskDto(task);
  }

  const now = new Date();

  await prisma.$transaction(async (transaction) => {
    await transaction.microStep.update({
      where: { id: step.id },
      data: {
        isCompleted,
        completedAt: isCompleted ? now : null,
      },
    });

    if (isCompleted && task.status === 'PENDING') {
      await transaction.task.update({
        where: { id: task.id },
        data: { status: 'IN_PROGRESS' },
      });
    }

    if (!isCompleted && task.status === 'COMPLETED') {
      await transaction.task.update({
        where: { id: task.id },
        data: { status: 'IN_PROGRESS', completedAt: null },
      });
    }
  });

  const updatedTask = await getOwnedTaskOrThrow(userId, task.id);
  return toTaskDto(updatedTask);
}

function parseSimplifyResponse(rawText: string) {
  try {
    const json = extractJsonObject(rawText);
    const parsed = aiSimplifyStepSchema.safeParse(json);
    if (!parsed.success) {
      return {
        success: false as const,
        issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      };
    }
    return { success: true as const, data: parsed.data };
  } catch (error) {
    return {
      success: false as const,
      issues: [error instanceof Error ? error.message : 'Respons AI tidak valid'],
    };
  }
}

export async function simplifyMicroStep(
  userId: string,
  taskId: string,
  stepId: string,
  input: SimplifyMicroStepInput,
) {
  const task = await getOwnedTaskOrThrow(userId, taskId);
  const targetStep = getMicroStepOrThrow(task, stepId);

  if (targetStep.isCompleted) {
    throw new AppError(409, 'MICRO_STEP_ALREADY_COMPLETED', 'Micro-step yang sudah selesai tidak dapat dipecah lagi');
  }

  const timeZone = resolveTimeZone(input.timezone);
  const behaviorProfile = await getUserBehaviorProfile(userId, timeZone);
  const provider = getAiProvider();
  const systemPrompt = buildStepSimplifySystemPrompt();
  const userPrompt = buildStepSimplifyUserPrompt({
    taskTitle: task.title,
    taskCategory: task.category,
    stepTitle: targetStep.title,
    stepMinutes: targetStep.estimatedMinutes,
    reason: input.reason,
    behaviorProfileSummary: behaviorProfile.promptSummary,
  });

  const preferredModel = env.GEMINI_FALLBACK_MODEL.trim() || undefined;
  const firstGen = await provider.generateWithMeta({
    systemPrompt,
    userPrompt,
    rawInput: targetStep.title,
    preferredModel,
    taskType: 'simplify_step',
  });

  let parsed = parseSimplifyResponse(firstGen.text);
  let totalLatencyMs = firstGen.latencyMs;
  let attempts = 1;
  let modelUsed = firstGen.modelUsed;
  let fallbackUsed = firstGen.fallbackUsed;

  if (!parsed.success) {
    attempts = 2;
    const repairPrompt = [
      'Respons sebelumnya tidak valid. Perbaiki error berikut dan balas HANYA JSON valid:',
      ...parsed.issues.map((issue) => `- ${issue}`),
      '',
      `Respons sebelumnya: ${truncate(firstGen.text, 1500)}`,
      '',
      userPrompt,
    ].join('\n');

    const repairGen = await provider.generateWithMeta({
      systemPrompt,
      userPrompt: repairPrompt,
      rawInput: targetStep.title,
      preferredModel,
      taskType: 'simplify_step',
    });

    totalLatencyMs += repairGen.latencyMs;
    modelUsed = repairGen.modelUsed;
    fallbackUsed = fallbackUsed || repairGen.fallbackUsed;
    parsed = parseSimplifyResponse(repairGen.text);

    if (!parsed.success) {
      throw new AppError(
        502,
        'AI_INVALID_RESPONSE',
        'AI tidak mengembalikan format pemecahan langkah yang valid',
        { issues: parsed.issues },
      );
    }
  }

  const newSteps = parsed.data.steps;
  const insertDelta = newSteps.length - 1;

  await prisma.$transaction(async (transaction) => {
    await transaction.focusSession.updateMany({
      where: { microStepId: targetStep.id, status: 'ACTIVE' },
      data: { microStepId: null },
    });

    if (insertDelta > 0) {
      await transaction.microStep.updateMany({
        where: {
          taskId: task.id,
          order: { gt: targetStep.order },
        },
        data: {
          order: { increment: insertDelta },
        },
      });
    }

    await transaction.microStep.delete({ where: { id: targetStep.id } });

    await transaction.microStep.createMany({
      data: newSteps.map((step, index) => ({
        taskId: task.id,
        title: step.title,
        description: null,
        estimatedMinutes: step.estimatedMinutes,
        order: targetStep.order + index,
      })),
    });
  });

  const updatedTask = await getOwnedTaskOrThrow(userId, task.id);

  return {
    task: toTaskDto(updatedTask),
    meta: {
      simplifiedStepTitle: targetStep.title,
      createdStepsCount: newSteps.length,
      encouragement: parsed.data.encouragement,
      telemetry: {
        provider: provider.name,
        modelUsed,
        fallbackUsed,
        latencyMs: totalLatencyMs,
        attempts,
      },
    },
  };
}
