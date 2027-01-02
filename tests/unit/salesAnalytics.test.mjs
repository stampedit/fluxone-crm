import { describe, expect, it } from 'vitest';
import { buildSalesAnalytics } from '@/lib/salesAnalytics';

const now = new Date('2026-01-31T12:00:00.000Z');

const leads = [
  {
    id: 'lead-1',
    status: 'won',
    industry: 'commercial offices',
    created_at: '2026-01-02T10:00:00.000Z',
    qualified_at: '2026-01-02T11:00:00.000Z',
    won_at: '2026-01-20T10:00:00.000Z',
    monthly_recurring_revenue: 500,
  },
  {
    id: 'lead-2',
    status: 'proposal_sent',
    industry: 'commercial offices',
    created_at: '2026-01-03T10:00:00.000Z',
    walkthrough_at: '2026-01-15T10:00:00.000Z',
    proposal_sent_at: '2026-01-25T10:00:00.000Z',
    proposal_value: 12000,
    estimated_value: 10000,
    monthly_recurring_revenue: 800,
  },
  {
    id: 'lead-3',
    status: 'lost',
    industry: 'warehouses',
    created_at: '2025-11-01T10:00:00.000Z',
    lost_at: '2025-12-15T10:00:00.000Z',
  },
  {
    id: 'lead-1',
    status: 'won',
    industry: 'commercial offices',
    monthly_recurring_revenue: 500,
  },
];

const messages = [
  {
    id: 'message-1',
    lead_id: 'lead-1',
    campaign_id: 'campaign-1',
    template_id: 'office-intro',
    status: 'provider_accepted',
    direction: 'outbound',
    recipient_email: 'one@example.com',
    follow_up_number: 0,
    provider_accepted_at: '2026-01-02T10:00:00.000Z',
    created_at: '2026-01-02T09:00:00.000Z',
  },
  {
    id: 'message-1',
    lead_id: 'lead-1',
    campaign_id: 'campaign-1',
    template_id: 'office-intro',
    status: 'provider_accepted',
    direction: 'outbound',
  },
  {
    id: 'message-2',
    lead_id: 'lead-1',
    campaign_id: 'campaign-1',
    template_id: 'office-followup',
    status: 'sent',
    direction: 'outbound',
    recipient_email: 'one@example.com',
    follow_up_number: 1,
    provider_accepted_at: '2026-01-10T10:00:00.000Z',
    created_at: '2026-01-10T09:00:00.000Z',
  },
  {
    id: 'message-3',
    lead_id: 'lead-2',
    campaign_id: 'campaign-1',
    template_id: 'office-intro',
    status: 'provider_accepted',
    direction: 'outbound',
    recipient_email: 'two@example.com',
    follow_up_number: 0,
    provider_accepted_at: '2026-01-12T10:00:00.000Z',
    created_at: '2026-01-12T09:00:00.000Z',
  },
  {
    id: 'message-4',
    lead_id: 'lead-2',
    campaign_id: 'campaign-1',
    template_id: 'office-followup',
    status: 'failed',
    direction: 'outbound',
    recipient_email: 'two@example.com',
    follow_up_number: 1,
    provider_attempted_at: '2026-01-14T10:00:00.000Z',
    created_at: '2026-01-14T09:00:00.000Z',
  },
];

const replies = [
  {
    id: 'reply-1',
    lead_id: 'lead-1',
    campaign_id: 'campaign-1',
    original_message_id: 'message-1',
    classification: 'interested',
    sender_email: 'one@example.com',
    received_at: '2026-01-11T10:00:00.000Z',
  },
  {
    id: 'reply-1',
    lead_id: 'lead-1',
    original_message_id: 'message-1',
    classification: 'interested',
  },
  {
    id: 'reply-2',
    lead_id: 'lead-1',
    campaign_id: 'campaign-1',
    original_message_id: 'message-1',
    classification: 'needs_human_review',
    sender_email: 'one@example.com',
    received_at: '2026-01-12T10:00:00.000Z',
  },
];

const fixture = () => buildSalesAnalytics({
  leads,
  messages,
  replies,
  campaigns: [{ id: 'campaign-1', name: 'Sioux Falls offices', status: 'active' }],
  clients: [{ id: 'client-1', pricing: 999 }],
  now,
  periodDays: 30,
});

describe('sales analytics aggregation', () => {
  it('uses deduplicated real outreach events and distinct conversation response rates', () => {
    const analytics = fixture();
    expect(analytics.metrics.emailsSent).toBe(3);
    expect(analytics.metrics.deliveryFailures).toBe(1);
    expect(analytics.metrics.contactsAttempted).toBe(2);
    expect(analytics.metrics.responsesReceived).toBe(2);
    expect(analytics.metrics.conversationsWithReplies).toBe(1);
    expect(analytics.metrics.responseRate).toBe(0.5);
    expect(analytics.metrics.positiveResponseRate).toBe(0.5);
  });

  it('separates won recurring revenue from estimated open pipeline and client billing records', () => {
    const analytics = fixture();
    expect(analytics.metrics.monthlyRecurringRevenue).toBe(500);
    expect(analytics.metrics.annualContractValue).toBe(6000);
    expect(analytics.metrics.clientBillingMrr).toBe(999);
    expect(analytics.metrics.estimatedPipelineValue).toBe(12000);
    expect(analytics.metrics.pipelineMrr).toBe(800);
    expect(analytics.metrics.conversionRate).toBeCloseTo(1 / 3);
    expect(analytics.metrics.closeRate).toBe(0.5);
  });

  it('reports period milestones from truthful timestamps', () => {
    const analytics = fixture();
    expect(analytics.period.leadsDiscovered).toBe(2);
    expect(analytics.period.leadsQualified).toBe(1);
    expect(analytics.period.emailsSent).toBe(3);
    expect(analytics.period.replies).toBe(2);
    expect(analytics.period.positiveResponses).toBe(1);
    expect(analytics.period.walkthroughsBooked).toBe(1);
    expect(analytics.period.proposalsSubmitted).toBe(1);
    expect(analytics.period.contractsWon).toBe(1);
    expect(analytics.period.wonMrr).toBe(500);
    expect(analytics.period.closeRate).toBe(1);
  });

  it('breaks performance down by industry, campaign, template and follow-up step without double-counting replies', () => {
    const analytics = fixture();
    const office = analytics.byIndustry.find((row) => row.industry === 'commercial offices');
    expect(office).toMatchObject({ sent: 3, failed: 1, replies: 2, conversationsWithReplies: 1, positiveConversations: 1, won: 1, wonMrr: 500, pipelineValue: 12000 });

    const campaign = analytics.byCampaign.find((row) => row.campaignId === 'campaign-1');
    expect(campaign).toMatchObject({ name: 'Sioux Falls offices', sent: 3, failed: 1, replies: 2, won: 1, wonMrr: 500 });
    expect(analytics.byCampaign.some((row) => row.campaignId === 'unattributed')).toBe(false);

    const intro = analytics.byTemplate.find((row) => row.templateId === 'office-intro');
    expect(intro).toMatchObject({ sent: 2, replies: 2, conversationsWithReplies: 1, positiveConversations: 1 });
    expect(intro.responseRate).toBe(0.5);

    expect(analytics.byFollowUpSequence.find((row) => row.step === 0)).toMatchObject({ sent: 2, replies: 2 });
    expect(analytics.byFollowUpSequence.find((row) => row.step === 1)).toMatchObject({ sent: 1, failed: 1 });
  });


  it('counts failed outreach as a contact attempt without inflating sends or response denominators', () => {
    const analytics = buildSalesAnalytics({
      now,
      messages: [{
        id: 'failed-only',
        status: 'failed',
        direction: 'outbound',
        recipient_email: 'failed@example.com',
        provider_attempted_at: '2026-01-10T10:00:00.000Z',
        created_at: '2026-01-10T09:00:00.000Z',
      }],
    });
    expect(analytics.metrics.contactsAttempted).toBe(1);
    expect(analytics.metrics.emailsSent).toBe(0);
    expect(analytics.metrics.deliveryFailures).toBe(1);
    expect(analytics.metrics.responseRate).toBe(0);
    expect(analytics.period.contactsAttempted).toBe(1);
  });

  it('handles empty workspaces without fabricated results', () => {
    const analytics = buildSalesAnalytics({ now });
    expect(analytics.metrics.totalLeads).toBe(0);
    expect(analytics.metrics.responseRate).toBe(0);
    expect(analytics.period.emailsSent).toBe(0);
    expect(analytics.byIndustry).toEqual([]);
  });
});
