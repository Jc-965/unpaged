import { describe, expect, it } from 'vitest';
import { imageSize } from './image-size.ts';
import { hasFixture, loadFixture } from '../test/fixtures.ts';

describe('imageSize', () => {
  it('reads PNG dimensions', () => {
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFklEQVR4nGP8z8DwnwEPYMInOVwVAACXSgQBj+7GSQAAAABJRU5ErkJggg==', 'base64'));
    expect(imageSize(png)).toEqual({ width: 4, height: 4 });
  });
  it.skipIf(!hasFixture('circle-of-inevitability.epub'))('reads a JPEG cover from a fixture', () => {
    const files = loadFixture('circle-of-inevitability.epub');
    const size = imageSize(files['EPUB/COI_cover.jpg']!);
    expect(size).toBeDefined();
    expect(size!.width).toBeGreaterThan(100);
    expect(size!.height).toBeGreaterThan(size!.width);
  });
  it('reads GIF dimensions and rejects garbage', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00, 0, 0, 0]);
    expect(imageSize(gif)).toEqual({ width: 16, height: 32 });
    expect(imageSize(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeUndefined();
  });
});
