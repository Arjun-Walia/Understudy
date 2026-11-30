import type { DocumentInput } from '@understudy/core';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 10_000_000;
const MAX_PIXELS = 40_000_000;

/** Text is read best when a card is about this wide. Phone photos are several times that. */
const MAX_SIDE = 1_800;

export const ACCEPTED_IMAGES = TYPES.join(',');

/** A reason that can be shown to the user as it is. */
export class ImageProblem extends Error {}

/** Reads a card from an image on this device. Returns its fields only, or null when there is no card in it. */
export async function readImage(file: Blob): Promise<DocumentInput | null> {
  if (!TYPES.includes(file.type)) throw new ImageProblem('Choose a PNG, JPEG or WebP image.');
  if (file.size > MAX_BYTES) throw new ImageProblem('This image is larger than 10 MB.');
  const image = await prepare(file);
  // Loaded on first use: most sessions never read a card.
  const { readCard, readWords } = await import('@understudy/vision');
  const words = await readWords(image, {
    worker: chrome.runtime.getURL('/ocr/worker.min.js'),
    core: chrome.runtime.getURL('/ocr/core.wasm.js'),
    language: chrome.runtime.getURL('/ocr'),
  });
  return readCard(words, new Date());
}

/** Drawn again, so the reader gets plain pixels: turned upright, of a sensible size, without metadata. */
async function prepare(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new ImageProblem('This file could not be opened as an image.');
  });
  try {
    if (bitmap.width * bitmap.height > MAX_PIXELS) throw new ImageProblem('This image is larger than 40 megapixels.');
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.ceil(bitmap.width * scale), Math.ceil(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new ImageProblem('This image could not be prepared for reading.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}
