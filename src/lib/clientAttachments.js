import {
  ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  formatMegabytes,
} from '@/lib/attachments';

export const attachmentTotalSize = (attachments) =>
  attachments.reduce((total, attachment) => total + (attachment.size || 0), 0);

const extensionFor = (filename) => {
  const index = String(filename || '').lastIndexOf('.');
  return index > 0 ? String(filename).slice(index + 1).toLowerCase() : '';
};

export function validateAttachmentFile(file, currentTotal = 0) {
  const extension = extensionFor(file.name);
  const allowedTypes = ATTACHMENT_MIME_TYPES[extension];
  if (!allowedTypes) {
    return { error: `${file.name}: unsupported file type. Use PDF, Office documents, CSV, TXT, PNG, or JPEG.` };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { error: `${file.name}: exceeds the ${formatMegabytes(MAX_ATTACHMENT_BYTES)} MB per-file limit.` };
  }
  if (currentTotal + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
    return { error: `${file.name}: total attachments exceed the ${formatMegabytes(MAX_TOTAL_ATTACHMENT_BYTES)} MB inline-sending limit.` };
  }

  const browserType = (file.type || '').toLowerCase();
  if (browserType && !allowedTypes.includes(browserType)) {
    return { error: `${file.name}: file content type does not match its extension.` };
  }
  return { contentType: browserType || allowedTypes[0] };
}

const readAsBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.onload = () => {
    const result = String(reader.result || '');
    const comma = result.indexOf(',');
    if (!result.startsWith('data:') || comma < 0) {
      reject(new Error(`Could not encode ${file.name}.`));
      return;
    }
    resolve(result.slice(comma + 1));
  };
  reader.readAsDataURL(file);
});

export async function readAttachmentFiles(fileList, existingAttachments = []) {
  const accepted = [];
  const errors = [];
  let plannedTotal = attachmentTotalSize(existingAttachments);

  for (const file of Array.from(fileList || [])) {
    const validation = validateAttachmentFile(file, plannedTotal);
    if (validation.error) {
      errors.push(validation.error);
      continue;
    }
    try {
      const content = await readAsBase64(file);
      accepted.push({
        filename: file.name,
        contentType: validation.contentType,
        content,
        size: file.size,
      });
      plannedTotal += file.size;
    } catch (error) {
      errors.push(error.message);
    }
  }

  return { attachments: accepted, errors };
}
