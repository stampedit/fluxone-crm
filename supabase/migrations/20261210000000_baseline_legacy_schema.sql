-- Baseline: legacy FluxOne schema as created by SETUP_ALL_TABLES.sql (tables/columns only).
-- Idempotent so it is a no-op on databases that already ran the legacy script.
-- The legacy script's RLS-disable section and demo account inserts are intentionally omitted.
CREATE TABLE IF NOT EXISTS accounts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 2. USERS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password TEXT,
  account_id UUID REFERENCES accounts(id),
  role TEXT DEFAULT 'employee',
  status TEXT DEFAULT 'active',
  last_login TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 3. LEADS TABLE (with all CRM enrichment columns)
-- ============================================================
CREATE TABLE IF NOT EXISTS leads (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  business_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  status TEXT DEFAULT 'new',
  source TEXT,
  notes TEXT,
  account_id UUID REFERENCES accounts(id),
  -- CRM enrichment columns
  category TEXT,
  website TEXT,
  rating NUMERIC DEFAULT 0,
  reviews_count INTEGER DEFAULT 0,
  email_confidence INTEGER DEFAULT 0,
  lead_source TEXT DEFAULT 'manual',
  last_contacted_at TIMESTAMPTZ,
  estimated_value NUMERIC DEFAULT 0,
  tags TEXT[],
  -- Extra enrichment data
  domain TEXT,
  city TEXT,
  state TEXT,
  zip TEXT,
  primary_contact_name TEXT,
  primary_contact_title TEXT,
  primary_contact_email TEXT,
  primary_contact_phone TEXT,
  primary_contact_linkedin TEXT,
  contacts JSONB,
  opening_hours JSONB,
  reviews JSONB,
  google_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Add any missing columns if table already existed
ALTER TABLE leads ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS website TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS rating NUMERIC DEFAULT 0;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS reviews_count INTEGER DEFAULT 0;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS email_confidence INTEGER DEFAULT 0;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS lead_source TEXT DEFAULT 'manual';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMPTZ;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS estimated_value NUMERIC DEFAULT 0;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS tags TEXT[];
ALTER TABLE leads ADD COLUMN IF NOT EXISTS domain TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS zip TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS primary_contact_name TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS primary_contact_title TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS primary_contact_email TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS primary_contact_phone TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS primary_contact_linkedin TEXT;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS contacts JSONB;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS opening_hours JSONB;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS reviews JSONB;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS google_url TEXT;

-- ============================================================
-- 4. CLIENTS TABLE (with notes column)
-- ============================================================
CREATE TABLE IF NOT EXISTS clients (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  business_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  service_type TEXT,
  frequency TEXT,
  pricing DECIMAL(10,2),
  notes TEXT,
  account_id UUID REFERENCES accounts(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Add notes column if table already existed without it
ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes TEXT;

-- ============================================================
-- 5. JOBS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS jobs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  client_name TEXT NOT NULL,
  date DATE NOT NULL,
  time TEXT NOT NULL,
  duration TEXT,
  service_type TEXT,
  status TEXT DEFAULT 'scheduled',
  notes TEXT,
  client_phone TEXT,
  client_email TEXT,
  employee_id UUID REFERENCES users(id),
  employee_name TEXT,
  account_id UUID REFERENCES accounts(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 6. EMPLOYEES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS employees (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  position TEXT,
  hourly_rate DECIMAL(10,2),
  address TEXT,
  status TEXT DEFAULT 'active',
  hire_date DATE,
  account_id UUID REFERENCES accounts(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 7. INVOICES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS invoices (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  invoice_number TEXT UNIQUE NOT NULL,
  client_name TEXT NOT NULL,
  client_email TEXT,
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  status TEXT DEFAULT 'draft',
  subtotal DECIMAL(10,2),
  tax DECIMAL(10,2),
  total DECIMAL(10,2),
  items JSONB,
  notes TEXT,
  account_id UUID REFERENCES accounts(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- ============================================================
-- 8. LEAD_MESSAGES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS lead_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  template_id TEXT DEFAULT 'custom',
  status TEXT DEFAULT 'sent',
  sent_at TIMESTAMPTZ DEFAULT NOW(),
  opened_at TIMESTAMPTZ,
  replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 9. EMAIL_TEMPLATES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS email_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  template_type TEXT DEFAULT 'custom',
  is_active BOOLEAN DEFAULT true,
  times_used INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 10. LEAD_CAMPAIGNS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS lead_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  search_queries TEXT[],
  template_id UUID REFERENCES email_templates(id),
  status TEXT DEFAULT 'draft',
  total_leads INTEGER DEFAULT 0,
  contacted_leads INTEGER DEFAULT 0,
  responded_leads INTEGER DEFAULT 0,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- 11. LEAD_ACTIVITIES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID REFERENCES leads(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  activity_type TEXT NOT NULL,
  description TEXT,
  old_value TEXT,
  new_value TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);


-- Legacy status constraint from supabase_migration_crm.sql (replaced in the next migration).
DO $$
BEGIN
  ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
  ALTER TABLE leads ADD CONSTRAINT leads_status_check
    CHECK (status IN ('new', 'contacted', 'interested', 'won', 'lost'));
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not add status constraint: %', SQLERRM;
END $$;
