import {describe, expect, it} from 'vitest';
import {ExtractedRecipeSchema, ReferenceRecipeRequestSchema} from './reference-recipe-schema';

describe('ReferenceRecipeRequestSchema', () => {
  it('accepts a text source with text present', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'text', text: '애호박을 볶는다'}),
    ).not.toThrow();
  });

  it('rejects a text source with no text', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'text'})).toThrow();
  });

  it('rejects an image source with no images', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls: []}),
    ).toThrow();
  });

  it('rejects an image source with more than 4 images', () => {
    const imageDataUrls = Array.from({length: 5}, () => 'data:image/jpeg;base64,abc');
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects a single image over 1,500,000 characters', () => {
    const imageDataUrls = ['data:image/jpeg;base64,' + 'a'.repeat(1_500_001)];
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects when the combined image length exceeds 4,000,000 characters', () => {
    const imageDataUrls = Array.from({length: 4}, () => 'data:image/jpeg;base64,' + 'a'.repeat(1_000_001));
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'image', imageDataUrls})).toThrow();
  });

  it('rejects a link source with no url', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'link'})).toThrow();
  });

  it('rejects a youtube source with no url', () => {
    expect(() => ReferenceRecipeRequestSchema.parse({sourceType: 'youtube'})).toThrow();
  });

  it('rejects a non-http(s) url for a link source', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'link', url: 'javascript:alert(1)'}),
    ).toThrow();
  });

  it('rejects a non-http(s) url for a youtube source', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'youtube', url: 'ftp://example.com/video'}),
    ).toThrow();
  });

  it('accepts a valid https url for a link source', () => {
    expect(() =>
      ReferenceRecipeRequestSchema.parse({sourceType: 'link', url: 'https://example.com/recipe'}),
    ).not.toThrow();
  });
});

describe('ExtractedRecipeSchema', () => {
  it('allows empty mainIngredients and steps', () => {
    const parsed = ExtractedRecipeSchema.parse({
      title: '애호박죽',
      summary: '요약',
      mainIngredients: [],
      steps: [],
      note: '',
    });
    expect(parsed.steps).toEqual([]);
  });
});
