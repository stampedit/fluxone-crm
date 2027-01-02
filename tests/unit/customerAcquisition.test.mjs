import { describe, expect, it } from 'vitest';
import { PIPELINE_STAGES, isClosedPipelineStatus, normalizePipelineStatus } from '@/lib/salesPipeline';
import { normalizeSenderIdentity, senderMessageOptions, senderSignature, validateSenderIdentityPatch } from '@/lib/server/senderIdentity';
import { AGENT_ACTIONS, agentActionNames } from '@/lib/server/agentActions';
import { generateMessage, getMessagePresets } from '@/services/messageGenerator';
import { normalizeComplianceText } from '@/utils/emailFormatting';

describe('customer acquisition pipeline normalization', () => {
  it('defines exactly the required ten owner-facing stages', () => {
    expect(PIPELINE_STAGES.map((stage) => stage.id)).toEqual([
      'new', 'qualified', 'contacted', 'responded', 'interested',
      'walkthrough_scheduled', 'proposal_sent', 'negotiation', 'won', 'lost',
    ]);
  });

  it('normalizes legacy statuses without changing unknown data into wins or losses', () => {
    expect(normalizePipelineStatus('meeting_booked')).toBe('walkthrough_scheduled');
    expect(normalizePipelineStatus('walkthrough')).toBe('walkthrough_scheduled');
    expect(normalizePipelineStatus('client')).toBe('won');
    expect(normalizePipelineStatus('No email found')).toBe('new');
    expect(normalizePipelineStatus('unexpected')).toBe('new');
  });

  it('identifies only won and lost as closed outcomes', () => {
    expect(isClosedPipelineStatus('won')).toBe(true);
    expect(isClosedPipelineStatus('lost')).toBe(true);
    expect(isClosedPipelineStatus('proposal_sent')).toBe(false);
  });
});

describe('workspace sender identity', () => {
  it('normalizes the Minor Cleaning Service identity and generated signature', () => {
    const identity = normalizeSenderIdentity({});
    expect(identity.display_name).toBe('James Minor');
    expect(identity.company_name).toBe('Minor Cleaning Service LLC');
    expect(identity.business_phone).toBe('(605) 940-8363');
    const signature = senderSignature(identity);
    expect(signature).toContain('James Minor');
    expect(signature).toContain('Owner | Minor Cleaning Service LLC');
    expect(signature).toContain('(605) 940-8363');
  });

  it('validates sender settings without accepting invalid email identity', () => {
    expect(() => validateSenderIdentityPatch({ business_email: 'not-an-email' })).toThrow(/invalid/i);
    expect(() => validateSenderIdentityPatch({ opt_out_text: 'stop' })).toThrow(/opt-out/i);
    expect(validateSenderIdentityPatch({ display_name: ' James Minor ', website: ' minorcleaningservices.com ' })).toEqual({
      display_name: 'James Minor',
      website: 'minorcleaningservices.com',
    });
  });

  it('passes signature, postal address and opt-out language to message generation options', () => {
    const options = senderMessageOptions({ mailing_address: '3600 S Broek Dr, Unit 2, Sioux Falls, SD 57106' });
    expect(options.senderBusinessLegal).toBe('Minor Cleaning Service LLC');
    expect(options.signature).toContain('James Minor');
    expect(options.postalAddress).toContain('Sioux Falls');
    expect(options.optOutText).toContain('reply "no thanks"');
  });

  it('normalizes multi-line mailing addresses for send-time compliance validation', () => {
    const postal = '3600 S Broek Dr, Unit 2, Sioux Falls, SD 57106';
    const formatted = `Minor Cleaning Service LLC
3600 S Broek Dr, Unit 2
Sioux Falls, SD 57106

If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.`;
    expect(normalizeComplianceText(formatted)).toContain(normalizeComplianceText(postal));
  });

});

describe('agent action surface', () => {
  it('exposes the required workflow actions without unrestricted database access', () => {
    const names = agentActionNames();
    for (const required of [
      'find_leads', 'list_leads', 'save_leads', 'update_lead_status', 'prepare_outreach',
      'approve_message', 'send_message', 'check_responses', 'schedule_followups',
      'pause_campaign', 'resume_campaign', 'get_sales_report',
    ]) expect(names).toContain(required);
    expect(names).not.toContain('sql');
    expect(names).not.toContain('query_database');
  });

  it('documents that external sending is separately admin-confirmed', () => {
    const send = AGENT_ACTIONS.find((action) => action.name === 'send_message');
    expect(send.permission).toBe('admin');
    expect(send.description).toContain('confirmExternalCommunication=true');
  });
});

describe('lead discovery qualification and dedupe helpers', () => {
  it('prioritizes leads with verified contact paths and public business information', async () => {
    const { qualifyBusiness } = await import('@/lib/leadQualification');
    const strong = qualifyBusiness({
      name: 'Downtown Commercial Office',
      email: 'office@example.com',
      phone: '(605) 555-0100',
      website: 'example.com',
      contacts: [{ name: 'Facilities Manager' }],
      rating: 4.4,
      user_ratings_total: 25,
      types: ['office'],
    }, 'commercial offices');
    expect(strong.qualified).toBe(true);
    expect(strong.priority).toBe('High');

    const weak = qualifyBusiness({ name: 'Unknown Business' }, 'commercial offices');
    expect(weak.qualified).toBe(false);
    expect(weak.priority).toBe('Low');
  });

  it('creates normalized email and business-location duplicate keys', async () => {
    const { businessDuplicateKeys } = await import('@/lib/leadQualification');
    expect(businessDuplicateKeys({
      business_name: 'Example  Properties',
      email: 'OFFICE@example.com',
      address: '100 Main St',
      city: 'Sioux Falls',
      state: 'SD',
    })).toEqual([
      'email:office@example.com',
      'business:example properties|100 main st|sioux falls|sd',
    ]);
  });
});


describe('expanded outreach template library', () => {
  const options = {
    senderName: 'James Minor',
    senderFirstName: 'James',
    senderTitle: 'Owner',
    senderBusiness: 'Minor Cleaning Service',
    senderBusinessLegal: 'Minor Cleaning Service LLC',
    senderPhone: '(605) 940-8363',
    senderWebsite: 'minorcleaningservices.com',
    senderCity: 'Sioux Falls',
    postalAddress: '3600 S Broek Dr, Unit 2, Sioux Falls, SD 57106',
  };

  it('adapts initial outreach to industrial and automotive industries', () => {
    const warehouse = generateMessage({ business_name: 'ABC Warehouse', industry: 'warehouse', city: 'Sioux Falls' }, options);
    expect(warehouse.body).toContain('warehouse, production-area and office cleaning');
    expect(warehouse.body).toContain('warehouses and industrial facilities');

    const dealership = generateMessage({ business_name: 'ABC Autos', industry: 'car dealership', city: 'Sioux Falls' }, options);
    expect(dealership.body).toContain('showroom, service-lane and customer-area cleaning');
    expect(dealership.body).not.toContain('{{');
  });

  it('provides direct, walkthrough, backup, final, response, proposal and re-engagement templates', () => {
    const presets = getMessagePresets().map((preset) => preset.messageType);
    for (const type of ['shortDirect', 'walkthroughInvite', 'backupOffer', 'followup3', 'interestedResponse', 'walkthroughConfirmation', 'proposalFollowup', 'reengagement']) {
      expect(presets).toContain(type);
      const generated = generateMessage({ business_name: 'Example Properties', contact_name: 'Sam Lee', industry: 'office', city: 'Sioux Falls' }, { ...options, messageType: type });
      expect(generated.subject.length).toBeGreaterThan(4);
      expect(generated.body).not.toContain('{{');
      expect(generated.body).toContain('James Minor');
      expect(generated.body).toContain('Minor Cleaning Service LLC\n3600 S Broek Dr, Unit 2\nSioux Falls, SD 57106');
      expect(generated.body).not.toContain('Minor Cleaning Service LLC, 3600 S Broek Dr');
      expect(generated.body).toContain('reply "no thanks"');
    }
  });

  it('does not duplicate the configured signature when templates already end cleanly', () => {
    const generated = generateMessage({ business_name: 'Example Properties', industry: 'office', city: 'Sioux Falls' }, { ...options, messageType: 'shortDirect' });
    expect(generated.body.match(/James Minor/g)?.length).toBeGreaterThan(0);
    expect(generated.body.match(/Owner \| Minor Cleaning Service LLC/g)?.length).toBe(1);
  });
});
