import { getServiceSupabase } from '@/lib/server/microsoftGraph';
import { getSelectedMailboxConnection } from '@/lib/server/mailboxProviders';
import { getWorkspaceSenderIdentity, senderSignature } from '@/lib/server/senderIdentity';
import { complianceFooterLines } from '@/utils/emailFormatting';

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function buildControlledTestBody({ senderIdentity = {}, companyName = 'Minor Cleaning Service LLC' } = {}) {
  const optOutText = senderIdentity?.opt_out_text || 'If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.';
  const bodyLines = [
    'Hi,',
    '',
    `This is a controlled FluxOne mailbox verification message for ${companyName}. It is not sales outreach to a prospect.`,
    '',
    'The attached PDF verifies that a small attachment can be carried through the durable message workflow.',
    '',
    ...senderSignature(senderIdentity || {}).split('\n'),
    '',
    ...complianceFooterLines({ companyName, optOutText, includePostalAddress: false }),
  ];
  return bodyLines.join('\n');
}

const escapePdfText = (value) => String(value).replace(/[\\()]/g, (character) => `\\${character}`);

export function controlledTestPdfBase64() {
  const lines = [
    'FluxOne controlled mailbox verification',
    'Minor Cleaning Service LLC',
    'This PDF verifies small attachment delivery.',
  ];
  const stream = `BT /F1 14 Tf 72 730 Td ${lines.map((line, index) => `${index ? '0 -24 Td ' : ''}(${escapePdfText(line)}) Tj`).join(' ')} ET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += object;
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8').toString('base64');
}

const allowedTestRecipients = () => String(process.env.OUTREACH_APPROVED_TEST_RECIPIENTS || '')
  .split(',')
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

export async function prepareControlledTestMessage({ accountId, userId, recipientEmail }) {
  const recipient = String(recipientEmail || '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(recipient) || recipient.length > 254) {
    const error = new Error('A valid owner-controlled recipient email is required.');
    error.status = 400;
    error.code = 'invalid_recipient';
    throw error;
  }
  if (!allowedTestRecipients().includes(recipient)) {
    const error = new Error('The recipient is not in OUTREACH_APPROVED_TEST_RECIPIENTS. Refusing to prepare a controlled send.');
    error.status = 403;
    error.code = 'recipient_not_allowlisted';
    throw error;
  }

  const service = getServiceSupabase();
  let connection;
  try {
    connection = await getSelectedMailboxConnection(accountId);
  } catch (error) {
    error.status = 409;
    throw error;
  }
  if (!connection?.email) {
    const error = new Error('Connect Gmail or Microsoft 365 before preparing the controlled test message.');
    error.status = 503;
    error.code = 'mailbox_disconnected';
    throw error;
  }

  const { data: existing, error: existingError } = await service
    .from('lead_messages')
    .select('*')
    .eq('account_id', accountId)
    .eq('template_id', 'controlled-mailbox-test')
    .in('status', ['draft', 'approved', 'scheduled'])
    .ilike('recipient_email', recipient)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return { message: existing, alreadyExists: true };

  let { data: lead, error: leadError } = await service
    .from('leads')
    .select('*')
    .eq('account_id', accountId)
    .ilike('email', recipient)
    .limit(1)
    .maybeSingle();
  if (leadError) throw leadError;
  if (!lead) {
    const insertedLead = await service
      .from('leads')
      .insert({
        account_id: accountId,
        business_name: 'Controlled mailbox verification',
        category: 'controlled_test',
        city: 'Sioux Falls',
        state: 'SD',
        email: recipient,
        lead_source: 'controlled_test',
        notes: 'Synthetic controlled mailbox verification record. Not a prospect.',
      })
      .select()
      .single();
    if (insertedLead.error) throw insertedLead.error;
    lead = insertedLead.data;
  }

  const senderIdentity = await getWorkspaceSenderIdentity(accountId).catch(() => null);
  const companyName = senderIdentity?.company_name || 'Minor Cleaning Service LLC';
  const controlledBody = buildControlledTestBody({ senderIdentity: senderIdentity || {}, companyName });

  const pdfBase64 = controlledTestPdfBase64();
  const attachment = {
    filename: 'fluxone-controlled-test.pdf',
    content_type: 'application/pdf',
    size_bytes: Buffer.from(pdfBase64, 'base64').length,
    content_base64: pdfBase64,
  };
  const { data: message, error: messageError } = await service
    .from('lead_messages')
    .insert({
      account_id: accountId,
      lead_id: lead.id,
      subject: 'Controlled FluxOne mailbox verification',
      body: controlledBody,
      template_id: 'controlled-mailbox-test',
      status: 'draft',
      recipient_email: recipient,
      sender_email: connection.email,
      direction: 'outbound',
      provider: 'manual',
      requires_approval: true,
      attachments_metadata: [{ filename: attachment.filename, contentType: attachment.content_type, size: attachment.size_bytes }],
      created_by: userId,
    })
    .select()
    .single();
  if (messageError) throw messageError;

  const { error: attachmentError } = await service
    .from('message_attachments')
    .insert({
      account_id: accountId,
      message_id: message.id,
      ...attachment,
    });
  if (attachmentError) {
    await service.from('lead_messages').delete().eq('account_id', accountId).eq('id', message.id);
    throw attachmentError;
  }
  return { message, alreadyExists: false };
}
