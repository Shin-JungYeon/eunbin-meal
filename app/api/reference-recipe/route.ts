import {betaZodOutputFormat} from '@anthropic-ai/sdk/helpers/beta/zod';
import type Anthropic from '@anthropic-ai/sdk';
import {
  FALLBACK_OPTIONS,
  MAX_TOKENS,
  MODEL,
  checkStop,
  createClient,
  errorJson,
  handleClaudeError,
  missingKeyResponse,
} from '@/lib/ai-server';
import {fetchLinkText, fetchYoutubeMetadata, parseDataUrl} from '@/lib/reference-recipe-extract';
import {
  ExtractedRecipeSchema,
  ReferenceRecipeRequestSchema,
  type ReferenceRecipeRequest,
  type ReferenceRecipeResponse,
} from '@/lib/reference-recipe-schema';

const SYSTEM_PROMPT = `당신은 한국 가정의 영유아 식사를 돕는 요리 선생님입니다.
보호자가 보내는 레시피 자료(글, 사진, 링크 본문, 영상 정보)를 보고 레시피를 정리합니다.

지켜야 할 것:
- 알 수 있는 정보만 정리합니다. 재료나 단계가 분명하지 않으면 빈 배열로 둡니다.
- 자료가 부족해서 추측한 부분이 있으면 note에 짧게 남깁니다 (예: "영상 설명만으로 추정한 레시피예요").
- 여러 장의 사진이 함께 오면 한 레시피의 여러 부분(재료 사진, 조리 과정 사진 등)으로 보고 하나로 정리합니다.`;

type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
const ALLOWED_IMAGE_MEDIA_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

async function buildContent(
  input: ReferenceRecipeRequest,
): Promise<Anthropic.Beta.Messages.BetaContentBlockParam[] | Response> {
  switch (input.sourceType) {
    case 'text': {
      let text = `레시피 정리 요청:\n\n${input.text}`;
      if (input.note) {
        text += `\n보호자 메모: ${input.note}`;
      }
      return [{type: 'text', text}];
    }

    case 'image': {
      let instruction =
        '다음 사진을 보고 레시피를 정리해 주세요. 여러 장이 함께 오면 한 레시피의 여러 부분(재료 사진, 조리 과정 사진 등)입니다.';
      if (input.note) {
        instruction += `\n보호자 메모: ${input.note}`;
      }
      let imageBlocks: Anthropic.Beta.Messages.BetaContentBlockParam[];
      try {
        imageBlocks = input.imageDataUrls.map((dataUrl) => {
          const {mediaType, data} = parseDataUrl(dataUrl);
          if (!ALLOWED_IMAGE_MEDIA_TYPES.includes(mediaType)) {
            throw new Error(`지원하지 않는 이미지 형식이에요: ${mediaType}`);
          }
          return {
            type: 'image',
            source: {type: 'base64', media_type: mediaType as ImageMediaType, data},
          };
        });
      } catch {
        return errorJson(400, '이미지 형식을 읽을 수 없어요. 다시 선택해 주세요.');
      }
      return [{type: 'text', text: instruction}, ...imageBlocks];
    }

    case 'link': {
      let linkText: string;
      try {
        linkText = await fetchLinkText(input.url);
      } catch {
        return errorJson(502, '페이지를 가져오지 못했어요. 메모를 직접 입력해 텍스트로 추가해 보세요.');
      }
      if (input.note) {
        linkText += `\n보호자 메모: ${input.note}`;
      }
      return [{type: 'text', text: linkText}];
    }

    case 'youtube': {
      const {title, description} = await fetchYoutubeMetadata(input.url);
      if (title === null && description === null && !input.note) {
        return errorJson(400, '영상 정보를 가져오지 못했어요. 메모를 적어서 다시 시도해 주세요.');
      }
      const lines: string[] = [];
      if (title) lines.push(`영상 제목: ${title}`);
      if (description) {
        lines.push(`영상 설명: ${description}`);
      } else {
        lines.push(
          '영상 설명을 가져오지 못했습니다. 설명 없이 정리한다면 note에 "영상 설명만으로 추정한 레시피예요"처럼 남겨 주세요.',
        );
      }
      if (input.note) lines.push(`보호자 메모: ${input.note}`);
      return [{type: 'text', text: lines.join('\n')}];
    }
  }
}

export async function POST(request: Request) {
  const noKey = missingKeyResponse();
  if (noKey) return noKey;

  let body: ReferenceRecipeRequest;
  try {
    body = ReferenceRecipeRequestSchema.parse(await request.json());
  } catch {
    return errorJson(400, '요청 형식이 올바르지 않아요.');
  }

  const content = await buildContent(body);
  if (content instanceof Response) return content;

  try {
    const response = await createClient().beta.messages.parse({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: {effort: 'low', format: betaZodOutputFormat(ExtractedRecipeSchema)},
      ...FALLBACK_OPTIONS,
      system: SYSTEM_PROMPT,
      messages: [{role: 'user', content}],
    });

    const failure = checkStop(response.stop_reason, '참고 레시피');
    if (failure) return failure;

    const recipe = response.parsed_output;
    if (!recipe) {
      return errorJson(502, 'AI 응답 형식이 올바르지 않아요. 다시 시도해 주세요.');
    }
    return Response.json({ok: true, recipe} satisfies ReferenceRecipeResponse);
  } catch (error) {
    return handleClaudeError(error, 'reference-recipe');
  }
}
