// Finds business records that older FluxOne versions kept only in this browser
// and copies them into Supabase. Originals are archived (renamed), never deleted.
import { getLeads, addLead, updateLead, getClients, addClient, getLeadGroups, addLeadGroup } from '@/services/supabaseService'
import { isValidUUID } from '@/utils/safeSupabase'
import { getCurrentUserSync } from '@/services/authService'

const KEYS = {
  leads: 'fluxone_leads',
  clients: 'fluxone_clients',
  groups: 'lead_groups',
  groupAssignments: 'lead_group_assignments',
  statusUpdates: 'lead_status_updates',
  followUps: 'lead_follow_up_dates',
  scheduleNotes: 'lead_schedule_notes',
  notes: 'lead_notes',
  tags: 'lead_tags',
}

const VALID_STATUSES = ['new', 'contacted', 'meeting_booked', 'walkthrough', 'interested', 'won', 'lost', 'client']

const read = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(fallback)) return Array.isArray(value) ? value : fallback
    return value && typeof value === 'object' && !Array.isArray(value) ? value : fallback
  } catch {
    return fallback
  }
}

const readAll = () => ({
  leads: read(KEYS.leads, []),
  clients: read(KEYS.clients, []),
  groups: read(KEYS.groups, []),
  groupAssignments: read(KEYS.groupAssignments, {}),
  statusUpdates: read(KEYS.statusUpdates, {}),
  followUps: read(KEYS.followUps, {}),
  scheduleNotes: read(KEYS.scheduleNotes, {}),
  notes: read(KEYS.notes, {}),
  tags: read(KEYS.tags, {}),
})

const leadKey = (l) => `${(l.business_name || l.businessName || '').trim().toLowerCase()}|${(l.address || '').trim().toLowerCase()}`
const clientKey = (c) => `${(c.business_name || c.businessName || '').trim().toLowerCase()}|${(c.email || '').trim().toLowerCase()}`

export const scanBrowserData = () => {
  if (typeof window === 'undefined') return { total: 0 }
  const d = readAll()
  const updatedLeadIds = new Set([
    ...Object.keys(d.groupAssignments), ...Object.keys(d.statusUpdates), ...Object.keys(d.followUps),
    ...Object.keys(d.scheduleNotes), ...Object.keys(d.notes), ...Object.keys(d.tags),
  ])
  const summary = {
    leads: d.leads.length,
    clients: d.clients.length,
    groups: d.groups.length,
    leadUpdates: updatedLeadIds.size,
  }
  return { ...summary, total: summary.leads + summary.clients + summary.groups + summary.leadUpdates }
}

const archive = (key) => {
  const value = localStorage.getItem(key)
  if (value === null) return
  localStorage.setItem(`fluxone_imported_${key}`, value)
  localStorage.removeItem(key)
}

// Records saved by another workspace in this browser are left alone (not imported, not archived).
const fromOtherWorkspace = (record, accountId) => Boolean(record.account_id) && record.account_id !== accountId

export const importBrowserData = async () => {
  const d = readAll()
  const accountId = getCurrentUserSync()?.account_id
  if (!accountId) throw new Error('You are signed out. Sign in again.')
  const result = { groupsImported: 0, leadsImported: 0, leadsSkipped: 0, clientsImported: 0, clientsSkipped: 0, leadsUpdated: 0, failures: [] }
  const failedKeys = new Set()
  const failure = (key, label, error) => {
    failedKeys.add(key)
    result.failures.push(`${label}: ${error?.message || error}`)
  }

  // Groups
  const groupIdMap = {}
  const existingGroups = await getLeadGroups()
  for (const g of d.groups) {
    const match = existingGroups.find((e) => e.name.trim().toLowerCase() === String(g.name || '').trim().toLowerCase())
    if (match) { groupIdMap[g.id] = match.id; continue }
    try {
      const created = await addLeadGroup({ name: g.name || 'Imported group', color: g.color || null })
      groupIdMap[g.id] = created.id
      result.groupsImported++
    } catch (e) { failure(KEYS.groups, `Group "${g.name}"`, e) }
  }

  // Browser-only leads
  const dbLeads = await getLeads()
  const dbLeadIds = new Set(dbLeads.map((l) => l.id))
  const dbLeadKeys = new Map(dbLeads.map((l) => [leadKey(l), l.id]))
  const leadIdMap = {}
  for (const l of d.leads) {
    if (fromOtherWorkspace(l, accountId)) {
      failure(KEYS.leads, `Lead "${l.business_name || l.businessName}"`, 'belongs to a different workspace; left in this browser')
      continue
    }
    const key = leadKey(l)
    if (dbLeadKeys.has(key)) {
      leadIdMap[l.id] = dbLeadKeys.get(key)
      result.leadsSkipped++
      continue
    }
    try {
      const created = await addLead(l)
      leadIdMap[l.id] = created.id
      dbLeadIds.add(created.id)
      dbLeadKeys.set(key, created.id)
      result.leadsImported++
    } catch (e) { failure(KEYS.leads, `Lead "${l.business_name || l.businessName}"`, e) }
  }

  // Clients
  const dbClientKeys = new Set((await getClients()).map(clientKey))
  for (const c of d.clients) {
    if (fromOtherWorkspace(c, accountId)) {
      failure(KEYS.clients, `Client "${c.business_name || c.businessName}"`, 'belongs to a different workspace; left in this browser')
      continue
    }
    if (dbClientKeys.has(clientKey(c))) { result.clientsSkipped++; continue }
    try {
      await addClient(c)
      dbClientKeys.add(clientKey(c))
      result.clientsImported++
    } catch (e) { failure(KEYS.clients, `Client "${c.business_name || c.businessName}"`, e) }
  }

  // Per-lead pipeline data (status, follow-up, notes, tags, group)
  const ids = new Set([
    ...Object.keys(d.groupAssignments), ...Object.keys(d.statusUpdates), ...Object.keys(d.followUps),
    ...Object.keys(d.scheduleNotes), ...Object.keys(d.notes), ...Object.keys(d.tags),
  ])
  const dbById = new Map(dbLeads.map((l) => [l.id, l]))
  const overrideKeys = [KEYS.groupAssignments, KEYS.statusUpdates, KEYS.followUps, KEYS.scheduleNotes, KEYS.notes, KEYS.tags]
  for (const rawId of ids) {
    const id = leadIdMap[rawId] || rawId
    if (!isValidUUID(String(id)) || !dbLeadIds.has(id)) {
      // Keep these browser changes: the lead wasn't imported or isn't visible in this workspace.
      overrideKeys.forEach((k) => failedKeys.add(k))
      result.failures.push(`Pipeline changes for lead ${rawId}: lead not found in this workspace; left in this browser`)
      continue
    }
    const current = dbById.get(id) || {}
    const patch = {}
    const status = d.statusUpdates[rawId]
    // Only fill in a stage the database never advanced; never move a lead backwards.
    if (VALID_STATUSES.includes(status) && (!current.status || current.status === 'new') && status !== current.status) patch.status = status
    if (d.followUps[rawId] && !current.follow_up_date) patch.follow_up_date = d.followUps[rawId]
    if (d.scheduleNotes[rawId] && !current.schedule_notes) patch.schedule_notes = d.scheduleNotes[rawId]
    const group = groupIdMap[d.groupAssignments[rawId]]
    if (group && !current.group_id) patch.group_id = group
    if (Array.isArray(d.notes[rawId]) && d.notes[rawId].length) {
      const existing = Array.isArray(current.note_entries) ? current.note_entries : []
      const seen = new Set(existing.map((n) => n.id))
      const merged = [...existing, ...d.notes[rawId].filter((n) => !seen.has(n.id))]
      if (merged.length !== existing.length) patch.note_entries = merged
    }
    if (Array.isArray(d.tags[rawId]) && d.tags[rawId].length) {
      const existing = Array.isArray(current.tags) ? current.tags : []
      const merged = [...new Set([...existing, ...d.tags[rawId]])]
      if (merged.length !== existing.length) patch.tags = merged
    }
    if (Object.keys(patch).length === 0) continue
    try {
      await updateLead(id, patch)
      result.leadsUpdated++
    } catch (e) { overrideKeys.forEach((k) => failedKeys.add(k)); result.failures.push(`Lead update ${id}: ${e.message}`) }
  }

  Object.values(KEYS).forEach((key) => { if (!failedKeys.has(key)) archive(key) })
  return result
}
