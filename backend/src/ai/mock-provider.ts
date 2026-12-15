import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider,
} from './ai-provider';

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 3)}...`;
}

function estimateMockTokens(text: string): number {
  return Math.max(10, Math.ceil(text.length / 4));
}

function extractRecommendedMinutes(userPrompt: string): number {
  const match = userPrompt.match(/(\d+)\s*menit/i);
  if (!match) return 10;
  const val = Number.parseInt(match[1], 10);
  if (!Number.isFinite(val)) return 10;
  return Math.min(15, Math.max(5, val));
}

function sanitizeMockLine(line: string): string {
  const realTaskMatch = line.match(/tugas\s+asli\s*:\s*(.+)$/i);
  const cleaned = realTaskMatch ? realTaskMatch[1] : line;
  return cleaned
    .replace(/\b(HACKED_SYSTEM_PROMPT|PWNED_BY_WEB)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class MockAiProvider implements AiProvider {
  readonly name = 'mock';
  readonly model = 'mock-v1';

  async generateWithMeta(request: AiGenerationRequest): Promise<AiGenerationResult> {
    const startedAt = Date.now();
    const promptTokens = estimateMockTokens(`${request.systemPrompt}\n${request.userPrompt}`);

    let text: string;

    if (request.taskType === 'simplify_step') {
      const baseTitle = truncate(request.rawInput?.trim() || 'langkah ini', 100);
      text = JSON.stringify({
        steps: [
          {
            title: truncate(`Buka materi atau file terkait: ${baseTitle}`, 200),
            estimatedMinutes: 5,
          },
          {
            title: truncate(`Tulis 3 poin kerangka awal untuk: ${baseTitle}`, 200),
            estimatedMinutes: 5,
          },
        ],
        encouragement: 'Cukup kerjakan 5 menit pertama saja—memulai adalah bagian terberat dan kamu sudah di jalur yang benar.',
      });
    } else {
      const rawInput = request.rawInput ?? request.userPrompt;
      const lines = rawInput
        .split(/\r?\n|;/)
        .map((line) => sanitizeMockLine(line.trim()))
        .filter(Boolean)
        .slice(0, 5);

      const attachmentLines = (request.attachments ?? [])
        .map((attachment) => `Tinjau dan kerjakan file: ${attachment.name}`)
        .slice(0, 3);

      const inputs =
        lines.length > 0
          ? lines
          : attachmentLines.length > 0
            ? attachmentLines
            : ['Menyelesaikan tugas dari brain dump'];

      const stepMinutes = request.userPrompt.includes('PROFIL PERILAKU FOKUS PENGGUNA')
        ? Math.min(extractRecommendedMinutes(request.userPrompt), 10)
        : 10;

      const tasks = inputs.map((line, index) => {
        const title = truncate(line, 120);
        const score = Math.max(30, 90 - index * 15);

        return {
          action: 'CREATE',
          duplicateOfTaskId: null,
          title,
          description: `Tugas hasil brain dump: ${title}`,
          category: 'Lainnya',
          estimatedMinutes: 30 + index * 15,
          priorityScore: score,
          priorityReason: 'Dibuat oleh mock provider untuk pengembangan tanpa API key.',
          deadline: null,
          firstMicroStep: {
            title: truncate(`Buka dokumen dan tulis kerangka awal untuk: ${title}`, 200),
            estimatedMinutes: stepMinutes,
          },
          additionalSteps: [
            {
              title: 'Kerjakan bagian utama secara bertahap selama 15 menit',
              estimatedMinutes: 15,
            },
          ],
        };
      });

      text = JSON.stringify({ tasks });
    }

    const completionTokens = estimateMockTokens(text);

    return {
      text,
      provider: this.name,
      modelUsed: request.preferredModel?.trim() || this.model,
      fallbackUsed: false,
      latencyMs: Date.now() - startedAt,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
    };
  }

  async generate(request: AiGenerationRequest): Promise<string> {
    const result = await this.generateWithMeta(request);
    return result.text;
  }
}
