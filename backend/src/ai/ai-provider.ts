export interface AiInlineAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface AiTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AiGenerationResult {
  text: string;
  provider: string;
  modelUsed: string;
  fallbackUsed: boolean;
  latencyMs: number;
  usage?: AiTokenUsage;
}

export interface AiGenerationRequest {
  systemPrompt: string;
  userPrompt: string;
  rawInput?: string;
  attachments?: AiInlineAttachment[];
  preferredModel?: string;
  taskType?: 'brain_dump' | 'simplify_step';
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generate(request: AiGenerationRequest): Promise<string>;
  generateWithMeta(request: AiGenerationRequest): Promise<AiGenerationResult>;
}
