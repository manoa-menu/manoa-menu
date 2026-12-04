import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { installPdfJsDomPolyfills } from '@/lib/pdfJsDomPolyfill';

export async function extractPdfText(pdfData: Uint8Array): Promise<string> {
  installPdfJsDomPolyfills();
  try {
    const { PDFParse } = await import('pdf-parse');
    const workerPath = path.join(
      process.cwd(),
      'node_modules',
      'pdf-parse',
      'dist',
      'pdf-parse',
      'esm',
      'pdf.worker.mjs',
    );
    PDFParse.setWorker(pathToFileURL(workerPath).toString());

    const parser = new PDFParse({ data: pdfData });
    const textResult = await parser.getText();
    await parser.destroy();

    console.log(`Extracted ${textResult.text.length} chars from PDF (${textResult.total} pages)`);
    return textResult.text;
  } catch (pdfExtractError) {
    console.warn(`Local PDF extraction failed: ${pdfExtractError}`);
    return '';
  }
}
