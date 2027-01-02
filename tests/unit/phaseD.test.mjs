import { describe, expect, it } from 'vitest';
import { classifyReply } from '@/lib/server/replySync';
import { addBusinessDays } from '@/lib/server/followUps';
import { buildControlledTestBody, controlledTestPdfBase64 } from '@/lib/server/controlledTestMessage';
import { validateAttachments } from '@/lib/server/attachmentValidation';

describe('reply classification', () => {
  it.each([
    ['interested', { subject: 'Interested', bodyPreview: 'Yes, we are interested. Please call me.' }],
    ['requested_information', { subject: 'Re: cleaning', bodyPreview: 'Please send pricing and more information.' }],
    ['requested_walkthrough', { subject: 'Re: cleaning', bodyPreview: 'Can you schedule a walkthrough next week?' }],
    ['wrong_contact', { subject: 'Re: cleaning', bodyPreview: 'I am the wrong contact for this.' }],
    ['not_interested', { subject: 'Re: cleaning', bodyPreview: 'No thanks, we are not interested.' }],
    ['out_of_office', { subject: 'Automatic reply', bodyPreview: 'I am out of office until Monday.' }],
    ['opt_out', { subject: 'Re: cleaning', bodyPreview: 'Please unsubscribe me and stop emailing.' }],
    ['delivery_failure', { subject: 'Undeliverable', bodyPreview: 'Delivery failed because the mailbox is unavailable.' }],
    ['needs_human_review', { subject: 'Re: cleaning', bodyPreview: 'Interesting timing; I will discuss internally.' }],
  ])('classifies %s', (expected, message) => {
    expect(classifyReply(message)).toBe(expected);
  });
});

describe('controlled mailbox test formatting', () => {
  it('omits the commercial postal footer while retaining clear opt-out language', () => {
    const body = buildControlledTestBody({
      companyName: 'Minor Cleaning Service LLC',
      senderIdentity: { mailing_address: '3600 S Broek Dr, Unit 2, Sioux Falls, SD 57106' },
    });
    expect(body).not.toContain('3600 S Broek Dr');
    expect(body).toContain('James Minor\nOwner | Minor Cleaning Service LLC\n(605) 940-8363\nminorcleaningservices.com');
    expect(body).toContain('reply "no thanks"');
    expect(body).not.toMatch(/\n{3,}/);
  });
});

describe('controlled mailbox test attachment', () => {
  it('generates a small valid PDF attachment accepted by validation', () => {
    const content = controlledTestPdfBase64();
    const pdf = Buffer.from(content, 'base64');
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdf.includes(Buffer.from('%%EOF'))).toBe(true);
    expect(() => validateAttachments([{ filename: 'fluxone-controlled-test.pdf', contentType: 'application/pdf', content, size: pdf.length }])).not.toThrow();
  });
});

describe('business-day follow-up scheduling', () => {
  it('skips weekends for the first follow-up window', () => {
    const due = addBusinessDays('2026-01-09T17:00:00.000Z', 3); // Friday
    expect(due.toISOString().slice(0, 10)).toBe('2026-01-14');
    expect(due.getUTCHours()).toBe(9);
  });

  it('handles a seven-business-day interval without weekend days', () => {
    const due = addBusinessDays('2026-01-12T10:00:00.000Z', 7); // Monday
    expect(due.getUTCDay()).not.toBe(0);
    expect(due.getUTCDay()).not.toBe(6);
  });
});
