'use client';

import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';

const milestones = [
  'Bulk lead selection and assignment',
  'Durable processing queue',
  'Lead research and qualification',
  'Natural outreach draft generation',
  'Human approval before any send',
  'Controlled follow-ups and reply monitoring',
];

export default function AutopilotPage() {
  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content autopilot-page">
            <div className="page-header">
              <h1 className="page-title">Autopilot</h1>
              <p className="page-subtitle">Controlled outreach preparation. Autonomous sending is not enabled.</p>
            </div>

            <div className="card autopilot-hero">
              <div className="card-body">
                <span className="badge badge-warning">Preparation stage</span>
                <h2>Mailbox and durable messaging come first</h2>
                <p>
                  FluxOne will not run autonomous outreach campaigns yet. The next milestone adds a controlled queue for
                  selected leads, research, qualification, draft generation, explicit approval, sending, follow-ups, and
                  interested-prospect handoff.
                </p>
              </div>
            </div>

            <div className="autopilot-grid">
              {milestones.map((item, index) => (
                <div className="card autopilot-step" key={item}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <strong>{item}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
