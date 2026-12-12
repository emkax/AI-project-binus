import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import multer from 'multer';
import { AppError } from '../../lib/errors';
import { brainDumpRateLimiter } from '../../middleware/rate-limit';
import { requireAuth } from '../../middleware/require-auth';
import * as brainDumpController from './brain-dump.controller';

export const MAX_BRAIN_DUMP_FILES = 3;
export const MAX_BRAIN_DUMP_FILE_BYTES = 4 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_BRAIN_DUMP_FILE_BYTES,
    files: MAX_BRAIN_DUMP_FILES,
  },
}).array('files', MAX_BRAIN_DUMP_FILES);

const TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/json',
  'application/csv',
]);

const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.csv', '.json']);

const BINARY_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export function resolveSupportedMimeType(file: Express.Multer.File): string | null {
  const rawMime = file.mimetype.toLowerCase().split(';')[0].trim();
  const ext = path.extname(file.originalname).toLowerCase();

  if (TEXT_MIME_TYPES.has(rawMime) || BINARY_MIME_TYPES.has(rawMime)) {
    return rawMime;
  }

  if (rawMime === 'application/octet-stream' || !rawMime) {
    return EXT_TO_MIME[ext] ?? null;
  }

  if (TEXT_EXTENSIONS.has(ext) && rawMime.startsWith('text/')) {
    return rawMime;
  }

  return null;
}

export function isTextMimeType(mimeType: string): boolean {
  return TEXT_MIME_TYPES.has(mimeType);
}

function handleMultipartBrainDump(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('multipart/form-data')) {
    next();
    return;
  }

  upload(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(new AppError(400, 'INVALID_UPLOAD', 'Ukuran setiap file maksimal 4 MB'));
        return;
      }
      if (error.code === 'LIMIT_FILE_COUNT') {
        next(new AppError(400, 'INVALID_UPLOAD', 'Maksimal 3 file per permintaan'));
        return;
      }
      if (error.code === 'LIMIT_UNEXPECTED_FILE') {
        next(new AppError(400, 'INVALID_UPLOAD', 'Field upload file harus bernama "files"'));
        return;
      }
      next(new AppError(400, 'INVALID_UPLOAD', error.message));
      return;
    }

    next(error);
  });
}

export const brainDumpRouter = Router();

brainDumpRouter.post(
  '/',
  requireAuth,
  brainDumpRateLimiter,
  handleMultipartBrainDump,
  brainDumpController.create,
);
