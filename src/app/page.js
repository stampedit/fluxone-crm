'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';

const currency = (value) => new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
}).format(Number(value) || 0);
const percent = (value) => `${Math.round((Number(value) || 0) * 100)}%`;
const dateTime = (value) => value ? new Date(value).toLocaleString() : 'Never';
const humanize = (value) => String(value || 'custom').replace(/^(mcs-|fluxone-)/, '').replaceAll('-', ' ').replaceAll('_', ' ');

function MetricCard({ label, value, detail, onClick, tone = 'default' }) {
  return (
    <button type="button" className={`dashboard-metric dashboard-metric-${tone}`} onClick={onClick} disabled={!onClick}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </button>
  );
}


function AnalyticsBreakdown({ title, subtitle, rows, nameFor, emptyText }) {
  return (
    <section className="card dashboard-panel analytics-breakdown-panel">
      <div className="card-header">
        <div>
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="card-body">
        {!rows.length ? <p className="dashboard-muted">{emptyText}</p> : rows.slice(0, 5).map((row) => (
          <div className="analytics-breakdown-row" key={nameFor(row)}>
            <div>
              <strong>{nameFor(row)}</strong>
              <span>{row.sent} sent · {row.replies} replies · {row.positiveConversations} positive</span>
            </div>
            <div>
              <strong>{percent(row.responseRate)}</strong>
              <span>{currency(row.wonMrr)}/mo won</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}


export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const router = useRouter();

  const loadDashboard = async () => {
    try {
      setError(null);
      const response = await authFetch('/api/dashboard');
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Could not load dashboard data.');
      setData(payload);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => loadDashboard());
    const onFocus = () => loadDashboard();
    window.addEventListener('focus', onFocus);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const metrics = data?.metrics || {};
  const emailHealth = data?.emailHealth || {};
  const attention = data?.attention || [];
  const followUps = data?.upcomingFollowUps || [];
  const replies = data?.recentReplies || [];
  const activity = data?.recentActivity || [];
  const analytics = data?.analytics || {};
  const period = analytics.period || {};
  const industryPerformance = analytics.byIndustry || [];
  const campaignPerformance = analytics.byCampaign || [];
  const templatePerformance = analytics.byTemplate || [];
  const sequencePerformance = analytics.byFollowUpSequence || [];

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content dashboard-page">
            <div className="dashboard-hero">
              <div>
                <p className="dashboard-kicker">FluxOne command center</p>
                <h1 className="page-title">What needs your attention today?</h1>
                <p className="page-subtitle">Real workspace activity across leads, outreach, follow-ups, replies and contracts.</p>
              </div>
              <div className="dashboard-actions">
                <button type="button" className="btn btn-primary" onClick={() => router.push('/lead-finder')}>Find leads</button>
                <button type="button" className="btn btn-secondary" onClick={() => router.push('/autopilot')}>Review outreach</button>
                <button type="button" className="btn btn-outline" onClick={() => router.push('/pipeline')}>Open pipeline</button>
              </div>
            </div>

            {error && (
              <div className="message-notice message-notice-error">
                {error} Dashboard metrics were not replaced with fabricated values.
              </div>
            )}
            {loading && <div className="card dashboard-loading"><div className="card-body">Loading real workspace metrics...</div></div>}

            {!loading && data && (
              <>
                <div className="dashboard-grid dashboard-grid-primary">
                  <MetricCard label="New leads" value={metrics.newLeads ?? 0} detail={`${metrics.newLeads30Days ?? 0} added in 30 days`} onClick={() => router.push('/pipeline')} />
                  <MetricCard label="Qualified" value={metrics.qualifiedLeads ?? 0} detail="Ready for outreach" onClick={() => router.push('/pipeline')} />
                  <MetricCard label="Emails sent" value={metrics.emailsSent ?? 0} detail={`${metrics.emailsSent30Days ?? 0} in 30 days`} onClick={() => router.push('/messages')} />
                  <MetricCard label="Responses" value={metrics.responsesReceived ?? 0} detail={`${percent(metrics.responseRate)} response rate`} onClick={() => router.push('/inbox')} />
                  <MetricCard label="Interested" value={metrics.interestedProspects ?? 0} detail="Requires owner confirmation" onClick={() => router.push('/pipeline')} tone="success" />
                  <MetricCard label="Follow-ups due" value={metrics.followUpsDue ?? 0} detail="Lead and sequence reminders" onClick={() => router.push('/pipeline')} tone={metrics.followUpsDue ? 'warning' : 'default'} />
                  <MetricCard label="Walkthroughs" value={metrics.walkthroughsScheduled ?? 0} detail="Meetings scheduled" onClick={() => router.push('/schedule')} />
                  <MetricCard label="Proposals" value={metrics.proposalsSent ?? 0} detail="Awaiting decision" onClick={() => router.push('/pipeline')} />
                </div>

                <div className="dashboard-revenue-strip">
                  <div>
                    <span>Contracts won</span>
                    <strong>{metrics.contractsWon ?? 0}</strong>
                  </div>
                  <div>
                    <span>Contracts lost</span>
                    <strong>{metrics.contractsLost ?? 0}</strong>
                  </div>
                  <div>
                    <span>Won monthly recurring revenue</span>
                    <strong>{currency(metrics.monthlyRecurringRevenue)}</strong>
                  </div>
                  <div>
                    <span>Won annual contract value</span>
                    <strong>{currency(metrics.annualContractValue)}</strong>
                  </div>
                  <div>
                    <span>Estimated pipeline value</span>
                    <strong>{currency(metrics.estimatedPipelineValue)}</strong>
                  </div>
                  <div>
                    <span>Conversion rate</span>
                    <strong>{percent(metrics.conversionRate)}</strong>
                  </div>
                  <div>
                    <span>Close rate</span>
                    <strong>{percent(metrics.closeRate)}</strong>
                  </div>
                  <div>
                    <span>Client billing MRR</span>
                    <strong>{currency(metrics.clientBillingMrr)}</strong>
                  </div>
                </div>

                <section className="card analytics-period-panel">
                  <div className="card-header">
                    <div>
                      <h2>Last {period.days || 30} days</h2>
                      <p>Timestamp-based outcomes. Estimated pipeline remains separate from won revenue.</p>
                    </div>
                    <span className="badge badge-blue">{percent(period.responseRate)} response</span>
                  </div>
                  <div className="card-body analytics-period-grid">
                    <div><span>Leads discovered</span><strong>{period.leadsDiscovered ?? 0}</strong></div>
                    <div><span>Qualified</span><strong>{period.leadsQualified ?? 0}</strong></div>
                    <div><span>Contacts attempted</span><strong>{period.contactsAttempted ?? 0}</strong></div>
                    <div><span>Emails sent</span><strong>{period.emailsSent ?? 0}</strong></div>
                    <div><span>Delivery failures</span><strong>{period.deliveryFailures ?? 0}</strong></div>
                    <div><span>Replies</span><strong>{period.replies ?? 0}</strong></div>
                    <div><span>Positive responses</span><strong>{period.positiveResponses ?? 0}</strong></div>
                    <div><span>Walkthroughs</span><strong>{period.walkthroughsBooked ?? 0}</strong></div>
                    <div><span>Proposals</span><strong>{period.proposalsSubmitted ?? 0}</strong></div>
                    <div><span>Won / lost</span><strong>{period.contractsWon ?? 0} / {period.contractsLost ?? 0}</strong></div>
                    <div><span>New won MRR</span><strong>{currency(period.wonMrr)}</strong></div>
                    <div><span>New won annual value</span><strong>{currency(period.wonAnnualContractValue)}</strong></div>
                  </div>
                </section>

                <div className="analytics-breakdown-grid">
                  <AnalyticsBreakdown title="Industry performance" subtitle="Which prospect types convert best." rows={industryPerformance} nameFor={(row) => row.industry} emptyText="No industry outreach performance yet." />
                  <AnalyticsBreakdown title="Campaign performance" subtitle="Replies and revenue attributed to the first outreach campaign." rows={campaignPerformance} nameFor={(row) => row.name} emptyText="No campaign outreach performance yet." />
                  <AnalyticsBreakdown title="Template performance" subtitle="Durable sends matched to prospect replies." rows={templatePerformance} nameFor={(row) => humanize(row.templateId)} emptyText="No template performance yet." />
                  <AnalyticsBreakdown title="Follow-up sequence" subtitle="Whether initial outreach or follow-up steps generate replies." rows={sequencePerformance} nameFor={(row) => row.label} emptyText="No sequence performance yet." />
                </div>

                <div className="dashboard-main-grid">
                  <section className="card dashboard-panel dashboard-attention-panel">
                    <div className="card-header">
                      <div>
                        <h2>Owner attention</h2>
                        <p>Items that block replies, sending or follow-up completion.</p>
                      </div>
                      <span className={attention.length ? 'badge badge-danger' : 'badge badge-success'}>{attention.length ? `${attention.length} open` : 'Clear'}</span>
                    </div>
                    <div className="card-body">
                      {attention.length === 0 ? (
                        <div className="dashboard-empty">
                          <strong>No urgent items.</strong>
                          <span>FluxOne will surface replies, delivery problems and due follow-ups here.</span>
                        </div>
                      ) : attention.map((item) => (
                        <button type="button" key={`${item.type}-${item.id}`} className={`dashboard-attention-item dashboard-attention-${item.severity}`} onClick={() => router.push(item.href)}>
                          <span>{item.title}</span>
                          <small>{item.detail}</small>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="card dashboard-panel">
                    <div className="card-header">
                      <div>
                        <h2>Email connection health</h2>
                        <p>Sending identity and synchronization status.</p>
                      </div>
                      <span className={emailHealth.status === 'connected' ? 'badge badge-success' : 'badge badge-danger'}>{emailHealth.status || 'disconnected'}</span>
                    </div>
                    <div className="card-body">
                      <div className="dashboard-health-grid">
                        <div><span>Provider</span><strong>{emailHealth.provider || 'Not selected'}</strong></div>
                        <div><span>Mailbox</span><strong>{emailHealth.email || 'Not connected'}</strong></div>
                        <div><span>Preferred sender</span><strong>{emailHealth.isPrimary ? 'Explicitly selected' : 'Not explicit'}</strong></div>
                        <div><span>Last reply sync</span><strong>{dateTime(emailHealth.lastSyncAt)}</strong></div>
                      </div>
                      {emailHealth.requiresProviderSelection && (
                        <p className="dashboard-warning">Multiple mailboxes are connected. Choose a preferred sender in Integrations; FluxOne will not switch silently.</p>
                      )}
                      <div className="dashboard-inline-actions">
                        <button type="button" className="btn btn-secondary" onClick={() => router.push('/integrations')}>Manage email</button>
                        <button type="button" className="btn btn-outline" onClick={() => router.push('/inbox')}>Review replies</button>
                      </div>
                    </div>
                  </section>
                </div>

                <div className="dashboard-main-grid dashboard-main-grid-three">
                  <section className="card dashboard-panel">
                    <div className="card-header">
                      <div>
                        <h2>Follow-ups due</h2>
                        <p>Do not let warm prospects go quiet.</p>
                      </div>
                    </div>
                    <div className="card-body">
                      {followUps.length === 0 ? <p className="dashboard-muted">No lead follow-ups are due.</p> : followUps.map((lead) => (
                        <button type="button" key={lead.id} className="dashboard-list-item" onClick={() => router.push(`/pipeline?lead=${lead.id}`)}>
                          <strong>{lead.businessName}</strong>
                          <span>{lead.status} · due {lead.dueDate ? new Date(lead.dueDate).toLocaleDateString() : 'now'}</span>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="card dashboard-panel">
                    <div className="card-header">
                      <div>
                        <h2>Recent replies</h2>
                        <p>Latest synchronized prospect responses.</p>
                      </div>
                    </div>
                    <div className="card-body">
                      {replies.length === 0 ? <p className="dashboard-muted">No replies have been synchronized yet.</p> : replies.map((reply) => (
                        <button type="button" key={reply.id} className="dashboard-list-item" onClick={() => router.push('/inbox')}>
                          <strong>{reply.sender_email}</strong>
                          <span>{reply.classification.replace(/_/g, ' ')} · {new Date(reply.received_at).toLocaleDateString()}</span>
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="card dashboard-panel">
                    <div className="card-header">
                      <div>
                        <h2>Recent activity</h2>
                        <p>Automation and workspace events.</p>
                      </div>
                    </div>
                    <div className="card-body">
                      {activity.length === 0 ? <p className="dashboard-muted">No recent workspace activity.</p> : activity.map((item) => (
                        <div key={item.id} className="dashboard-activity-item">
                          <strong>{item.activity_type?.replace(/_/g, ' ') || 'Activity'}</strong>
                          <span>{item.description}</span>
                          <small>{new Date(item.created_at).toLocaleString()}</small>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>

                <p className="dashboard-generated">Metrics generated from live workspace data at {new Date(data.generatedAt).toLocaleString()}.</p>
              </>
            )}
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
