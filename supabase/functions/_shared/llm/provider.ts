import type { z } from 'zod';

/** An image handed to the model alongside the prompt. */
export interface ImagePart {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  base64: string;
}

/**
 * A PDF handed to the model whole, for it to read the way a person would —
 * handwriting included. Gemini, Claude and GPT read PDFs natively; through
 * OpenRouter a model that cannot is given the file's OCR instead.
 */
export interface FilePart {
  mimeType: 'application/pdf';
  base64: string;
  filename: string;
}

export interface StructuredRequest<T> {
  system: string;
  user: string;
  /** Optional vision input; providers that cannot use it will simply ignore it. */
  images?: readonly ImagePart[];
  /** Optional documents (PDF), sent after the images. */
  files?: readonly FilePart[];
  /** Validated after generation — provider output is never trusted as-is. */
  schema: z.ZodType<T>;
  schemaName: string;
  /**
   * This request's own output limit, when it needs less than the deployment's.
   * Every output token is paid for up front at the worst case, so a reader
   * that writes a page should not reserve for a book.
   */
  maxOutputTokens?: number;
  /**
   * When the answer fails `schema` as a whole: keep the parts that pass on
   * their own. Returns null when there is nothing worth keeping.
   */
  salvage?: (json: unknown) => { data: T; droppedItems: number } | null;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  /** Tokens the answer took, as the provider counted them; null when it did not say. */
  outputTokens: number | null;
  /**
   * The provider refused the thinking level asked for, and the answer came
   * from the model's own default instead.
   */
  effortIgnored?: boolean;
}

export type LlmProviderName = 'openai' | 'openrouter' | 'gemini';

export interface LlmProvider {
  readonly name: LlmProviderName;
  generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
}
