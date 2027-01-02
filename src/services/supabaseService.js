// Supabase data layer. Supabase is the only store for business records: failures
// are reported to the user and thrown — never silently written to localStorage.
// Account scoping here is a convenience; RLS (account_members) is the enforcement.
import { supabase } from '@/lib/supabase'
import { safeSupabaseCall, isValidUUID } from '@/utils/safeSupabase'
import { getCurrentUserSync } from '@/services/authService'
import { reportDataError } from '@/lib/dataErrors'

const now = () => new Date().toISOString()

const toError = (error) => (error instanceof Error ? error : new Error(error?.message || String(error)))

const fail = (action, error) => {
  const err = toError(error)
  reportDataError(action, err)
  return err
}

const requireAccountId = (action) => {
  const user = getCurrentUserSync()
  if (!user || !isValidUUID(user.account_id)) {
    throw fail(action, new Error('You are signed out. Sign in again.'))
  }
  return user.account_id
}

const requireDbId = (action, id) => {
  if (!isValidUUID(String(id))) {
    throw fail(action, new Error('This record only exists in this browser. Import browser data from Settings → Data first.'))
  }
}

const run = async (action, fn) => {
  try {
    return await fn()
  } catch (error) {
    throw fail(action, error)
  }
}

// Wraps the {success, data, error} shape some pages expect, reporting failures.
const wrapped = async (action, fn) => {
  const result = await safeSupabaseCall(fn)
  if (!result.success) reportDataError(action, result.error)
  return result
}

// LEADS OPERATIONS
export const getLeads = async () => {
  const accountId = requireAccountId('load leads')
  return run('load leads', async () => {
    const { data, error } = await supabase
      .from('leads')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data || []
  })
}

export const buildLeadRow = (leadData, accountId) => ({
  business_name: leadData.businessName || leadData.business_name || '',
  contact_name: leadData.contactName || leadData.contact_name || '',
  email: leadData.email || '',
  phone: leadData.phone || '',
  address: leadData.address || '',
  status: leadData.status || 'new',
  source: leadData.source || leadData.lead_source || 'manual',
  notes: leadData.notes || '',
  category: leadData.category || '',
  website: leadData.website || '',
  rating: leadData.rating || 0,
  reviews_count: leadData.rating_count || leadData.reviews_count || 0,
  email_confidence: leadData.email_confidence || 0,
  lead_source: leadData.source || leadData.lead_source || 'manual',
  estimated_value: leadData.estimated_value || leadData.estimatedValue || 0,
  monthly_recurring_revenue: leadData.monthly_recurring_revenue || leadData.monthlyRecurringRevenue || 0,
  proposal_value: leadData.proposal_value || leadData.proposalValue || 0,
  industry: leadData.industry || '',
  lead_score: leadData.lead_score || leadData.leadScore || 0,
  tags: leadData.tags || [],
  domain: leadData.domain || '',
  city: leadData.city || '',
  state: leadData.state || '',
  zip: leadData.zip || '',
  primary_contact_name: leadData.primary_contact_name || leadData.primaryContactName || '',
  primary_contact_title: leadData.primary_contact_title || leadData.primaryContactTitle || '',
  primary_contact_email: leadData.primary_contact_email || leadData.primaryContactEmail || '',
  primary_contact_phone: leadData.primary_contact_phone || leadData.primaryContactPhone || '',
  primary_contact_linkedin: leadData.primary_contact_linkedin || leadData.primaryContactLinkedin || '',
  contacts: leadData.contacts || null,
  opening_hours: leadData.opening_hours || null,
  reviews: leadData.reviews || null,
  google_url: leadData.google_url || leadData.googleUrl || '',
  follow_up_date: leadData.follow_up_date || leadData.followUpDate || null,
  note_entries: leadData.note_entries || [],
  account_id: accountId,
  created_at: now(),
  updated_at: now(),
})

export const addLead = async (leadData) => {
  const accountId = requireAccountId('save lead')
  return run('save lead', async () => {
    const { data, error } = await supabase.from('leads').insert([buildLeadRow(leadData, accountId)]).select().single()
    if (error) throw error
    return data
  })
}

export const updateLead = async (id, updates) => {
  requireDbId('update lead', id)
  const accountId = requireAccountId('update lead')
  return run('update lead', async () => {
    const { data, error } = await supabase
      .from('leads')
      .update({ ...updates, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const deleteLead = async (id) => {
  requireDbId('delete lead', id)
  const accountId = requireAccountId('delete lead')
  return run('delete lead', async () => {
    const { error } = await supabase.from('leads').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// LEAD GROUPS
export const getLeadGroups = async () => {
  const accountId = requireAccountId('load lead groups')
  return run('load lead groups', async () => {
    const { data, error } = await supabase
      .from('lead_groups')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (error) throw error
    return data || []
  })
}

export const addLeadGroup = async ({ name, color }) => {
  const accountId = requireAccountId('create lead group')
  return run('create lead group', async () => {
    const { data, error } = await supabase
      .from('lead_groups')
      .insert([{ name, color, account_id: accountId }])
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const deleteLeadGroup = async (id) => {
  requireDbId('delete lead group', id)
  const accountId = requireAccountId('delete lead group')
  return run('delete lead group', async () => {
    const { error } = await supabase.from('lead_groups').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// CLIENTS OPERATIONS
const normalizeClient = (c) => ({
  ...c,
  businessName: c.business_name || c.businessName || '',
  contactName: c.contact_name || c.contactName || '',
  serviceType: c.service_type || c.serviceType || '',
  monthlyRevenue: c.pricing ?? c.monthlyRevenue ?? 0,
})

export const getClients = async () => {
  const accountId = requireAccountId('load clients')
  return run('load clients', async () => {
    const { data, error } = await supabase
      .from('clients')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return (data || []).map(normalizeClient)
  })
}

export const buildClientRow = (clientData, accountId) => ({
  business_name: clientData.businessName || clientData.business_name || '',
  contact_name: clientData.contactName || clientData.contact_name || '',
  email: clientData.email || '',
  phone: clientData.phone || '',
  address: clientData.address || '',
  service_type: clientData.serviceType || clientData.service_type || '',
  frequency: clientData.frequency || '',
  pricing: clientData.monthlyRevenue || clientData.pricing || 0,
  notes: clientData.notes || '',
  account_id: accountId,
  created_at: now(),
  updated_at: now(),
})

// Returns { success, data, error } (shape used by the Clients page).
export const addClient = async (clientData) => {
  const accountId = requireAccountId('save client')
  return run('save client', async () => {
    const { data, error } = await supabase.from('clients').insert([buildClientRow(clientData, accountId)]).select()
    if (error) throw error
    if (!data || data.length === 0) throw new Error('No data returned from client insertion')
    return { success: true, data: data[0], error: null }
  })
}

export const updateClient = async (id, updates) => {
  requireDbId('update client', id)
  const accountId = requireAccountId('update client')
  return run('update client', async () => {
    const { data, error } = await supabase
      .from('clients')
      .update({ ...updates, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const deleteClient = async (id) => {
  requireDbId('delete client', id)
  const accountId = requireAccountId('delete client')
  return run('delete client', async () => {
    const { error } = await supabase.from('clients').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// LEAD CONVERSION & BULK CLEANUP
export const convertLeadToClient = async (lead) => {
  const monthlyRevenue = Number(lead.monthly_recurring_revenue || lead.monthlyRecurringRevenue || lead.estimated_value || 0) || 0
  const newClient = await addClient({
    businessName: lead.business_name || lead.businessName || '',
    contactName: lead.contact_name || lead.contactName || lead.primary_contact_name || '',
    email: lead.email || lead.primary_contact_email || '',
    phone: lead.phone || lead.primary_contact_phone || '',
    address: lead.address || '',
    serviceType: 'Regular Cleaning',
    frequency: 'Weekly',
    monthlyRevenue,
    notes: lead.won_reason ? `Won reason: ${lead.won_reason}` : '',
  })
  await updateLead(lead.id, { status: 'won', monthly_recurring_revenue: monthlyRevenue })
  return newClient.data
}

export const deleteAllLeads = async () => {
  const accountId = requireAccountId('delete all leads')
  return run('delete all leads', async () => {
    const { error } = await supabase.from('leads').delete().eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

export const deleteAllClients = async () => {
  const accountId = requireAccountId('delete all clients')
  return run('delete all clients', async () => {
    const { error } = await supabase.from('clients').delete().eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// JOBS OPERATIONS
export const getJobs = async () => {
  const accountId = requireAccountId('load jobs')
  return run('load jobs', async () => {
    const { data, error } = await supabase
      .from('jobs')
      .select('*')
      .eq('account_id', accountId)
      .order('date', { ascending: true })
    if (error) throw error
    return data || []
  })
}

export const addJob = async (jobData) => {
  const accountId = requireAccountId('save job')
  return run('save job', async () => {
    const { data, error } = await supabase
      .from('jobs')
      .insert([{ ...jobData, account_id: accountId, created_at: now(), updated_at: now() }])
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const updateJob = async (id, updates) => {
  requireDbId('update job', id)
  const accountId = requireAccountId('update job')
  return run('update job', async () => {
    const { data, error } = await supabase
      .from('jobs')
      .update({ ...updates, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const deleteJob = async (id) => {
  requireDbId('delete job', id)
  const accountId = requireAccountId('delete job')
  return run('delete job', async () => {
    const { error } = await supabase.from('jobs').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// EMPLOYEES OPERATIONS
export const getEmployees = async () => {
  const accountId = requireAccountId('load employees')
  return run('load employees', async () => {
    const { data, error } = await supabase
      .from('employees')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data || []
  })
}

// Returns { success, data, error }.
export const addEmployee = async (employeeData) => {
  const accountId = requireAccountId('save employee')
  return wrapped('save employee', async () => {
    const { data, error } = await supabase
      .from('employees')
      .insert([{
        name: employeeData.name,
        email: employeeData.email,
        phone: employeeData.phone,
        position: employeeData.position,
        hourly_rate: employeeData.hourly_rate,
        address: employeeData.address,
        status: employeeData.status,
        hire_date: employeeData.hire_date,
        account_id: accountId,
        created_at: now(),
        updated_at: now(),
      }])
      .select()
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) throw new Error('No data returned from employee insertion')
    return data[0]
  })
}

export const updateEmployee = async (id, employeeData) => {
  requireDbId('update employee', id)
  const accountId = requireAccountId('update employee')
  return run('update employee', async () => {
    const { data, error } = await supabase
      .from('employees')
      .update({ ...employeeData, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
    if (error) throw error
    return data[0]
  })
}

export const deleteEmployee = async (id) => {
  requireDbId('delete employee', id)
  const accountId = requireAccountId('delete employee')
  return run('delete employee', async () => {
    const { error } = await supabase.from('employees').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// INVOICES OPERATIONS
export const getInvoices = async () => {
  const accountId = requireAccountId('load invoices')
  return run('load invoices', async () => {
    const { data, error } = await supabase
      .from('invoices')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return data || []
  })
}

// Returns { success, data, error }.
export const addInvoice = async (invoiceData) => {
  const accountId = requireAccountId('save invoice')
  return wrapped('save invoice', async () => {
    const { data, error } = await supabase
      .from('invoices')
      .insert([{
        invoice_number: invoiceData.invoice_number,
        client_name: invoiceData.client_name,
        client_email: invoiceData.client_email,
        issue_date: invoiceData.issue_date,
        due_date: invoiceData.due_date,
        status: invoiceData.status,
        items: invoiceData.items || [],
        subtotal: parseFloat(invoiceData.subtotal) || 0,
        tax: parseFloat(invoiceData.tax) || 0,
        total: parseFloat(invoiceData.total) || 0,
        notes: invoiceData.notes,
        account_id: accountId,
        created_at: now(),
        updated_at: now(),
      }])
      .select()
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) throw new Error('No data returned from invoice insertion')
    return data[0]
  })
}

export const updateInvoice = async (id, invoiceData) => {
  requireDbId('update invoice', id)
  const accountId = requireAccountId('update invoice')
  return run('update invoice', async () => {
    const { data, error } = await supabase
      .from('invoices')
      .update({ ...invoiceData, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
    if (error) throw error
    return data[0]
  })
}

export const deleteInvoice = async (id) => {
  requireDbId('delete invoice', id)
  const accountId = requireAccountId('delete invoice')
  return run('delete invoice', async () => {
    const { error } = await supabase.from('invoices').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return true
  })
}

// Complete lead communication and sales timeline. The browser only reads rows
// allowed by workspace RLS; server automation writes the underlying activity rows.
export const getLeadTimeline = async (leadId) => {
  requireDbId('load lead timeline', leadId)
  const accountId = requireAccountId('load lead timeline')
  return run('load lead timeline', async () => {
    const [activitiesResult, messagesResult, repliesResult] = await Promise.all([
      supabase
        .from('lead_activities')
        .select('id,lead_id,activity_type,description,metadata,created_at')
        .eq('account_id', accountId)
        .eq('lead_id', leadId)
        .order('created_at', { ascending: false })
        .limit(80),
      supabase
        .from('lead_messages')
        .select('id,lead_id,subject,body,status,direction,provider,recipient_email,sender_email,created_at,sent_at,provider_accepted_at,error')
        .eq('account_id', accountId)
        .eq('lead_id', leadId)
        .order('created_at', { ascending: false })
        .limit(80),
      supabase
        .from('outreach_replies')
        .select('id,lead_id,sender_email,subject,body_preview,body_text,classification,disposition,received_at,provider')
        .eq('account_id', accountId)
        .eq('lead_id', leadId)
        .order('received_at', { ascending: false })
        .limit(80),
    ])
    if (activitiesResult.error) throw activitiesResult.error
    if (messagesResult.error) throw messagesResult.error
    if (repliesResult.error) throw repliesResult.error

    const items = [
      ...(activitiesResult.data || []).map((item) => ({
        id: `activity-${item.id}`,
        type: 'activity',
        timestamp: item.created_at,
        title: String(item.activity_type || 'activity').replace(/_/g, ' '),
        body: item.description || '',
        metadata: item.metadata || {},
      })),
      ...(messagesResult.data || []).map((item) => ({
        id: `message-${item.id}`,
        type: item.direction === 'inbound' ? 'reply' : 'message',
        timestamp: item.provider_accepted_at || item.sent_at || item.created_at,
        title: item.direction === 'inbound' ? 'Inbound message' : `Outreach ${String(item.status || '').replace(/_/g, ' ')}`,
        subject: item.subject,
        body: item.body,
        provider: item.provider,
        status: item.status,
        sender: item.sender_email,
        recipient: item.recipient_email,
        error: item.error,
      })),
      ...(repliesResult.data || []).map((item) => ({
        id: `reply-${item.id}`,
        type: 'reply',
        timestamp: item.received_at,
        title: `Prospect reply · ${String(item.classification || 'needs review').replace(/_/g, ' ')}`,
        subject: item.subject,
        body: item.body_preview,
        provider: item.provider,
        status: item.disposition,
        sender: item.sender_email,
      })),
    ]
    return items.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0))
  })
}

// Workspace-wide reply summaries used for template performance reporting. These
// rows are already scoped by workspace RLS and intentionally omit raw bodies.
export const getOutreachReplySummaries = async () => {
  const accountId = requireAccountId('load outreach replies')
  return run('load outreach replies', async () => {
    const { data, error } = await supabase
      .from('outreach_replies')
      .select('id,lead_id,campaign_id,original_message_id,conversation_id,internet_message_id,sender_email,subject,body_preview,classification,disposition,requires_attention,received_at,provider')
      .eq('account_id', accountId)
      .order('received_at', { ascending: false })
      .limit(1000)
    if (error) throw error
    return data || []
  })
}

// DASHBOARD STATS
export const getDashboardStats = async () => {
  const accountId = requireAccountId('load dashboard stats')
  return run('load dashboard stats', async () => {
    const [leadsResult, clientsResult, jobsResult] = await Promise.all([
      supabase.from('leads').select('id').eq('account_id', accountId),
      supabase.from('clients').select('pricing').eq('account_id', accountId),
      supabase.from('jobs').select('date').eq('account_id', accountId),
    ])
    const firstError = leadsResult.error || clientsResult.error || jobsResult.error
    if (firstError) throw firstError

    const today = new Date().toDateString()
    return {
      totalLeads: leadsResult.data?.length || 0,
      totalClients: clientsResult.data?.length || 0,
      monthlyProfit: clientsResult.data?.reduce((sum, client) => sum + (client.pricing || 0), 0) || 0,
      jobsToday: jobsResult.data?.filter((job) => new Date(job.date).toDateString() === today).length || 0,
    }
  })
}


// Durable outreach messages. Binary attachment content is stored only for drafts
// and sending-time reconstruction; the lead_messages row always carries metadata.
const attachmentMetadata = (attachments = []) => attachments.map((attachment) => ({
  filename: attachment.filename,
  contentType: attachment.contentType,
  size: attachment.size,
}))

export const createMessageRecord = async (messageData) => {
  const accountId = requireAccountId('save message')
  const user = getCurrentUserSync()
  return run('save message', async () => {
    const nowIso = now()
    const row = {
      lead_id: isValidUUID(String(messageData.leadId || messageData.lead_id || '')) ? (messageData.leadId || messageData.lead_id) : null,
      account_id: accountId,
      campaign_id: isValidUUID(String(messageData.campaignId || messageData.campaign_id || '')) ? (messageData.campaignId || messageData.campaign_id) : null,
      parent_message_id: isValidUUID(String(messageData.parentMessageId || messageData.parent_message_id || '')) ? (messageData.parentMessageId || messageData.parent_message_id) : null,
      conversation_id: messageData.conversationId || messageData.conversation_id || null,
      reply_to_internet_message_id: messageData.replyToInternetMessageId || messageData.reply_to_internet_message_id || null,
      subject: messageData.subject || '',
      body: messageData.body || '',
      html_body: messageData.html || null,
      template_id: messageData.template || messageData.templateId || 'custom',
      status: messageData.status || 'draft',
      recipient_email: messageData.to || messageData.recipientEmail || messageData.recipient_email || '',
      sender_email: messageData.senderEmail || messageData.sender_email || user?.email || '',
      direction: 'outbound',
      provider: messageData.provider || 'pending',
      attachments_metadata: attachmentMetadata(messageData.attachments),
      scheduled_for: messageData.scheduledFor || messageData.scheduled_for || null,
      approved_at: messageData.status === 'approved' ? nowIso : (messageData.approvedAt || null),
      approved_by: messageData.status === 'approved' ? user?.id || null : (messageData.approvedBy || null),
      created_by: user?.id || null,
      created_at: nowIso,
      updated_at: nowIso,
    }
    const attachments = Array.isArray(messageData.attachments) ? messageData.attachments : []
    const attachmentRows = attachments.map((attachment) => ({
      filename: attachment.filename,
      content_type: attachment.contentType,
      size_bytes: attachment.size,
      content_base64: attachment.content,
    }))
    const { data, error } = await supabase.rpc('create_message_with_attachments', {
      p_message: row,
      p_attachments: attachmentRows,
    })
    if (error) throw error
    return data
  })
}

export const updateMessageRecord = async (id, updates) => {
  requireDbId('update message', id)
  const accountId = requireAccountId('update message')
  return run('update message', async () => {
    const { data, error } = await supabase
      .from('lead_messages')
      .update({ ...updates, updated_at: now() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export const getMessageRecords = async (leadId = null) => {
  const accountId = requireAccountId('load messages')
  return run('load messages', async () => {
    let query = supabase
      .from('lead_messages')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (leadId) query = query.eq('lead_id', leadId)
    const { data, error } = await query
    if (error) throw error
    return data || []
  })
}

export const saveMessageDraft = async (messageData) => createMessageRecord({ ...messageData, status: 'draft' })

export const deleteAllMessages = async () => {
  const accountId = requireAccountId('delete all messages')
  return run('delete all messages', async () => {
    const { error } = await supabase.from('lead_messages').delete().eq('account_id', accountId)
    if (error) throw error
    localStorage.removeItem('sentMessages')
    localStorage.removeItem('scheduledMessages')
    return true
  })
}

export const clearAllLocalData = () => {
  const keys = [
    'fluxone_leads',
    'fluxone_clients',
    'fluxone_jobs',
    'fluxone_invoices',
    'fluxone_employees',
    'lead_groups',
    'lead_notes',
    'lead_tags',
    'lead_status_updates',
    'lead_follow_up_dates',
    'lead_group_assignments',
    'lead_schedule_notes',
    'sentMessages',
    'scheduledMessages',
    'fluxone_business_profile',
    'fluxone_general_settings',
    'fluxone_integrations',
  ]
  keys.forEach((key) => localStorage.removeItem(key))
  return true
}
