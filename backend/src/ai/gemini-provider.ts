import { AppError } from '../lib/errors';
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProvider,
  AiTokenUsage,
} from './ai-provider';

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
    finishReason?: string;
  }>;
  promptFeedback?: {
    blockReason?: string;
  };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

const TRANSIENT_STATUS_CODES = new Set([500, 502, 503, 504]);

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength)}...`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseUsage(metadata?: GeminiResponse['usageMetadata']): AiTokenUsage | undefined {
  if (!metadata) return undefined;
  return {
    ...(typeof metadata.promptTokenCount === 'number' ? { promptTokens: metadata.promptTokenCount } : {}),
    ...(typeof metadata.candidatesTokenCount === 'number'
      ? { completionTokens: metadata.candidatesTokenCount }
      : {}),
    ...(typeof metadata.totalTokenCount === 'number' ? { totalTokens: metadata.totalTokenCount } : {}),
  };
}

export class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fallbackModel?: string,
  ) {}

  private async generateWithModel(
    targetModel: string,
    request: AiGenerationRequest,
  ): Promise<{ text: string; modelUsed: string; usage?: AiTokenUsage }> {
    const cleanModel = targetModel.replace(/^models\//, '');
    const url = `${this.baseUrl.replace(/\/+$/, '')}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
    const maxAttempts = 2;
    let lastError: AppError | undefined;

    const userParts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [{ text: request.userPrompt }];

    for (const attachment of request.attachments ?? []) {
      userParts.push({
        inlineData: {
          mimeType: attachment.mimeType,
          data: attachment.dataBase64,
        },
      });
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: request.systemPrompt }],
            },
            contents: [
              {
                role: 'user',
                parts: userParts,
              },
            ],
            generationConfig: {
              temperature: 0.2,
              topP: 0.95,
              maxOutputTokens: 8192,
              responseMimeType: 'application/json',
            },
          }),
          signal: controller.signal,
        });

        const rawBody = await response.text();

        if (!response.ok) {
          if (response.status === 429) {
            throw new AppError(
              429,
              'AI_RATE_LIMITED',
              'Batas permintaan AI per menit tercapai. Tunggu 30–60 detik lalu coba lagi.',
            );
          }

          let upstreamMessage: string | undefined;
          try {
            const parsed = JSON.parse(rawBody) as { error?: { message?: string } };
            upstreamMessage = parsed.error?.message;
          } catch {
            upstreamMessage = undefined;
          }

          lastError = new AppError(
            502,
            'AI_UPSTREAM_ERROR',
            upstreamMessage
              ? `Gemini API (${cleanModel}): ${truncate(upstreamMessage, 300)}`
              : `Gemini API (${cleanModel}) merespons dengan status ${response.status}`,
          );

          if (TRANSIENT_STATUS_CODES.has(response.status) && attempt < maxAttempts) {
            await sleep(800);
            continue;
          }

          throw lastError;
        }

        let payload: GeminiResponse;
        try {
          payload = JSON.parse(rawBody) as GeminiResponse;
        } catch {
          throw new AppError(502, 'AI_INVALID_RESPONSE', 'Respons Gemini bukan JSON yang valid');
        }

        if (payload.promptFeedback?.blockReason) {
          throw new AppError(
            502,
            'AI_BLOCKED',
            `Gemini menolak memproses input (${payload.promptFeedback.blockReason})`,
          );
        }

        const candidate = payload.candidates?.[0];
        if (candidate?.finishReason === 'SAFETY') {
          throw new AppError(502, 'AI_BLOCKED', 'Gemini menolak memproses input karena kebijakan keamanan');
        }

        const text = (candidate?.content?.parts ?? [])
          .filter((part) => part.thought !== true)
          .map((part) => part.text ?? '')
          .join('')
          .trim();

        if (!text) {
          throw new AppError(502, 'AI_EMPTY_RESPONSE', 'Gemini tidak mengembalikan konten');
        }

        return {
          text,
          modelUsed: cleanModel,
          usage: parseUsage(payload.usageMetadata),
        };
      } catch (error) {
        if (error instanceof AppError) {
          if (error.code === 'AI_RATE_LIMITED' || error.code === 'AI_BLOCKED') {
            throw error;
          }
          lastError = error;
        } else if (
          typeof error === 'object' &&
          error !== null &&
          'name' in error &&
          error.name === 'AbortError'
        ) {
          lastError = new AppError(504, 'AI_TIMEOUT', `Permintaan ke ${cleanModel} melebihi batas waktu`);
          if (attempt < maxAttempts) {
            await sleep(800);
            continue;
          }
        } else {
          lastError = new AppError(502, 'AI_UPSTREAM_ERROR', `Gagal menghubungi Gemini API (${cleanModel})`);
          if (attempt < maxAttempts) {
            await sleep(800);
            continue;
          }
        }

        throw lastError;
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError ?? new AppError(502, 'AI_UPSTREAM_ERROR', 'Gagal menghubungi Gemini API');
  }

  async generateWithMeta(request: AiGenerationRequest): Promise<AiGenerationResult> {
    const startedAt = Date.now();
    const rawOrder = request.preferredModel
      ? [request.preferredModel, this.model, this.fallbackModel]
      : [this.model, this.fallbackModel];

    const models = Array.from(
      new Set(rawOrder.filter((m): m is string => Boolean(m && m.trim()))),
    );

    let firstError: unknown;

    for (let i = 0; i < models.length; i++) {
      try {
        const result = await this.generateWithModel(models[i], request);
        return {
          text: result.text,
          provider: this.name,
          modelUsed: result.modelUsed,
          fallbackUsed: i > 0,
          latencyMs: Date.now() - startedAt,
          usage: result.usage,
        };
      } catch (error) {
        if (error instanceof AppError && (error.code === 'AI_RATE_LIMITED' || error.code === 'AI_BLOCKED')) {
          throw error;
        }
        if (i === 0) {
          firstError = error;
        }
      }
    }

    throw firstError instanceof Error
      ? firstError
      : new AppError(502, 'AI_UPSTREAM_ERROR', 'Gagal menghubungi Gemini API');
  }

  async generate(request: AiGenerationRequest): Promise<string> {
    const result = await this.generateWithMeta(request);
    return result.text;
  }
}
