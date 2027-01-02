import {
  ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
} from '@/lib/attachments';

const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export class AttachmentValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AttachmentValidationError';
  }
}

const fail = (message) => {
  throw new AttachmentValidationError(message);
};

export function sanitizeAttachmentFilename(filename) {
  if (typeof filename !== 'string') fail('Attachment filename is required.');
  const baseName = filename.replace(/\\/g, '/').split('/').pop().normalize('NFKC');
  const cleaned = baseName.replace(/[\u0000-\u001f\u007f"<>|?*]/g, '').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') fail('Attachment filename is invalid.');
  if (cleaned.length > 140) fail(`Attachment "${cleaned.slice(0, 60)}" has a filename that is too long.`);
  return cleaned;
}

const extensionFor = (filename) => {
  const index = filename.lastIndexOf('.');
  return index > 0 ? filename.slice(index + 1).toLowerCase() : '';
};

const validateMagicBytes = (extension, buffer, filename) => {
  if (extension === 'pdf' && buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    fail(`Attachment "${filename}" is not a valid PDF file.`);
  }
  if (extension === 'png' && !buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    fail(`Attachment "${filename}" is not a valid PNG file.`);
  }
  if ((extension === 'jpg' || extension === 'jpeg') && !(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
    fail(`Attachment "${filename}" is not a valid JPEG file.`);
  }
  if ((extension === 'txt' || extension === 'csv') && buffer.includes(0)) {
    fail(`Attachment "${filename}" does not match its declared text type.`);
  }
  if ((extension === 'docx' || extension === 'xlsx' || extension === 'pptx') && !(buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    fail(`Attachment "${filename}" does not match its declared Office document type.`);
  }
  if ((extension === 'doc' || extension === 'xls' || extension === 'ppt') && !buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    fail(`Attachment "${filename}" does not match its declared legacy Office document type.`);
  }
};

export function validateAttachments(input) {
  if (input == null) return [];
  if (!Array.isArray(input)) fail('Attachments must be an array.');
  if (input.length > MAX_ATTACHMENTS) fail(`You can attach at most ${MAX_ATTACHMENTS} files.`);

  let totalSize = 0;
  return input.map((attachment) => {
    if (!attachment || typeof attachment !== 'object') fail('Malformed attachment.');

    const filename = sanitizeAttachmentFilename(attachment.filename);
    const extension = extensionFor(filename);
    const allowedTypes = ATTACHMENT_MIME_TYPES[extension];
    if (!allowedTypes) fail(`Attachment "${filename}" uses an unsupported file type.`);

    const contentType = typeof attachment.contentType === 'string' ? attachment.contentType.toLowerCase().trim() : '';
    if (!allowedTypes.includes(contentType)) fail(`Attachment "${filename}" has an incorrect MIME type.`);

    if (typeof attachment.content !== 'string' || !attachment.content) {
      fail(`Attachment "${filename}" is missing file content.`);
    }
    if (attachment.content.length > Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 8) {
      fail(`Attachment "${filename}" exceeds the ${Math.floor(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB limit.`);
    }
    if (!BASE64_PATTERN.test(attachment.content)) {
      fail(`Attachment "${filename}" contains invalid base64 data.`);
    }

    const buffer = Buffer.from(attachment.content, 'base64');
    if (buffer.length === 0) fail(`Attachment "${filename}" is empty.`);
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      fail(`Attachment "${filename}" exceeds the ${Math.floor(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB limit.`);
    }
    if (attachment.size != null && (!Number.isSafeInteger(attachment.size) || attachment.size !== buffer.length)) {
      fail(`Attachment "${filename}" size does not match its content.`);
    }

    totalSize += buffer.length;
    if (totalSize > MAX_TOTAL_ATTACHMENT_BYTES) {
      fail('Total attachment size exceeds the 2.5 MB inline-sending limit.');
    }

    validateMagicBytes(extension, buffer, filename);
    return { filename, contentType, content: buffer, size: buffer.length };
  });
}
