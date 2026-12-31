import { describe, expect, it } from 'vitest';
import { imageSize } from './image-size.ts';

describe('imageSize', () => {
  it('reads PNG dimensions', () => {
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFklEQVR4nGP8z8DwnwEPYMInOVwVAACXSgQBj+7GSQAAAABJRU5ErkJggg==', 'base64'));
    expect(imageSize(png)).toEqual({ width: 4, height: 4 });
  });
  it('reads JPEG dimensions after the header segments', () => {
    const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array<number>(14).fill(0)];
    const sof0 = [0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x84, 0x02, 0x58, ...new Array<number>(10).fill(0)];
    expect(imageSize(new Uint8Array([0xff, 0xd8, ...app0, ...sof0]))).toEqual({ width: 600, height: 900 });
  });
  it('reads GIF dimensions and rejects garbage', () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x10, 0x00, 0x20, 0x00, 0, 0, 0]);
    expect(imageSize(gif)).toEqual({ width: 16, height: 32 });
    expect(imageSize(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeUndefined();
  });
});
