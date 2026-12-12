import type { Request, Response } from 'express';
import { AppError } from '../../lib/errors';
import { getAuthUser } from '../../middleware/require-auth';
import { isTextMimeType, resolveSupportedMimeType } from './brain-dump.routes';
import { brainDumpRequestSchema } from './brain-dump.schema';
import * as brainDumpService from './brain-dump.service';
import { extractUrlsFromText } from './link-fetcher';

export interface ParsedBrainDumpFile {
  name: string;
  mimeType: string;
  size: number;
  kind: 'text' | 'binary';
  textContent?: string;
  dataBase64?: string;
}

function parseUploadedFiles(rawFiles: Request['files']): ParsedBrainDumpFile[] {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return [];
  }

  return rawFiles.map((file) => {
    const mimeType = resolveSupportedMimeType(file);
    if (!mimeType) {
      throw new AppError(
        400,
        'UNSUPPORTED_FILE_TYPE',
        `Tipe file "${file.originalname}" tidak didukung. Gunakan PDF, gambar (PNG/JPG/WEBP), atau teks (TXT/MD/CSV/JSON).`,
      );
    }

    if (isTextMimeType(mimeType)) {
      return {
        name: file.originalname,
        mimeType,
        size: file.size,
        kind: 'text',
        textContent: file.buffer.toString('utf-8').slice(0, 15000),
      };
    }

    return {
      name: file.originalname,
      mimeType,
      size: file.size,
      kind: 'binary',
      dataBase64: file.buffer.toString('base64'),
    };
  });
}

export async function create(req: Request, res: Response): Promise<void> {
  const user = getAuthUser(req);
  const input = brainDumpRequestSchema.parse(req.body ?? {});
  const files = parseUploadedFiles(req.files);
  const urls = extractUrlsFromText(input.text);

  if (input.text.length < 10 && files.length === 0 && urls.length === 0) {
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      'Tuliskan minimal 10 karakter, tempel link, atau unggah minimal 1 file agar AI dapat menganalisis',
    );
  }

  const result = await brainDumpService.processBrainDump(user.id, input, { files, urls });

  res.status(201).json({
    data: result.tasks,
    meta: result.meta,
  });
}
