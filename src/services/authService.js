// Authentication service for FluxOne.
// Identity comes from Supabase Auth; account and role come from the database
// (account_members via current_memberships()). The localStorage copy is a UI
// cache only — RLS and server-side checks are what actually enforce access.
import { supabase } from '@/lib/supabase'
import { ROLES, PERMISSIONS, permissionsForRole } from '@/lib/permissions'

export { ROLES, PERMISSIONS }

const CACHE_KEY = 'currentUser'

export class AuthError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'AuthError'
    this.code = code
  }
}

const writeCache = (user) => {
  if (typeof window === 'undefined') return
  if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user))
  else localStorage.removeItem(CACHE_KEY)
}

const isNetworkError = (error) =>
  error?.name === 'AuthRetryableFetchError' ||
  /failed to fetch|networkerror|network request failed|fetch failed/i.test(error?.message || '')

// Build the session user from a verified auth user + trusted membership rows.
const loadSessionUser = async (authUser) => {
  const { data: memberships, error } = await supabase.rpc('current_memberships')
  if (error) {
    throw new AuthError(
      isNetworkError(error)
        ? 'Could not reach FluxOne to load your workspace. Check your connection and try again.'
        : 'Could not load your workspace access. Try again.',
      'membership_unavailable'
    )
  }
  if (!memberships || memberships.length === 0) {
    const { data: pending } = await supabase.rpc('pending_memberships')
    if (pending?.length) {
      throw new AuthError(`Your access to ${pending[0].account_name} is waiting for the workspace owner to approve it.`, 'pending_approval')
    }
    throw new AuthError('This login is not linked to a FluxOne workspace. Ask your workspace admin to add you.', 'no_workspace')
  }

  const cached = getCurrentUserSync()
  const membership = memberships.find((m) => m.account_id === cached?.account_id) || memberships[0]
  const previousProfile = cached?.id === authUser.id ? cached : {}

  return {
    id: authUser.id,
    email: authUser.email,
    name: authUser.user_metadata?.name || authUser.email?.split('@')[0] || 'User',
    role: membership.role,
    permissions: permissionsForRole(membership.role),
    account_id: membership.account_id,
    account: { id: membership.account_id, name: membership.account_name },
    accounts: memberships.map((m) => ({ id: m.account_id, name: m.account_name, role: m.role })),
    onboardingComplete: previousProfile.onboardingComplete,
    created_at: authUser.created_at,
    last_login: new Date().toISOString(),
  }
}

// Login with email and password. Never grants access without a valid Supabase session.
export const login = async (email, password) => {
  writeCache(null)
  let data
  try {
    const result = await supabase.auth.signInWithPassword({ email, password })
    if (result.error) {
      throw new AuthError(
        isNetworkError(result.error)
          ? 'Could not reach the sign-in service. Check your connection and try again.'
          : result.error.message || 'Sign-in failed.',
        isNetworkError(result.error) ? 'auth_unavailable' : 'invalid_credentials'
      )
    }
    data = result.data
  } catch (error) {
    if (error instanceof AuthError) throw error
    throw new AuthError('Could not reach the sign-in service. Check your connection and try again.', 'auth_unavailable')
  }

  try {
    const user = await loadSessionUser(data.user)
    writeCache(user)
    return user
  } catch (error) {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    writeCache(null)
    throw error
  }
}

// Re-validates the session with Supabase and refreshes the cached membership.
// Returns { status: 'ok', user } | { status: 'signed_out' } | { status: 'error', message }.
export const verifySession = async () => {
  try {
    const { data: sessionData } = await supabase.auth.getSession()
    if (!sessionData?.session) {
      writeCache(null)
      return { status: 'signed_out' }
    }
    const { data, error } = await supabase.auth.getUser()
    if (error || !data?.user) {
      if (error && isNetworkError(error)) {
        return { status: 'error', message: 'Could not reach FluxOne to verify your session.' }
      }
      writeCache(null)
      return { status: 'signed_out' }
    }
    const user = await loadSessionUser(data.user)
    writeCache(user)
    return { status: 'ok', user }
  } catch (error) {
    if (error instanceof AuthError && error.code === 'no_workspace') {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
      writeCache(null)
      return { status: 'error', code: error.code, message: error.message }
    }
    return { status: 'error', message: error?.message || 'Could not verify your session.' }
  }
}

// Logout user. The local cache is always cleared, even if the network call fails.
export const logout = async () => {
  try {
    const { error } = await supabase.auth.signOut()
    if (error) await supabase.auth.signOut({ scope: 'local' })
  } catch {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
  } finally {
    writeCache(null)
  }
  return true
}

export const getCurrentUser = () => getCurrentUserSync()
export const getCurrentUserAsync = async () => getCurrentUserSync()

// Register new user (creates a Supabase Auth user only; workspace access is granted by an admin).
export const register = async (email, password, userData = {}) => {
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: userData } })
  if (error) throw new Error(error.message)
  return data.user
}

export const resetPassword = async (email) => {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${typeof window !== 'undefined' ? window.location.origin : ''}/reset-password`,
  })
  if (error) throw new Error(error.message)
  return true
}

export const updatePassword = async (newPassword) => {
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw new Error(error.message)
  return true
}

export const onAuthStateChange = (callback) => supabase.auth.onAuthStateChange(callback)

// UI helpers (read the cache written after server verification).
export const isAuthenticated = () => !!getCurrentUserSync()

export const getUserPermissions = () => getCurrentUserSync()?.permissions || []

export const hasPermission = (permission) => getUserPermissions().includes(permission)
export const hasPermissionSync = hasPermission

const PAGE_PERMISSIONS = {
  '/dashboard': 'dashboard.view',
  '/lead-finder': 'leads.view',
  '/autopilot': 'leads.view',
  '/pipeline': 'leads.view',
  '/messages': 'emails.view',
  '/employees': 'employees.view',
  '/clients': 'clients.view',
  '/invoices': 'invoices.view',
  '/leads': 'leads.view',
  '/schedule': 'schedule.view',
  '/settings': 'settings.view',
  '/integrations': 'settings.view',
}

export const canAccessPage = (page) => {
  const user = getCurrentUserSync()
  if (!user) return false
  const required = PAGE_PERMISSIONS[page]
  return required ? (user.permissions || []).includes(required) : true
}
export const canAccessPageSync = canAccessPage

export const getUserRole = () => getCurrentUserSync()?.role || null
export const hasRole = (role) => getUserRole() === role
export const hasRoleSync = hasRole

export const getCurrentUserSync = () => {
  try {
    if (typeof window === 'undefined') return null
    const stored = localStorage.getItem(CACHE_KEY)
    const user = stored ? JSON.parse(stored) : null
    if (!user?.id || !user?.account_id || user.offline) return null
    return { ...user, permissions: permissionsForRole(user.role) }
  } catch {
    return null
  }
}

// Employee self-registration: creates the auth user only. An admin must add the
// user to the workspace before they can see any data.
export const createEmployeeAccount = async (employeeData) => {
  const { data, error } = await supabase.auth.signUp({
    email: employeeData.email,
    password: employeeData.password,
    options: { data: { name: employeeData.name } },
  })
  if (error) throw new Error(error.message)
  return data.user
}

// Onboarding helpers (legacy compatibility stubs)
export const getOnboardingProgress = () => {
  if (typeof window === 'undefined') return null;
  const stored = localStorage.getItem('onboarding_progress');
  return stored ? JSON.parse(stored) : null;
};

export const updateOnboardingStep = async (stepId) => {
  if (typeof window === 'undefined') return;
  const progress = getOnboardingProgress() || { currentStep: { id: stepId }, completedSteps: [] };
  progress.currentStep = { id: stepId };
  if (!progress.completedSteps.includes(stepId)) {
    progress.completedSteps.push(stepId);
  }
  localStorage.setItem('onboarding_progress', JSON.stringify(progress));
};

export const completeOnboarding = async () => {
  if (typeof window === 'undefined') return;
  const user = getCurrentUserSync();
  if (user) {
    user.onboardingComplete = true;
    localStorage.setItem('currentUser', JSON.stringify(user));
  }
  localStorage.setItem('onboarding_complete', 'true');
};

export default {
  login,
  logout,
  getCurrentUser,
  getCurrentUserSync,
  verifySession,
  register,
  resetPassword,
  updatePassword,
  onAuthStateChange,
  isAuthenticated,
  getUserPermissions,
  hasPermission,
  hasPermissionSync,
  canAccessPage,
  canAccessPageSync,
  getUserRole,
  hasRole,
  hasRoleSync,
  createEmployeeAccount,
  getOnboardingProgress,
  updateOnboardingStep,
  completeOnboarding,
  ROLES,
  PERMISSIONS
};
