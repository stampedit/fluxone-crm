import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { requireMember } from '@/lib/server/auth';

// Legacy SMTP sender. Not used by the UI (Messages uses mailto:). Disabled unless
// LEGACY_SMTP_ENABLED=true, and then admin-only. Approved outreach will move to
// Microsoft Graph with draft approval checks in a later phase.
export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  if (process.env.LEGACY_SMTP_ENABLED !== 'true') {
    return NextResponse.json(
      { error: 'Server email sending is disabled.', code: 'sending_disabled' },
      { status: 503 }
    );
  }

  try {
    const { to, subject, body, fromName } = await request.json();

    if (typeof to !== 'string' || typeof subject !== 'string' || typeof body !== 'string' || !to || !subject || !body) {
      return NextResponse.json({ error: 'Missing required fields: to, subject, body' }, { status: 400 });
    }
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to) || subject.length > 300 || body.length > 20000) {
      return NextResponse.json({ error: 'Invalid recipient or message too long' }, { status: 400 });
    }

    const smtpHost = process.env.SMTP_HOST || 'smtp.office365.com';
    const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpUser || !smtpPass) {
      return NextResponse.json({ error: 'Email sending is not configured.', code: 'not_configured' }, { status: 503 });
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      requireTLS: smtpPort !== 465,
      auth: { user: smtpUser, pass: smtpPass },
    });

    const displayName = String(fromName || 'Minor Cleaning Service').replace(/["\r\n<>]/g, '').slice(0, 100);
    const info = await transporter.sendMail({
      from: `"${displayName}" <${smtpUser}>`,
      to,
      subject: subject.replace(/[\r\n]/g, ' '),
      text: body,
      replyTo: smtpUser,
    });

    return NextResponse.json({ success: true, messageId: info.messageId, message: 'Email accepted by the SMTP server' });
  } catch (error) {
    console.error('Email send error:', error.message);
    return NextResponse.json({ error: 'Failed to send email' }, { status: 502 });
  }
}
