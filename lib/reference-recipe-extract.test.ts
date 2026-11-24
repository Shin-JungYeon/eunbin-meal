import {afterEach, describe, expect, it, vi} from 'vitest';
import {extractMetaTagContent, fetchLinkText, fetchYoutubeMetadata, parseDataUrl, stripHtmlToText} from './reference-recipe-extract';

describe('stripHtmlToText', () => {
  it('removes script/style and tags, collapses whitespace', () => {
    const html =
      '<html><head><style>.a{}</style></head><body><script>var x=1;</script>' +
      '<p>애호박  죽</p>\n<p>맛있다</p></body></html>';
    expect(stripHtmlToText(html, 1000)).toBe('애호박 죽 맛있다');
  });

  it('truncates to maxLength', () => {
    const html = '<p>' + 'a'.repeat(50) + '</p>';
    expect(stripHtmlToText(html, 10)).toHaveLength(10);
  });
});

describe('extractMetaTagContent', () => {
  it('reads content when the property attribute comes first', () => {
    const html = '<meta property="og:description" content="맛있는 죽">';
    expect(extractMetaTagContent(html, 'og:description')).toBe('맛있는 죽');
  });

  it('reads content when the content attribute comes first', () => {
    const html = '<meta content="맛있는 죽" property="og:description">';
    expect(extractMetaTagContent(html, 'og:description')).toBe('맛있는 죽');
  });

  it('returns null when the tag is missing', () => {
    expect(extractMetaTagContent('<html></html>', 'og:description')).toBeNull();
  });
});

describe('parseDataUrl', () => {
  it('splits a data URL into media type and base64 data', () => {
    expect(parseDataUrl('data:image/jpeg;base64,abc123')).toEqual({
      mediaType: 'image/jpeg',
      data: 'abc123',
    });
  });

  it('throws on a non-data-URL string', () => {
    expect(() => parseDataUrl('https://example.com/a.jpg')).toThrow();
  });
});

describe('fetchLinkText response size cap', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects a response whose Content-Length exceeds the size cap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('short body', {status: 200, headers: {'content-length': '999999999'}})),
    );
    await expect(fetchLinkText('https://example.com')).rejects.toThrow();
  });
});

describe('fetchYoutubeMetadata host check', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips the og:description fetch for a non-youtube host, only calling fetch for oEmbed', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oembed')) {
        return new Response(JSON.stringify({title: '제목'}), {status: 200});
      }
      throw new Error('og:description fetch should not be called for a non-youtube host');
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchYoutubeMetadata('https://evil.example.com/watch?v=xyz');

    expect(result).toEqual({title: '제목', description: null});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still fetches og:description for a real youtube.com url', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('oembed')) {
        return new Response(JSON.stringify({title: '제목'}), {status: 200});
      }
      return new Response('<meta property="og:description" content="설명">', {status: 200});
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchYoutubeMetadata('https://www.youtube.com/watch?v=xyz');

    expect(result).toEqual({title: '제목', description: '설명'});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('fetchLinkText timeout', () => {
  // 중간 assertion이 실패해도 fake timer/stub된 fetch가 다음 테스트로 새어 나가지 않도록,
  // 정리는 테스트 본문이 아니라 항상 실행되는 afterEach에 둔다.
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('rejects if the fetch never resolves within the timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    const pending = fetchLinkText('https://example.com', 10_000);
    const assertion = expect(pending).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(10_001);
    await assertion;
  });
});
