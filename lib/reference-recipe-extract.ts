// 참고 레시피: 글/링크/유튜브 자료에서 텍스트와 메타데이터를 뽑아내는 순수 helper 모음.

const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

/** HTML에서 스크립트/스타일/태그를 제거하고 공백을 정리한 뒤 maxLength로 자른 텍스트를 반환한다. */
export function stripHtmlToText(html: string, maxLength: number): string {
  const withoutScriptsAndStyles = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const withoutTags = withoutScriptsAndStyles.replace(/<[^>]*>/g, ' ');
  const decoded = withoutTags.replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g, (entity) => HTML_ENTITIES[entity]);
  const collapsed = decoded.replace(/\s+/g, ' ').trim();
  return collapsed.slice(0, maxLength);
}

/** `<meta>` 태그에서 property(또는 name) 속성이 일치하는 첫 태그의 content를 찾는다. 속성 순서는 상관없다. */
export function extractMetaTagContent(html: string, property: string): string | null {
  const metaTagPattern = /<meta\b[^>]*>/gi;
  const metaTags = html.match(metaTagPattern) ?? [];

  for (const tag of metaTags) {
    const propertyMatch = tag.match(/(?:property|name)\s*=\s*"([^"]*)"|(?:property|name)\s*=\s*'([^']*)'/i);
    const contentMatch = tag.match(/content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i);
    const tagProperty = propertyMatch?.[1] ?? propertyMatch?.[2];
    const tagContent = contentMatch?.[1] ?? contentMatch?.[2];

    if (tagProperty === property && tagContent !== undefined) {
      return tagContent;
    }
  }

  return null;
}

/** `data:<mediaType>;base64,<data>` 형식의 데이터 URL을 분해한다. */
export function parseDataUrl(dataUrl: string): {mediaType: string; data: string} {
  const match = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!match) {
    throw new Error('이미지 형식을 읽을 수 없어요.');
  }
  return {mediaType: match[1], data: match[2]};
}

/** url을 timeoutMs 안에 가져와 본문 텍스트(최대 6000자)를 반환한다. 응답이 실패하거나 시간 초과되면 던진다. */
export async function fetchLinkText(url: string, timeoutMs = 10_000): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchWithAbort(url, controller);
    if (!response.ok) {
      throw new Error(`링크를 가져오지 못했어요. (${response.status})`);
    }
    const html = await response.text();
    return stripHtmlToText(html, 6000);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * fetch를 controller.signal과 함께 호출하되, abort 이벤트를 직접 감시해 거부한다.
 * (fetch 구현체가 signal을 무시하더라도 abort 시 반드시 멈추도록 보장한다.)
 */
function fetchWithAbort(url: string, controller: AbortController): Promise<Response> {
  return Promise.race([
    fetch(url, {signal: controller.signal}),
    new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('요청 시간이 초과됐어요.')));
    }),
  ]);
}

/** 유튜브 oEmbed와 시청 페이지 메타 태그에서 제목/설명을 가져온다. 개별 실패는 해당 필드만 null로 처리한다. */
export async function fetchYoutubeMetadata(url: string): Promise<{title: string | null; description: string | null}> {
  const [title, description] = await Promise.all([fetchYoutubeTitle(url), fetchYoutubeDescription(url)]);
  return {title, description};
}

async function fetchYoutubeTitle(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
    const response = await fetchWithAbort(oembedUrl, controller);
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as {title?: unknown};
    return typeof data.title === 'string' ? data.title : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchYoutubeDescription(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchWithAbort(url, controller);
    if (!response.ok) {
      return null;
    }
    const html = await response.text();
    return extractMetaTagContent(html, 'og:description');
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
