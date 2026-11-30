export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the input object. */
  schema: { type: 'object'; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface LlmReply {
  text: string;
  toolCalls: ToolCall[];
  stop: 'done' | 'tools' | 'length' | 'refusal';
  /** The provider's own turn, replayed untouched: models reject edited reasoning blocks. */
  raw?: unknown;
}

export interface ToolResult {
  id: string;
  name: string;
  content: string;
  isError: boolean;
}

export type ChatMsg =
  | { role: 'user'; text: string }
  | { role: 'assistant'; reply: LlmReply }
  | { role: 'tool'; results: ToolResult[]; text: string };

export interface LlmRequest {
  system: string;
  messages: readonly ChatMsg[];
  tools: readonly ToolSpec[];
  image?: Blob | undefined;
}

export interface LlmClient {
  complete(req: LlmRequest): Promise<LlmReply>;
}
