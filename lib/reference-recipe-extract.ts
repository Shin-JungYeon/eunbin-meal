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

// 응답 크기 상한: 설계 문서가 요구하는 "타임아웃, 응답 크기 상한" 중 크기 상한 쪽.
// 레시피가 담긴 일반적인 웹페이지/유튜브 시청 페이지 HTML은 대개 수백 KB 안쪽이라 2MB면 넉넉하고,
// 악의적이거나 비정상적으로 큰 응답을 서버 메모리에 그대로 들고 있지 않도록 막는 선이다.
const MAX_RESPONSE_BYTES = 2_000_000;

/** url을 timeoutMs 안에 가져와 본문 텍스트(최대 6000자)를 반환한다. 응답이 실패하거나 시간 초과되거나
 *  응답 크기가 상한을 넘으면 던진다. */
export async function fetchLinkText(url: string, timeoutMs = 10_000): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchWithAbort(url, controller);
    if (!response.ok) {
      throw new Error(`링크를 가져오지 못했어요. (${response.status})`);
    }
    const html = await readTextWithCap(response, MAX_RESPONSE_BYTES);
    return stripHtmlToText(html, 6000);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 응답 본문을 Content-Length와 실제 수신 바이트 수 양쪽에서 상한(maxBytes)으로 막아 가며 텍스트로 읽는다.
 * - Content-Length가 있고 상한을 넘으면 바로 거부한다(응답 본문을 받기 전에 끊는다).
 * - 스트리밍(response.body)을 지원하면 청크 단위로 누적 바이트를 세어, 상한을 넘는 즉시 읽기를 중단하고
 *   거부한다 — Content-Length가 없거나 거짓인 응답(예: chunked 인코딩)에도 똑같이 적용된다.
 * - 스트리밍을 지원하지 않는 런타임/모의(mock) 객체에서는 response.text()로 통째로 받은 뒤 바로 자른다
 *   (이 경우 메모리 스파이크 자체를 막지는 못하지만, 그 결과를 상한 없이 그대로 쓰는 것은 막는다).
 */
async function readTextWithCap(response: Response, maxBytes: number): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && Number.isFinite(Number(contentLength)) && Number(contentLength) > maxBytes) {
    throw new Error('응답 크기가 너무 커요.');
  }

  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxBytes) {
      throw new Error('응답 크기가 너무 커요.');
    }
    return text;
  }

  const decoder = new TextDecoder();
  let received = 0;
  let result = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('응답 크기가 너무 커요.');
    }
    result += decoder.decode(value, {stream: true});
  }
  result += decoder.decode();
  return result;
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

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);

/** url의 호스트가 실제 유튜브(youtube.com/youtu.be 계열)인지 확인한다. 스키마 검증은 이미
 *  ReferenceRecipeRequestSchema가 http(s)로 제한해 두었으니, 여기서는 호스트만 본다. */
function isYoutubeHost(url: string): boolean {
  try {
    return YOUTUBE_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function fetchYoutubeDescription(url: string): Promise<string | null> {
  // og:description은 input.url을 그대로 서버에서 fetch하는 유일한 지점이다. 유튜브가 아닌 호스트로는
  // 아예 요청을 보내지 않아, 이 입력값으로 임의의 내부/외부 URL을 서버가 대신 가져오게 하는 것(SSRF성 요청)을 막는다.
  if (!isYoutubeHost(url)) {
    return null;
  }
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchWithAbort(url, controller);
    if (!response.ok) {
      return null;
    }
    const html = await readTextWithCap(response, MAX_RESPONSE_BYTES);
    return extractMetaTagContent(html, 'og:description');
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
