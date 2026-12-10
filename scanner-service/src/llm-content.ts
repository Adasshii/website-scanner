// The user message for one Claude call: images first, then the prompt. No
// package imports, so the root Vitest suite can test it
// (lib/scanner-llm-content.test.ts) without loading the Anthropic SDK.
//
// The shapes below match the SDK's base64 image block and text block, so
// llm.ts can pass the result straight to messages.create.

export const ALLOWED_MEDIA_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export type AllowedMediaType = (typeof ALLOWED_MEDIA_TYPES)[number];

export interface ImageInput {
  base64: string;
  mediaType: string;
}

export type UserContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: AllowedMediaType; data: string } };

export function normaliseMediaType(raw: string): AllowedMediaType {
  const cleaned = raw.toLowerCase().split(";")[0].trim();
  return (ALLOWED_MEDIA_TYPES as readonly string[]).includes(cleaned)
    ? (cleaned as AllowedMediaType)
    : "image/jpeg";
}

/**
 * Images first, then the text. Reversed, the model answers about the prompt
 * without having seen the screenshots. With more than one image, each gets an
 * "Image N:" label so the prompt can refer to image 1, 2 and 3.
 */
export function buildUserContent(prompt: string, images: readonly ImageInput[] = []): UserContentBlock[] {
  const content: UserContentBlock[] = [];
  const labelled = images.length > 1;
  images.forEach((image, index) => {
    if (labelled) content.push({ type: "text", text: `Image ${index + 1}:` });
    content.push({
      type: "image",
      source: { type: "base64", media_type: normaliseMediaType(image.mediaType), data: image.base64 },
    });
  });
  content.push({ type: "text", text: prompt });
  return content;
}
