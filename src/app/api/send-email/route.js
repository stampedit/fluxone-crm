import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB per attachment
const MAX_TOTAL_BYTES = 15 * 1024 * 1024; // 15 MB total

export async function POST(request) {
  try {
    const { to, subject, body, fromName, html, attachments = [] } = await request.json();

    if (!to || !subject || !body) {
      return NextResponse.json(
        { error: 'Missing required fields: to, subject, body' },
        { status: 400 }
      );
    }

    const smtpHost = process.env.SMTP_HOST || 'smtp.office365.com';
    const smtpPort = parseInt(process.env.SMTP_PORT || '587');
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpUser || !smtpPass) {
      console.error('SMTP credentials not configured');
      return NextResponse.json(
        { error: 'Email sending is not configured. Add SMTP_USER and SMTP_PASS to your environment variables.' },
        { status: 500 }
      );
    }

    let totalSize = 0;
    const nodemailerAttachments = [];

    if (Array.isArray(attachments)) {
      for (const attachment of attachments) {
        if (!attachment || typeof attachment.content !== 'string' || !attachment.filename) {
          continue;
        }

        const buffer = Buffer.from(attachment.content, 'base64');

        if (buffer.length > MAX_ATTACHMENT_BYTES) {
          return NextResponse.json(
            { error: `Attachment "${attachment.filename}" exceeds the ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB limit.` },
            { status: 413 }
          );
        }

        totalSize += buffer.length;
        if (totalSize > MAX_TOTAL_BYTES) {
          return NextResponse.json(
            { error: `Total attachment size exceeds the ${MAX_TOTAL_BYTES / 1024 / 1024} MB limit.` },
            { status: 413 }
          );
        }

        nodemailerAttachments.push({
          filename: attachment.filename,
          contentType: attachment.contentType || 'application/octet-stream',
          content: buffer,
        });
      }
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
      tls: {
        rejectUnauthorized: false,
      },
    });

    const displayName = fromName || 'Minor Cleaning Service';

    const mailOptions = {
      from: `"${displayName}" <${smtpUser}>`,
      to: to,
      subject: subject,
      text: body,
      ...(html && { html }),
      replyTo: smtpUser,
      attachments: nodemailerAttachments,
    };

    console.log('Sending email to:', to, 'subject:', subject, 'attachments:', nodemailerAttachments.length);

    const info = await transporter.sendMail(mailOptions);
    console.log('Email sent successfully:', info.messageId);

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
      message: 'Email sent successfully',
    });
  } catch (error) {
    console.error('Send email error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to send email' },
      { status: 500 }
    );
  }
}
