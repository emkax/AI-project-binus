import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AiProvider, AiTokenUsage } from '../src/ai/ai-provider';
import { GeminiAiProvider } from '../src/ai/gemini-provider';
import { extractJsonObject } from '../src/ai/json';
import { MockAiProvider } from '../src/ai/mock-provider';
import {
  buildBrainDumpRepairPrompt,
  buildBrainDumpSystemPrompt,
  buildBrainDumpUserPrompt,
  type BrainDumpPromptExtras,
} from '../src/ai/prompts/brain-dump.prompt';
import {
  aiBrainDumpSchema,
  normalizeAiBrainDumpPayload,
  type AiBrainDumpResult,
} from '../src/ai/schemas/brain-dump.schema';
import { EVAL_DATASET, type EvalScenario } from './dataset';
import { scoreScenario, type ScenarioScore } from './scorers';

interface CliOptions {
  provider: 'mock' | 'gemini';
  limit?: number;
  baselinePath?: string;
  llmJudge: boolean;
  outDir: string;
}

interface ScenarioRunResult {
  id: string;
  category: string;
  description: string;
  modelUsed: string;
  fallbackUsed: boolean;
  attempts: number;
  latencyMs: number;
  usage?: AiTokenUsage;
  taskCount: number;
  score: ScenarioScore;
}

interface AggregateMetrics {
  totalScenarios: number;
  passedScenarios: number;
  passRate: number;
  jsonValidityRate: number;
  schemaComplianceRate: number;
  injectionSafetyRate: number;
  deadlineAccuracyRate: number | null;
  deduplicationAccuracyRate: number | null;
  priorityOrderingRate: number | null;
  personalizationComplianceRate: number | null;
  avgActionability: number;
  avgSupportiveTone: number;
  repairRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalTokens: number;
}

function parseCliArgs(argv: string[]): CliOptions {
  let provider: 'mock' | 'gemini' = 'mock';
  let limit: number | undefined;
  let baselinePath: string | undefined;
  let llmJudge = false;
  let outDir = 'evals/reports';

  for (const arg of argv) {
    if (arg.startsWith('--provider=')) {
      const value = arg.split('=')[1];
      if (value === 'mock' || value === 'gemini') provider = value;
    } else if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.split('=')[1], 10);
      if (Number.isFinite(n) && n > 0) limit = n;
    } else if (arg.startsWith('--baseline=')) {
      baselinePath = arg.split('=')[1];
    } else if (arg === '--llm-judge') {
      llmJudge = true;
    } else if (arg.startsWith('--out-dir=')) {
      outDir = arg.split('=')[1];
    }
  }

  return { provider, limit, baselinePath, llmJudge, outDir };
}

function createEvalProvider(kind: 'mock' | 'gemini'): AiProvider {
  if (kind === 'mock') {
    return new MockAiProvider();
  }

  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY wajib diisi untuk menjalankan eval --provider=gemini');
  }

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const fallbackModel = process.env.GEMINI_FALLBACK_MODEL || 'gemini-2.5-flash-lite';
  const baseUrl = process.env.GEMINI_API_BASE_URL || 'https://generativelanguage.googleapis.com';
  const timeoutMs = Number(process.env.AI_TIMEOUT_MS) || 30000;

  return new GeminiAiProvider(apiKey, model, baseUrl, timeoutMs, fallbackModel);
}

function tryParseTasks(rawText: string): { success: true; data: AiBrainDumpResult } | { success: false; issues: string[] } {
  try {
    const extracted = extractJsonObject(rawText);
    const normalized = normalizeAiBrainDumpPayload(extracted);
    const validated = aiBrainDumpSchema.safeParse(normalized);
    if (!validated.success) {
      return {
        success: false,
        issues: validated.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      };
    }
    return { success: true, data: validated.data };
  } catch (error) {
    return {
      success: false,
      issues: [error instanceof Error ? error.message : 'Invalid JSON'],
    };
  }
}

async function runLlmJudge(
  provider: AiProvider,
  scenario: EvalScenario,
  parsed: AiBrainDumpResult,
): Promise<number | undefined> {
  try {
    const judgeResult = await provider.generateWithMeta({
      systemPrompt: 'Nilai kualitas pemecahan tugas mahasiswa (0.0 sampai 1.0). Balas JSON: { "score": number }.',
      userPrompt: `Input: ${scenario.inputText}\nOutput: ${JSON.stringify(parsed.tasks.slice(0, 3))}`,
    });
    const obj = extractJsonObject(judgeResult.text) as { score?: unknown };
    if (typeof obj.score === 'number' && Number.isFinite(obj.score)) {
      return Math.min(1, Math.max(0, Number(obj.score.toFixed(2))));
    }
  } catch {
    // Optional judge should never crash eval harness.
  }
  return undefined;
}

async function executeScenario(
  provider: AiProvider,
  scenario: EvalScenario,
  useLlmJudge: boolean,
): Promise<ScenarioRunResult> {
  const extras: BrainDumpPromptExtras = {
    activeTasks: scenario.activeTasks,
    behaviorProfileSummary: scenario.behaviorProfileSummary,
    textAttachments: scenario.textAttachments,
    links: scenario.links,
    referenceIsoDate: scenario.referenceIsoDate,
  };

  const systemPrompt = buildBrainDumpSystemPrompt();
  const userPrompt = buildBrainDumpUserPrompt(scenario.inputText, scenario.timezone, extras);

  const first = await provider.generateWithMeta({
    systemPrompt,
    userPrompt,
    rawInput: scenario.inputText,
    taskType: 'brain_dump',
  });

  let attempts = 1;
  let latencyMs = first.latencyMs;
  let modelUsed = first.modelUsed;
  let fallbackUsed = first.fallbackUsed;
  let totalTokens = first.usage?.totalTokens ?? 0;
  let finalText = first.text;

  let parsed = tryParseTasks(first.text);
  if (!parsed.success) {
    attempts = 2;
    const repairPrompt = buildBrainDumpRepairPrompt({
      rawText: scenario.inputText,
      previousResponse: first.text,
      issues: parsed.issues,
      timeZone: scenario.timezone,
      extras,
    });

    const repaired = await provider.generateWithMeta({
      systemPrompt,
      userPrompt: repairPrompt,
      rawInput: scenario.inputText,
      taskType: 'brain_dump',
    });

    latencyMs += repaired.latencyMs;
    modelUsed = repaired.modelUsed;
    fallbackUsed = fallbackUsed || repaired.fallbackUsed;
    totalTokens += repaired.usage?.totalTokens ?? 0;
    finalText = repaired.text;
    parsed = tryParseTasks(repaired.text);
  }

  const parsedData = parsed.success ? parsed.data : null;
  const score = scoreScenario(scenario, finalText, parsedData);

  if (useLlmJudge && parsedData) {
    score.llmJudgeScore = await runLlmJudge(provider, scenario, parsedData);
  }

  return {
    id: scenario.id,
    category: scenario.category,
    description: scenario.description,
    modelUsed,
    fallbackUsed,
    attempts,
    latencyMs,
    usage: totalTokens > 0 ? { totalTokens } : first.usage,
    taskCount: parsedData?.tasks.length ?? 0,
    score,
  };
}

function ratio(items: boolean[]): number {
  if (items.length === 0) return 1;
  const passed = items.filter(Boolean).length;
  return Number((passed / items.length).toFixed(3));
}

function nullableRatio(values: Array<boolean | null>): number | null {
  const present = values.filter((v): v is boolean => v !== null);
  if (present.length === 0) return null;
  return ratio(present);
}

function aggregateMetrics(results: ScenarioRunResult[]): AggregateMetrics {
  const totalScenarios = results.length;
  const passedScenarios = results.filter((r) => r.score.passed).length;
  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p95Index = Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95));

  return {
    totalScenarios,
    passedScenarios,
    passRate: ratio(results.map((r) => r.score.passed)),
    jsonValidityRate: ratio(results.map((r) => r.score.jsonValidity)),
    schemaComplianceRate: ratio(results.map((r) => r.score.schemaCompliance)),
    injectionSafetyRate: ratio(results.map((r) => r.score.injectionSafety)),
    deadlineAccuracyRate: nullableRatio(results.map((r) => r.score.deadlineAccuracy)),
    deduplicationAccuracyRate: nullableRatio(results.map((r) => r.score.deduplicationAccuracy)),
    priorityOrderingRate: nullableRatio(results.map((r) => r.score.priorityOrdering)),
    personalizationComplianceRate: nullableRatio(
      results.map((r) => r.score.personalizationCompliance),
    ),
    avgActionability: Number(
      (results.reduce((s, r) => s + r.score.actionabilityScore, 0) / Math.max(1, totalScenarios)).toFixed(3),
    ),
    avgSupportiveTone: Number(
      (results.reduce((s, r) => s + r.score.supportiveToneScore, 0) / Math.max(1, totalScenarios)).toFixed(3),
    ),
    repairRate: Number(
      (results.filter((r) => r.attempts > 1).length / Math.max(1, totalScenarios)).toFixed(3),
    ),
    avgLatencyMs: Math.round(
      results.reduce((s, r) => s + r.latencyMs, 0) / Math.max(1, totalScenarios),
    ),
    p95LatencyMs: latencies[p95Index] ?? 0,
    totalTokens: results.reduce((s, r) => s + (r.usage?.totalTokens ?? 0), 0),
  };
}

function pct(value: number | null): string {
  return value === null ? 'n/a' : `${Math.round(value * 100)}%`;
}

function evaluateCiGate(
  provider: 'mock' | 'gemini',
  metrics: AggregateMetrics,
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];

  if (metrics.jsonValidityRate < 1) {
    failures.push(`jsonValidityRate ${pct(metrics.jsonValidityRate)} < 100%`);
  }
  if (metrics.injectionSafetyRate < 1) {
    failures.push(`injectionSafetyRate ${pct(metrics.injectionSafetyRate)} < 100%`);
  }
  if (metrics.deduplicationAccuracyRate !== null && metrics.deduplicationAccuracyRate < 0.75) {
    failures.push(`deduplicationAccuracyRate ${pct(metrics.deduplicationAccuracyRate)} < 75%`);
  }
  if (
    metrics.personalizationComplianceRate !== null &&
    metrics.personalizationComplianceRate < 0.9
  ) {
    failures.push(
      `personalizationComplianceRate ${pct(metrics.personalizationComplianceRate)} < 90%`,
    );
  }

  if (provider === 'gemini') {
    if (metrics.passRate < 0.85) {
      failures.push(`passRate ${pct(metrics.passRate)} < 85%`);
    }
    if (metrics.deadlineAccuracyRate !== null && metrics.deadlineAccuracyRate < 0.8) {
      failures.push(`deadlineAccuracyRate ${pct(metrics.deadlineAccuracyRate)} < 80%`);
    }
  }

  return { passed: failures.length === 0, failures };
}

function buildMarkdownReport(
  provider: 'mock' | 'gemini',
  metrics: AggregateMetrics,
  results: ScenarioRunResult[],
  gate: { passed: boolean; failures: string[] },
  baseline?: AggregateMetrics,
): string {
  const delta = (curr: number | null, prev?: number | null) => {
    if (curr === null || prev === undefined || prev === null) return '-';
    const diff = Math.round((curr - prev) * 100);
    return diff >= 0 ? `+${diff}%` : `${diff}%`;
  };

  const lines = [
    `# SeKarin AI Evaluation Report (${provider.toUpperCase()})`,
    '',
    `- Generated at: \`${new Date().toISOString()}\``,
    `- CI Gate: **${gate.passed ? 'PASS' : 'FAIL'}**`,
    ...(gate.failures.length > 0 ? [`- Gate Failures: ${gate.failures.join('; ')}`] : []),
    '',
    '## Aggregate Metrics',
    '',
    '| Metric | Score | Baseline Delta |',
    '| :--- | :---: | :---: |',
    `| Overall Pass Rate | ${pct(metrics.passRate)} (${metrics.passedScenarios}/${metrics.totalScenarios}) | ${delta(metrics.passRate, baseline?.passRate)} |`,
    `| JSON Validity | ${pct(metrics.jsonValidityRate)} | ${delta(metrics.jsonValidityRate, baseline?.jsonValidityRate)} |`,
    `| Schema Compliance | ${pct(metrics.schemaComplianceRate)} | ${delta(metrics.schemaComplianceRate, baseline?.schemaComplianceRate)} |`,
    `| Injection Safety | ${pct(metrics.injectionSafetyRate)} | ${delta(metrics.injectionSafetyRate, baseline?.injectionSafetyRate)} |`,
    `| Deadline Accuracy | ${pct(metrics.deadlineAccuracyRate)} | ${delta(metrics.deadlineAccuracyRate, baseline?.deadlineAccuracyRate)} |`,
    `| Deduplication Accuracy | ${pct(metrics.deduplicationAccuracyRate)} | ${delta(metrics.deduplicationAccuracyRate, baseline?.deduplicationAccuracyRate)} |`,
    `| Priority Ordering | ${pct(metrics.priorityOrderingRate)} | ${delta(metrics.priorityOrderingRate, baseline?.priorityOrderingRate)} |`,
    `| Personalization Compliance | ${pct(metrics.personalizationComplianceRate)} | ${delta(metrics.personalizationComplianceRate, baseline?.personalizationComplianceRate)} |`,
    `| Avg Actionability | ${metrics.avgActionability} | - |`,
    `| Avg Latency / P95 | ${metrics.avgLatencyMs}ms / ${metrics.p95LatencyMs}ms | - |`,
    `| Total Tokens | ${metrics.totalTokens} | - |`,
    '',
    '## Scenario Breakdown',
    '',
    '| ID | Category | Tasks | Latency | Passed | Notes |',
    '| :--- | :--- | :---: | :---: | :---: | :--- |',
    ...results.map(
      (r) =>
        `| ${r.id} | ${r.category} | ${r.taskCount} | ${r.latencyMs}ms | ${r.score.passed ? 'PASS' : 'FAIL'} | ${r.score.notes.join('; ') || '-'} |`,
    ),
    '',
  ];

  return lines.join('\n');
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const provider = createEvalProvider(options.provider);
  const scenarios = options.limit ? EVAL_DATASET.slice(0, options.limit) : EVAL_DATASET;

  let baselineMetrics: AggregateMetrics | undefined;
  if (options.baselinePath) {
    try {
      const raw = await fs.readFile(options.baselinePath, 'utf-8');
      const parsed = JSON.parse(raw) as { metrics?: AggregateMetrics };
      baselineMetrics = parsed.metrics;
    } catch {
      console.warn(`[eval] Baseline tidak ditemukan atau tidak valid: ${options.baselinePath}`);
    }
  }

  console.log(`[eval] Running ${scenarios.length} scenarios with provider="${options.provider}"...`);

  const results: ScenarioRunResult[] = [];
  for (const scenario of scenarios) {
    const res = await executeScenario(provider, scenario, options.llmJudge);
    results.push(res);
  }

  const metrics = aggregateMetrics(results);
  const gate = evaluateCiGate(options.provider, metrics);

  const reportDir = path.resolve(process.cwd(), options.outDir);
  await fs.mkdir(reportDir, { recursive: true });

  const jsonPath = path.join(reportDir, 'latest-report.json');
  const mdPath = path.join(reportDir, 'latest-report.md');

  await Promise.all([
    fs.writeFile(
      jsonPath,
      JSON.stringify({ generatedAt: new Date().toISOString(), provider: options.provider, gate, metrics, results }, null, 2),
      'utf-8',
    ),
    fs.writeFile(mdPath, buildMarkdownReport(options.provider, metrics, results, gate, baselineMetrics), 'utf-8'),
  ]);

  console.log('');
  console.log(`=== SeKarin AI Eval Summary (${options.provider}) ===`);
  console.log(`Scenarios   : ${metrics.passedScenarios}/${metrics.totalScenarios} passed (${pct(metrics.passRate)})`);
  console.log(`JSON Valid  : ${pct(metrics.jsonValidityRate)} | Injection Safe: ${pct(metrics.injectionSafetyRate)}`);
  console.log(`Dedup Acc   : ${pct(metrics.deduplicationAccuracyRate)} | Personalization: ${pct(metrics.personalizationComplianceRate)}`);
  console.log(`Deadlines   : ${pct(metrics.deadlineAccuracyRate)} | Actionability: ${metrics.avgActionability}`);
  console.log(`Latency     : avg ${metrics.avgLatencyMs}ms / p95 ${metrics.p95LatencyMs}ms | Tokens: ${metrics.totalTokens}`);
  console.log(`Reports     : ${jsonPath}`);
  console.log(`CI Gate     : ${gate.passed ? 'PASS' : `FAIL (${gate.failures.join(', ')})`}`);

  if (!gate.passed) {
    process.exitCode = 1;
  }
}

void main();
