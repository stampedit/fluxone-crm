import { createClient, SupabaseClient } from '@supabase/supabase-js'

// Created lazily so builds and server prerenders don't need Supabase env vars;
// any real use without configuration fails loudly instead of silently.
let client: SupabaseClient | null = null

export const isSupabaseConfigured = () =>
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY))

export const getSupabase = (): SupabaseClient => {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) {
    throw new Error('Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).')
  }
  client = createClient(url, key, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      storageKey: 'fluxone-auth-token',
    },
  })
  return client
}

export const supabase = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const real = getSupabase() as unknown as Record<string | symbol, unknown>
    const value = real[prop] as unknown
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(real) : value
  },
})

// Database table interfaces
export interface Lead {
  id: string
  business_name: string
  contact_name: string
  email: string
  phone: string
  address: string
  status: string
  source: string
  notes: string
  account_id: string
  created_at: string
  updated_at: string
}

export interface Client {
  id: string
  business_name: string
  contact_name: string
  email: string
  phone: string
  address: string
  service_type: string
  frequency: string
  pricing: number
  account_id: string
  created_at: string
  updated_at: string
}

export interface Job {
  id: string
  client_name: string
  date: string
  time: string
  duration: string
  service_type: string
  status: string
  notes: string
  client_phone: string
  client_email: string
  employee_id?: string
  employee_name?: string
  account_id: string
  created_at: string
  updated_at: string
}

export interface Employee {
  id: string
  name: string
  email: string
  phone: string
  position: string
  hourly_rate: number
  address: string
  status: string
  hire_date: string
  account_id: string
  created_at: string
  updated_at: string
}

export interface Invoice {
  id: string
  invoice_number: string
  client_name: string
  client_email: string
  issue_date: string
  due_date: string
  status: string
  subtotal: number
  tax: number
  total: number
  items: unknown[]
  notes: string
  account_id: string
  created_at: string
  updated_at: string
}
