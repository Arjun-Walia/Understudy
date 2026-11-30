import { createWorker } from 'tesseract.js';
import type { Word } from './card';

/** Where the reader's own files are. All of them must be local: without these, the library falls back to a CDN. */
export interface ReaderFiles {
  worker: string;
  core: string;
  /** Directory that holds eng.traineddata.gz. */
  language: string;
}

const LSTM_ONLY = 1;

/** Reads the words of an image on this device. Nothing is cached, and the engine is gone when this returns. */
export async function readWords(image: Blob, files: ReaderFiles): Promise<Word[]> {
  const worker = await createWorker('eng', LSTM_ONLY, {
    workerPath: files.worker,
    corePath: files.core,
    langPath: files.language,
    // A blob worker is refused by the extension's content security policy.
    workerBlobURL: false,
    cacheMethod: 'none',
    gzip: true,
    logger: () => undefined,
    errorHandler: () => undefined,
  });
  try {
    const { data } = await worker.recognize(image, {}, { text: false, blocks: true });
    return (data.blocks ?? []).flatMap((block) =>
      block.paragraphs.flatMap((paragraph) =>
        paragraph.lines.flatMap((line) =>
          line.words.map(({ text, confidence, bbox }) => ({
            text,
            confidence: confidence / 100,
            box: { x: bbox.x0, y: bbox.y0, w: bbox.x1 - bbox.x0, h: bbox.y1 - bbox.y0 },
          })),
        ),
      ),
    );
  } finally {
    await worker.terminate();
  }
}
