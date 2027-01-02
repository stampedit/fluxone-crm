import { describe, expect, it } from 'vitest';
import { validateAttachments, sanitizeAttachmentFilename } from '@/lib/server/attachmentValidation';

const pdfContent = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n').toString('base64');
const textContent = Buffer.from('Capability statement\n').toString('base64');

const pdf = (overrides = {}) => ({
  filename: 'capability.pdf',
  contentType: 'application/pdf',
  content: pdfContent,
  size: Buffer.from(pdfContent, 'base64').length,
  ...overrides,
});

describe('attachment validation', () => {
  it('accepts a valid small PDF attachment', () => {
    const [file] = validateAttachments([pdf()]);
    expect(file.filename).toBe('capability.pdf');
    expect(file.contentType).toBe('application/pdf');
    expect(file.size).toBeGreaterThan(10);
    expect(Buffer.isBuffer(file.content)).toBe(true);
  });

  it('accepts multiple valid attachments', () => {
    const files = validateAttachments([
      pdf(),
      { filename: 'notes.txt', contentType: 'text/plain', content: textContent, size: Buffer.from(textContent, 'base64').length },
    ]);
    expect(files).toHaveLength(2);
  });

  it.each([
    ['invalid base64', pdf({ content: 'not base64!!' })],
    ['a size mismatch', pdf({ size: 1 })],
    ['an unsupported extension', pdf({ filename: 'installer.exe' })],
    ['an incorrect MIME type', pdf({ contentType: 'application/octet-stream' })],
    ['PDF content spoofing', pdf({ content: Buffer.from('plain text').toString('base64'), size: 10 })],
  ])('rejects %s', (_name, attachment) => {
    expect(() => validateAttachments([attachment])).toThrow();
  });

  it('strips path segments and control characters from filenames', () => {
    expect(sanitizeAttachmentFilename(['..', '..', 'capability.pdf'].join(String.fromCharCode(92)))).toBe('capability.pdf');
    expect(sanitizeAttachmentFilename('bad\u0000name.pdf')).toBe('badname.pdf');
  });

  it('enforces the aggregate inline attachment limit', () => {
    const bigPdf = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(2 * 1024 * 1024 - 5, 65)]);
    const encoded = bigPdf.toString('base64');
    const attachment = pdf({ content: encoded, size: bigPdf.length });
    const mediumPdf = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(1024 * 1024 - 5, 66)]);
    const medium = pdf({ filename: 'medium.pdf', content: mediumPdf.toString('base64'), size: mediumPdf.length });
    expect(() => validateAttachments([attachment, medium])).toThrow(/Total attachment size/);
  });
});
