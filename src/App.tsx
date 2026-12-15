import React, { useCallback, useEffect, useState } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  Bell,
  Building2,
  CreditCard,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Shield,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  apiRequest,
  setAuthToken,
  setOnUnauthorizedListener,
} from './api/client.ts';
import { AdministrationView } from './components/AdministrationView.tsx';
import { CommunicationView } from './components/CommunicationView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { FinancialsView } from './components/FinancialsView.tsx';
import { LeasesDocumentsView } from './components/LeasesDocumentsView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { MaintenanceView } from './components/MaintenanceView.tsx';
import { PropertiesView } from './components/PropertiesView.tsx';
import { PublicPortalView } from './components/PublicPortalView.tsx';
import { TenantsEnquiriesView } from './components/TenantsEnquiriesView.tsx';
import { useI18n } from './i18n.tsx';
import type { AuthUser, NavSection, RoleName } from './types.ts';

interface NavItem {
  id: NavSection;
  labelKey: string;
  tenantLabelKey?: string;
  contractorLabelKey?: string;
  icon: React.ReactNode;
  roles: RoleName[];
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    labelKey: 'nav_dashboard',
    icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor'],
  },
  {
    id: 'properties',
    labelKey: 'nav_properties',
    tenantLabelKey: 'nav_myUnit',
    icon: <Building2 className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant'],
  },
  {
    id: 'tenants',
    labelKey: 'nav_tenants',
    icon: <Users className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager'],
  },
  {
    id: 'leases',
    labelKey: 'nav_leases',
    tenantLabelKey: 'nav_myLeases',
    icon: <FileText className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant'],
  },
  {
    id: 'financials',
    labelKey: 'nav_financials',
    tenantLabelKey: 'nav_myFinancials',
    icon: <CreditCard className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant'],
  },
  {
    id: 'maintenance',
    labelKey: 'nav_maintenance',
    contractorLabelKey: 'nav_workOrders',
    icon: <Wrench className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor'],
  },
  {
    id: 'communication',
    labelKey: 'nav_communication',
    icon: <MessageSquare className="w-4 h-4 shrink-0" />,
    roles: ['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor'],
  },
  {
    id: 'administration',
    labelKey: 'nav_administration',
    icon: <Shield className="w-4 h-4 shrink-0" />,
    roles: ['Admin'],
  },
];

const PROTECTED_PATH_PREFIXES: NavSection[] = [
  'dashboard',
  'properties',
  'tenants',
  'leases',
  'financials',
  'maintenance',
  'communication',
  'administration',
];

function sectionFromPathname(pathname: string): NavSection {
  const seg = pathname.replace(/^\/+/, '').split('/')[0] as NavSection;
  if (PROTECTED_PATH_PREFIXES.includes(seg)) {
    return seg;
  }
  return 'dashboard';
}

function isProtectedPathAllowedForRole(
  targetPath: string | undefined,
  role: RoleName
): boolean {
  if (!targetPath || !targetPath.startsWith('/')) return false;
  const cleanPathname = targetPath.split('?')[0];
  const seg = cleanPathname.replace(/^\/+/, '').split('/')[0] as NavSection;
  const nav = NAV_ITEMS.find((item) => item.id === seg);
  return nav ? nav.roles.includes(role) : false;
}

export interface PendingInvite {
  token: string;
  email: string;
}

function consumeInviteFromLocationHash(): PendingInvite | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const search = window.location.search || '';

  const cleanHash = hash.replace(/^#\/?\??/, '');
  const hashParams = new URLSearchParams(cleanHash);
  const searchParams = new URLSearchParams(search.replace(/^\?/, ''));

  const hasHashInvite = hashParams.has('invite');
  const hasSearchInvite = searchParams.has('invite');
  const token = (hashParams.get('invite') || searchParams.get('invite') || '').trim();
  const email = (hashParams.get('email') || searchParams.get('email') || '').trim().toLowerCase();

  if (hasHashInvite || hasSearchInvite) {
    if (hasSearchInvite) {
      searchParams.delete('invite');
      searchParams.delete('email');
    }
    const nextSearch = searchParams.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (nextSearch ? `?${nextSearch}` : '')
    );
  }
  if (!token) return null;
  return { token, email };
}

function RequireRoleRoute({
  user,
  roles,
  children,
}: {
  user: AuthUser;
  roles: RoleName[];
  children: React.ReactNode;
}) {
  if (!roles.includes(user.role_name)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}

function PropertiesRoute({ user }: { user: AuthUser }) {
  const { propertyId } = useParams<{ propertyId?: string }>();
  const navigate = useNavigate();
  const parsed = propertyId ? Number(propertyId) : null;
  const validId = parsed !== null && Number.isInteger(parsed) && parsed > 0 ? parsed : null;

  return (
    <PropertiesView
      user={user}
      initialPropertyId={validId}
      onSelectPropertyId={(nextId) => {
        navigate(nextId ? `/properties/${nextId}` : '/properties');
      }}
    />
  );
}

function PublicDetailsRoute({
  onOpenLogin,
  onNavigateRoute,
}: {
  onOpenLogin: (mode?: 'signin' | 'activate') => void;
  onNavigateRoute: (page: 'home' | 'listings' | 'details', propertyId?: number | null) => void;
}) {
  const { propertyId } = useParams<{ propertyId?: string }>();
  const parsed = propertyId ? Number(propertyId) : null;
  if (parsed === null || !Number.isInteger(parsed) || parsed <= 0) {
    return <Navigate to="/listings" replace />;
  }
  return (
    <PublicPortalView
      initialPage="details"
      initialPropertyId={parsed}
      onOpenLogin={onOpenLogin}
      onNavigateRoute={onNavigateRoute}
    />
  );
}

export default function App() {
  const { lang, dir, toggleLang, t, trValue } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(() =>
    consumeInviteFromLocationHash()
  );
  const [unreadNotifications, setUnreadNotifications] = useState<number>(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Restore authenticated session across browser reloads via HttpOnly cookie (/api/auth/me)
  useEffect(() => {
    let active = true;
    const bootstrapSession = async () => {
      if (pendingInvite) {
        if (active) {
          setAuthChecking(false);
          if (location.pathname !== '/activate') {
            navigate('/activate', { replace: true });
          }
        }
        return;
      }

      try {
        const res = await apiRequest<{ user: AuthUser; unreadNotifications: number }>('/auth/me');
        if (!active) return;
        setUser(res.user);
        setUnreadNotifications(res.unreadNotifications || 0);
      } catch {
        if (!active) return;
        setAuthToken(null);
        setUser(null);
        setUnreadNotifications(0);
      } finally {
        if (active) {
          setAuthChecking(false);
        }
      }
    };

    void bootstrapSession();
    return () => {
      active = false;
    };
    // Run once on initial mount to rehydrate session before rendering route views
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Redirect to login cleanly if an active session expires during use
  useEffect(() => {
    setOnUnauthorizedListener(() => {
      setAuthToken(null);
      setUser(null);
      setUnreadNotifications(0);
      const from = location.pathname + location.search;
      navigate('/login', {
        replace: true,
        state: from && from !== '/login' ? { from } : undefined,
      });
    });
    return () => setOnUnauthorizedListener(null);
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    const onHashChange = () => {
      const invite = consumeInviteFromLocationHash();
      if (invite) {
        setAuthToken(null);
        setUser(null);
        setUnreadNotifications(0);
        setPendingInvite(invite);
        navigate('/activate', { replace: true });
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [navigate]);

  const refreshUnreadCount = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{ unreadNotifications: number }>('/auth/me');
      setUnreadNotifications(res.unreadNotifications || 0);
    } catch {
      // Ignore transient refresh failure
    }
  }, [user]);

  useEffect(() => {
    if (user && !authChecking) {
      refreshUnreadCount();
    }
  }, [user, authChecking, refreshUnreadCount]);

  const handleSignOut = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with local sign out
    }
    setAuthToken(null);
    setUser(null);
    setPendingInvite(null);
    setUnreadNotifications(0);
    setMobileMenuOpen(false);
    navigate('/', { replace: true });
  };

  const handleAuthenticated = (authUser: AuthUser) => {
    setUser(authUser);
    setPendingInvite(null);
    const requestedFrom = (location.state as { from?: string } | null)?.from;
    const destination = isProtectedPathAllowedForRole(requestedFrom, authUser.role_name)
      ? requestedFrom!
      : '/dashboard';
    navigate(destination, { replace: true });
  };

  const handleOpenLogin = (mode: 'signin' | 'activate' = 'signin') => {
    navigate(mode === 'activate' ? '/activate' : '/login');
  };

  const handlePublicNavigateRoute = (
    page: 'home' | 'listings' | 'details',
    propertyId?: number | null
  ) => {
    if (page === 'home') {
      navigate('/');
    } else if (page === 'listings') {
      navigate('/listings');
    } else if (page === 'details' && propertyId) {
      navigate(`/listings/${propertyId}`);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#F7F5F0] flex flex-col items-center justify-center p-6 text-[#0B162C]">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-[#0B162C] flex items-center justify-center shadow-sm">
            <Building2 className="w-5 h-5 text-white" />
          </div>
          <span className="text-xl font-bold tracking-tight">{t('brand')}</span>
        </div>
        <div className="w-6 h-6 border-2 border-[#0B162C]/20 border-t-[#0B162C] rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    const loginFallbackState = PROTECTED_PATH_PREFIXES.includes(
      location.pathname.replace(/^\/+/, '').split('/')[0] as NavSection
    )
      ? { from: location.pathname + location.search }
      : undefined;

    return (
      <Routes>
        <Route
          path="/"
          element={
            <PublicPortalView
              initialPage="home"
              onOpenLogin={handleOpenLogin}
              onNavigateRoute={handlePublicNavigateRoute}
            />
          }
        />
        <Route
          path="/listings"
          element={
            <PublicPortalView
              initialPage="listings"
              onOpenLogin={handleOpenLogin}
              onNavigateRoute={handlePublicNavigateRoute}
            />
          }
        />
        <Route
          path="/listings/:propertyId"
          element={
            <PublicDetailsRoute
              onOpenLogin={handleOpenLogin}
              onNavigateRoute={handlePublicNavigateRoute}
            />
          }
        />
        <Route
          path="/login"
          element={
            <LoginView
              initialInvite={pendingInvite}
              initialMode={pendingInvite ? 'activate' : 'signin'}
              onInviteConsumed={() => setPendingInvite(null)}
              onAuthenticated={handleAuthenticated}
              onBackToPublic={() => {
                setPendingInvite(null);
                navigate('/');
              }}
            />
          }
        />
        <Route
          path="/activate"
          element={
            <LoginView
              initialInvite={pendingInvite}
              initialMode="activate"
              onInviteConsumed={() => setPendingInvite(null)}
              onAuthenticated={handleAuthenticated}
              onBackToPublic={() => {
                setPendingInvite(null);
                navigate('/');
              }}
            />
          }
        />
        <Route
          path="/dashboard"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/properties"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/properties/:propertyId"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/tenants"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/leases"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/financials"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/maintenance"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/communication"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route
          path="/administration"
          element={<Navigate to="/login" replace state={loginFallbackState} />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  const activeSection = sectionFromPathname(location.pathname);
  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role_name));
  const currentNav = visibleNav.find((n) => n.id === activeSection) || visibleNav[0];

  const getItemLabel = (item: NavItem): string => {
    if (user.role_name === 'Tenant' && item.tenantLabelKey) return t(item.tenantLabelKey);
    if (user.role_name === 'Contractor' && item.contractorLabelKey) return t(item.contractorLabelKey);
    return t(item.labelKey);
  };

  const handleNavigate = (section: NavSection, entityId?: number) => {
    const allowed = visibleNav.some((n) => n.id === section);
    if (!allowed) return;
    setMobileMenuOpen(false);
    if (section === 'properties' && entityId) {
      navigate(`/properties/${entityId}`);
    } else {
      navigate(`/${section}`);
    }
  };

  const closedTranslate = dir === 'rtl' ? 'translate-x-full' : '-translate-x-full';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
        />
      )}

      {/* Dark Navy Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 start-0 z-50 w-64 bg-[#0B162C] text-slate-200 flex flex-col justify-between transition-transform duration-200 lg:translate-x-0 shrink-0 ${
          mobileMenuOpen ? 'translate-x-0' : closedTranslate
        }`}
      >
        <div>
          <div className="h-14 px-5 flex items-center justify-between border-b border-slate-800/80">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-white" />
              </div>
              <span className="text-base font-bold tracking-tight text-white font-display whitespace-nowrap">
                {t('brand')}
              </span>
            </div>
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-slate-400 hover:text-white"
              aria-label={lang === 'ar' ? 'إغلاق القائمة' : 'Close navigation'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-3 space-y-1">
            {visibleNav.map((item) => {
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    <span>{getItemLabel(item)}</span>
                  </span>
                  {item.id === 'communication' && unreadNotifications > 0 && (
                    <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-200 tabular-nums">
                      {unreadNotifications}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800/80">
          <div className="text-xs">
            <p className="font-semibold text-white truncate">{user.full_name}</p>
            <p className="text-slate-400 truncate mt-0.5">{trValue(user.role_name)}</p>
            <p className="text-slate-500 truncate text-[11px] mt-0.5" dir="ltr">
              {user.email}
            </p>
          </div>
          <button
            onClick={handleSignOut}
            className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/60 hover:bg-slate-800 rounded-md transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t('signOut')}
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md border border-slate-200"
              aria-label={lang === 'ar' ? 'فتح القائمة' : 'Open menu'}
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-700 whitespace-nowrap">{t('brand')}</span>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {getItemLabel(currentNav)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-slate-500" />
              <span>{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>

            <button
              onClick={() => handleNavigate('communication')}
              className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">{t('alerts')}</span>
              {unreadNotifications > 0 && (
                <span className="font-mono text-[11px] font-semibold text-blue-700 tabular-nums">
                  ({unreadNotifications})
                </span>
              )}
            </button>

            <div className="hidden sm:block text-end text-xs">
              <span className="font-medium text-slate-900">{user.full_name}</span>
              <span className="text-slate-400 mx-1.5">·</span>
              <span className="text-slate-500">{trValue(user.role_name)}</span>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1360px] w-full mx-auto">
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/listings/*" element={<Navigate to="/dashboard" replace />} />
            <Route path="/login" element={<Navigate to="/dashboard" replace />} />
            <Route path="/activate" element={<Navigate to="/dashboard" replace />} />

            <Route
              path="/dashboard"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor']}
                >
                  <DashboardView user={user} onNavigate={handleNavigate} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/properties"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant']}
                >
                  <PropertiesRoute user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/properties/:propertyId"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant']}
                >
                  <PropertiesRoute user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/tenants"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager']}
                >
                  <TenantsEnquiriesView user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/leases"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant']}
                >
                  <LeasesDocumentsView user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/financials"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant']}
                >
                  <FinancialsView user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/maintenance"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor']}
                >
                  <MaintenanceView user={user} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/communication"
              element={
                <RequireRoleRoute
                  user={user}
                  roles={['Admin', 'Property Owner', 'Property Manager', 'Tenant', 'Contractor']}
                >
                  <CommunicationView user={user} onNotificationsChanged={refreshUnreadCount} />
                </RequireRoleRoute>
              }
            />
            <Route
              path="/administration"
              element={
                <RequireRoleRoute user={user} roles={['Admin']}>
                  <AdministrationView />
                </RequireRoleRoute>
              }
            />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
