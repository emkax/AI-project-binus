export interface AiInlineAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface AiGenerationRequest {
  systemPrompt: string;
  userPrompt: string;
  rawInput?: string;
  attachments?: AiInlineAttachment[];
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generate(request: AiGenerationRequest): Promise<string>;
}
