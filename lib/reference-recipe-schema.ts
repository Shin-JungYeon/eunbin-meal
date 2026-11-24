import {z} from 'zod';

// 참고 레시피: 사용자가 준 자료(글·사진·링크·유튜브)에서 레시피를 뽑아내는 API의 요청/응답 모양.

export const SOURCE_TYPES = ['text', 'image', 'link', 'youtube'] as const satisfies readonly string[];
export type SourceType = (typeof SOURCE_TYPES)[number];

const MAX_IMAGES = 4;
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_TOTAL_IMAGE_CHARS = 4_000_000;

const noteField = z.string().max(300).optional();

/** http(s) URL만 허용한다 (SSRF 방지: javascript:/file:/내부망 스킴 등을 서버가 그대로 fetch하지 않도록). */
const httpUrlField = z
  .string()
  .min(1)
  .max(500)
  .url()
  .refine(
    (url) => {
      try {
        const protocol = new URL(url).protocol;
        return protocol === 'http:' || protocol === 'https:';
      } catch {
        return false;
      }
    },
    {message: 'http 또는 https로 시작하는 URL만 사용할 수 있어요.'},
  );

const TextRequestSchema = z.object({
  sourceType: z.literal('text'),
  text: z.string().min(1).max(4000),
  note: noteField,
});

const ImageRequestSchema = z
  .object({
    sourceType: z.literal('image'),
    imageDataUrls: z.array(z.string().max(MAX_IMAGE_CHARS)).min(1).max(MAX_IMAGES),
    note: noteField,
  })
  .refine(
    (req) => req.imageDataUrls.reduce((sum, url) => sum + url.length, 0) <= MAX_TOTAL_IMAGE_CHARS,
    {message: '사진 전체 용량이 너무 큽니다', path: ['imageDataUrls']},
  );

const LinkRequestSchema = z.object({
  sourceType: z.literal('link'),
  url: httpUrlField,
  note: noteField,
});

const YoutubeRequestSchema = z.object({
  sourceType: z.literal('youtube'),
  url: httpUrlField,
  note: noteField,
});

/** 브라우저 → API 요청 본문. sourceType에 따라 필요한 필드가 다르다. */
export const ReferenceRecipeRequestSchema = z.discriminatedUnion('sourceType', [
  TextRequestSchema,
  ImageRequestSchema,
  LinkRequestSchema,
  YoutubeRequestSchema,
]);

export type ReferenceRecipeRequest = z.infer<typeof ReferenceRecipeRequestSchema>;

/** Claude가 채울 구조화 출력 형식: 자료에서 추출한 레시피 */
export const ExtractedRecipeSchema = z.object({
  title: z.string(),
  summary: z.string(),
  mainIngredients: z.array(z.string()),
  steps: z.array(z.string()),
  note: z.string(),
});

export type ExtractedRecipe = z.infer<typeof ExtractedRecipeSchema>;

export type ReferenceRecipeResponse = {ok: true; recipe: ExtractedRecipe} | {ok: false; error: string};
