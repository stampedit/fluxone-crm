// Role → permission lists used for UI gating. Real enforcement is RLS + server checks.
export const ROLES = {
  ADMIN: 'admin',
  OPERATOR: 'operator', 
  EMPLOYEE: 'employee'
};

export const PERMISSIONS = {
  // Admin permissions (full access)
  ADMIN: [
    'dashboard.view',
    'leads.view', 'leads.create', 'leads.update', 'leads.delete',
    'clients.view', 'clients.create', 'clients.update', 'clients.delete',
    'employees.view', 'employees.create', 'employees.update', 'employees.delete', 'employees.payroll',
    'schedule.view', 'schedule.create', 'schedule.update', 'schedule.delete',
    'invoices.view', 'invoices.create', 'invoices.update', 'invoices.delete',
    'emails.view', 'emails.create', 'emails.send',
    'settings.view', 'settings.update',
    'reports.view', 'reports.export',
    'system.admin'
  ],
  
  // Operator permissions (limited admin access)
  OPERATOR: [
    'dashboard.view',
    'leads.view', 'leads.create', 'leads.update',
    'clients.view', 'clients.create', 'clients.update',
    'employees.view', 'employees.update',
    'schedule.view', 'schedule.create', 'schedule.update',
    'invoices.view', 'invoices.create', 'invoices.update',
    'emails.view', 'emails.send',
    'reports.view'
  ],
  
  // Employee permissions (basic access)
  EMPLOYEE: [
    'dashboard.view',
    'schedule.view', 'schedule.update',
    'profile.view', 'profile.update',
    'time.clock_in', 'time.clock_out', 'time.view_hours'
  ]
};

// Unknown or missing roles get no permissions.
export const permissionsForRole = (role) => PERMISSIONS[String(role || '').toUpperCase()] || [];
