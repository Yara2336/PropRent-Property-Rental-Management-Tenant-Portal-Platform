import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bath,
  BedDouble,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Globe,
  Home,
  LogIn,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  MessageSquare,
  Phone,
  RotateCcw,
  Search,
  User,
  X,
  ShieldCheck,
  Key,
  FileText,
  Sparkles,
} from 'lucide-react';
import { apiRequest, formatCurrency } from '../api/client.ts';
import { useI18n } from '../i18n.tsx';
import type {
  PublicPropertyDetailResponse,
  PublicPropertyItem,
  PublicUnitItem,
} from '../types.ts';
import { SafeImage, StatusText } from './StatusText.tsx';

interface PublicPortalViewProps {
  onOpenLogin: (mode?: 'signin' | 'activate') => void;
  initialPage?: 'home' | 'listings' | 'details';
  initialPropertyId?: number | null;
  onNavigateRoute?: (page: 'home' | 'listings' | 'details', propertyId?: number | null) => void;
}

type PublicPage = 'home' | 'listings' | 'details';

function defaultMoveInDate(): string {
  return new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
}

export function PublicPortalView({
  onOpenLogin,
  initialPage = 'home',
  initialPropertyId = null,
  onNavigateRoute,
}: PublicPortalViewProps) {
  const { lang, t, trValue, toggleLang } = useI18n();

  const [page, setPage] = useState<PublicPage>(initialPage);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Data
  const [properties, setProperties] = useState<PublicPropertyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Hero search state (NOW LINKED TO LISTINGS)
  const [heroLocation, setHeroLocation] = useState('All');
  const [heroType, setHeroType] = useState('All');
  const [heroBudget, setHeroBudget] = useState('');

  // Listings filters
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState('All');
  const [typeFilter, setTypeFilter] = useState('All');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [bedroomsFilter, setBedroomsFilter] = useState('All');
  const [availabilityFilter, setAvailabilityFilter] = useState('All');

  // Details
  const [selectedPropertyId, setSelectedPropertyId] = useState<number | null>(
    initialPropertyId ?? null
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [propertyDetail, setPropertyDetail] = useState<PublicPropertyDetailResponse | null>(null);
  const [activeImageUrl, setActiveImageUrl] = useState<string>('');

  // Enquiry
  const [enquiryModalTarget, setEnquiryModalTarget] = useState<{
    propertyId: number;
    unitId: number | null;
  } | null>(null);
  const [detailsEnquiryUnitId, setDetailsEnquiryUnitId] = useState<number | null>(null);
  const enquirySectionRef = useRef<HTMLDivElement | null>(null);

  // ============================================================
  // Effects
  // ============================================================
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiRequest<{ properties: PublicPropertyItem[] }>('/public/properties')
      .then((res) => {
        if (active) setProperties(res.properties || []);
      })
      .catch((err) => {
        if (active) setError(err?.message || 'Unable to load available properties.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (page !== 'details' || !selectedPropertyId) return;
    let active = true;
    setDetailLoading(true);
    setDetailError(null);
    apiRequest<PublicPropertyDetailResponse>(`/public/properties/${selectedPropertyId}`)
      .then((res) => {
        if (!active) return;
        setPropertyDetail(res);
        const firstUrl = res.property.cover_image_url || (res.media && res.media[0]?.url) || '';
        setActiveImageUrl(firstUrl);
        setDetailsEnquiryUnitId(res.units?.[0]?.id ?? null);
      })
      .catch((err) => {
        if (active) setDetailError(err?.message || 'Unable to load property details.');
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, selectedPropertyId]);

  useEffect(() => {
    setPage(initialPage);
    setSelectedPropertyId(initialPage === 'details' ? (initialPropertyId ?? null) : null);
  }, [initialPage, initialPropertyId]);

  // ============================================================
  // Navigation & Actions
  // ============================================================
  const navigateTo = (nextPage: PublicPage) => {
    setPage(nextPage);
    setMobileNavOpen(false);
    if (nextPage !== 'details') {
      setSelectedPropertyId(null);
      onNavigateRoute?.(nextPage, null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openPropertyDetails = (propertyId: number) => {
    setSelectedPropertyId(propertyId);
    setPage('details');
    setMobileNavOpen(false);
    onNavigateRoute?.('details', propertyId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setLocationFilter(heroLocation);
    setTypeFilter(heroType);
    setMaxPrice(heroBudget); 
    // Set min price to empty to not conflict
    setMinPrice('');
    setSearchQuery(''); // Reset text search
    navigateTo('listings');
  };

  const resetFilters = () => {
    setSearchQuery('');
    setLocationFilter('All');
    setTypeFilter('All');
    setMinPrice('');
    setMaxPrice('');
    setBedroomsFilter('All');
    setAvailabilityFilter('All');
  };

  const scrollToDetailsEnquiry = (unitId?: number) => {
    if (unitId) setDetailsEnquiryUnitId(unitId);
    setTimeout(() => {
      enquirySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  // ============================================================
  // Derived Data
  // ============================================================
  const cities = useMemo(
    () => Array.from(new Set(properties.map((p) => p.city))).sort(),
    [properties]
  );

  const propertyTypes = useMemo(
    () => Array.from(new Set(properties.map((p) => p.property_type))).sort(),
    [properties]
  );

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const minP = minPrice !== '' && Number.isFinite(Number(minPrice)) ? Number(minPrice) : null;
    const maxP = maxPrice !== '' && Number.isFinite(Number(maxPrice)) ? Number(maxPrice) : null;
    const minBeds = bedroomsFilter !== 'All' ? Number(bedroomsFilter) : null;

    return properties
      .map((p) => {
        const matchesMeta =
          (!q ||
            p.name.toLowerCase().includes(q) ||
            trValue(p.name).toLowerCase().includes(q) ||
            p.city.toLowerCase().includes(q) ||
            trValue(p.city).toLowerCase().includes(q) ||
            p.address_line1.toLowerCase().includes(q) ||
            trValue(p.description).toLowerCase().includes(q)) &&
          (locationFilter === 'All' || p.city === locationFilter) &&
          (typeFilter === 'All' || p.property_type === typeFilter);

        if (!matchesMeta) return null;

        const matchingUnits = p.units.filter((u) => {
          const rent = Number(u.monthly_rent);
          if (minP !== null && rent < minP) return false;
          if (maxP !== null && rent > maxP) return false;
          if (minBeds !== null && Number(u.bedrooms) < minBeds) return false;
          if (availabilityFilter !== 'All' && u.status !== availabilityFilter) return false;
          return true;
        });

        if (matchingUnits.length === 0) return null;

        const rents = matchingUnits.map((u) => Number(u.monthly_rent));
        return {
          ...p,
          matchingUnits,
          matchingMinRent: Math.min(...rents),
          matchingMaxRent: Math.max(...rents),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [
    properties,
    searchQuery,
    locationFilter,
    typeFilter,
    minPrice,
    maxPrice,
    bedroomsFilter,
    availabilityFilter,
    trValue,
  ]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (searchQuery) n++;
    if (locationFilter !== 'All') n++;
    if (typeFilter !== 'All') n++;
    if (minPrice) n++;
    if (maxPrice) n++;
    if (bedroomsFilter !== 'All') n++;
    if (availabilityFilter !== 'All') n++;
    return n;
  }, [searchQuery, locationFilter, typeFilter, minPrice, maxPrice, bedroomsFilter, availabilityFilter]);

  const galleryItems = useMemo(() => {
    if (!propertyDetail) return [];
    const items: Array<{ id: string; url: string; title: string }> = [];
    const seen = new Set<string>();
    if (propertyDetail.property.cover_image_url) {
      seen.add(propertyDetail.property.cover_image_url);
      items.push({
        id: 'cover',
        url: propertyDetail.property.cover_image_url,
        title: trValue(propertyDetail.property.name),
      });
    }
    for (const m of propertyDetail.media || []) {
      if (!m.url || seen.has(m.url)) continue;
      seen.add(m.url);
      items.push({ id: `media-${m.id}`, url: m.url, title: trValue(m.title) });
    }
    return items;
  }, [propertyDetail, trValue]);

  // ============================================================
  // Render
  // ============================================================
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans">
      
      {/* ==================== HEADER ==================== */}
      <header className="sticky top-0 z-50 bg-white border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto h-[72px] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6">
          
          {/* Brand */}
          <button
            type="button"
            onClick={() => navigateTo('home')}
            className="inline-flex items-center gap-2 text-[#0B162C] shrink-0 group"
          >
            <div className="w-8 h-8 rounded-lg bg-[#0B162C] flex items-center justify-center transition-transform group-hover:scale-105">
              <Building2 className="w-4 h-4 text-white" strokeWidth={2.5} />
            </div>
            <span className="text-xl font-bold tracking-tight">{t('brand')}</span>
          </button>

          {/* Desktop Nav */}
          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className={`transition-colors hover:text-[#0B162C] ${
                page === 'home' ? 'text-[#0B162C] font-semibold' : ''
              }`}
            >
              {t('publicHome')}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('listings')}
              className={`transition-colors hover:text-[#0B162C] ${
                page === 'listings' || page === 'details' ? 'text-[#0B162C] font-semibold' : ''
              }`}
            >
              {t('publicProperties')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (page !== 'home') {
                  navigateTo('home');
                  setTimeout(() => {
                    document.getElementById('public-categories')?.scrollIntoView({ behavior: 'smooth' });
                  }, 100);
                } else {
                  document.getElementById('public-categories')?.scrollIntoView({ behavior: 'smooth' });
                }
              }}
              className="transition-colors hover:text-[#0B162C]"
            >
              {t('publicCategories')}
            </button>
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-[#0B162C] border border-slate-200 rounded-full transition-colors"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'en' ? 'العربية' : 'English'}</span>
            </button>
            
            <button
              type="button"
              onClick={() => onOpenLogin('signin')}
              className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-[#0B162C] hover:bg-slate-50 rounded-full transition-colors"
            >
              {t('publicSignIn')}
            </button>
            
            <button
              type="button"
              onClick={() => onOpenLogin('activate')}
              className="hidden sm:inline-flex items-center justify-center px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-full transition-colors shadow-sm"
            >
              {lang === 'ar' ? 'حساب جديد' : 'Sign Up'}
            </button>

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="md:hidden p-2 text-slate-700"
            >
              {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-100 bg-white px-4 py-4 space-y-2">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="block w-full text-start px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-lg"
            >
              {t('publicHome')}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('listings')}
              className="block w-full text-start px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-lg"
            >
              {t('publicProperties')}
            </button>
            <div className="h-px bg-slate-100 my-2"></div>
            <button
              type="button"
              onClick={() => onOpenLogin('signin')}
              className="block w-full text-start px-3 py-2 text-sm font-medium text-blue-600 hover:bg-slate-50 rounded-lg"
            >
              {t('publicSignIn')}
            </button>
          </div>
        )}
      </header>

      {/* ==================== MAIN ==================== */}
      <main className="flex-1">
        
        {/* ========== HOME ========== */}
        {page === 'home' && (
          <div>
            {/* ---- HERO (FULL WIDTH) ---- */}
            <section className="relative w-full h-[600px] lg:h-[700px] flex items-center justify-center">
              <div className="absolute inset-0">
                <SafeImage
                  src="/src/assets/images/prop_harborview_exterior_1795561464800.jpg"
                  alt={lang === 'ar' ? 'عقارات بروب رينت' : 'PropRent featured property'}
                  className="w-full h-full object-cover"
                  fallbackTitle={t('brand')}
                />
                {/* Overlay */}
                <div className="absolute inset-0 bg-black/40" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30" />
              </div>

              <div className="relative z-10 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 text-center">
                <span className="inline-block py-1 px-3 rounded-full bg-blue-600/90 text-white text-xs font-semibold tracking-wider uppercase mb-6 backdrop-blur-sm">
                  {lang === 'ar' ? 'منصة العقارات الأولى' : 'Premier Property Platform'}
                </span>
                
                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-white leading-[1.15] tracking-tight mb-6">
                  {lang === 'ar' ? (
                    <>
                      ابحث عن منزلك المثالي
                      <br />
                      <span className="text-blue-400">بكل سهولة وثقة</span>
                    </>
                  ) : (
                    <>
                      Find Your Perfect Home
                      <br />
                      <span className="text-blue-400">With Ease and Confidence</span>
                    </>
                  )}
                </h1>
                
                <p className="text-lg text-white/90 max-w-2xl mx-auto mb-10">
                  {t('publicHeroSub')}
                </p>

                {/* SEARCH PANEL */}
                <form 
                  onSubmit={handleHeroSearch}
                  className="bg-white p-2 rounded-2xl sm:rounded-full shadow-2xl max-w-4xl mx-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                >
                  <div className="flex-1 relative border-b sm:border-b-0 sm:border-e border-slate-200">
                    <MapPin className="w-5 h-5 text-slate-400 absolute start-4 top-1/2 -translate-y-1/2" />
                    <select
                      value={heroLocation}
                      onChange={(e) => setHeroLocation(e.target.value)}
                      className="w-full appearance-none bg-transparent ps-12 pe-8 py-4 text-sm text-slate-900 font-medium focus:outline-none cursor-pointer"
                    >
                      <option value="All">{t('publicAllLocations')}</option>
                      {cities.map((c) => (
                        <option key={c} value={c}>{trValue(c)}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex-1 relative border-b sm:border-b-0 sm:border-e border-slate-200">
                    <Home className="w-5 h-5 text-slate-400 absolute start-4 top-1/2 -translate-y-1/2" />
                    <select
                      value={heroType}
                      onChange={(e) => setHeroType(e.target.value)}
                      className="w-full appearance-none bg-transparent ps-12 pe-8 py-4 text-sm text-slate-900 font-medium focus:outline-none cursor-pointer"
                    >
                      <option value="All">{t('publicAllTypes')}</option>
                      {propertyTypes.map((pt) => (
                        <option key={pt} value={pt}>{trValue(pt)}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex-1 relative">
                    <span className="text-slate-400 absolute start-4 top-1/2 -translate-y-1/2 font-semibold">$</span>
                    <input
                      type="number"
                      placeholder={lang === 'ar' ? 'الميزانية القصوى' : 'Max Budget'}
                      value={heroBudget}
                      onChange={(e) => setHeroBudget(e.target.value)}
                      className="w-full bg-transparent ps-10 pe-4 py-4 text-sm text-slate-900 font-medium focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    className="bg-blue-600 hover:bg-blue-700 text-white px-8 py-4 rounded-xl sm:rounded-full text-sm font-semibold transition-colors flex items-center justify-center gap-2"
                  >
                    <Search className="w-4 h-4" />
                    {t('publicSearchBtn')}
                  </button>
                </form>
              </div>
            </section>

            {/* ---- PROPERTY CATEGORIES ---- */}
            <section id="public-categories" className="py-20 bg-white">
              <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
                <div className="text-center max-w-2xl mx-auto mb-12">
                  <h2 className="text-3xl font-bold text-[#0B162C] mb-4">
                    {t('publicCategoriesTitle')}
                  </h2>
                  <p className="text-slate-600">{t('publicCategoriesSub')}</p>
                </div>

                {loading ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-32 bg-slate-50 rounded-2xl animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {propertyTypes.map((pt) => {
                      const count = properties.filter((p) => p.property_type === pt).length;
                      return (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => {
                            resetFilters();
                            setTypeFilter(pt);
                            navigateTo('listings');
                          }}
                          className="group flex items-center justify-between p-6 bg-[#F8FAFC] border border-slate-200 rounded-2xl hover:border-blue-300 hover:bg-blue-50 transition-all text-start"
                        >
                          <div>
                            <h3 className="text-lg font-semibold text-[#0B162C] mb-1 group-hover:text-blue-700">
                              {trValue(pt)}
                            </h3>
                            <p className="text-sm text-slate-500">
                              {count} {lang === 'ar' ? 'عقار متاح' : count === 1 ? 'Property' : 'Properties'}
                            </p>
                          </div>
                          <div className="w-12 h-12 rounded-full bg-white flex items-center justify-center group-hover:scale-110 transition-transform shadow-sm">
                            <Building2 className="w-6 h-6 text-slate-400 group-hover:text-blue-600" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* ---- HOW IT WORKS ---- */}
            <section className="py-20 bg-[#F8FAFC]">
              <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
                <div className="text-center max-w-2xl mx-auto mb-16">
                  <h2 className="text-3xl font-bold text-[#0B162C] mb-4">
                    {lang === 'ar' ? 'كيف تعمل المنصة؟' : 'How It Works'}
                  </h2>
                  <p className="text-slate-600">
                    {lang === 'ar' ? 'خطوات بسيطة تفصلك عن منزلك الجديد' : 'Simple steps to your new home'}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                  {[
                    { icon: Search, title: lang === 'ar' ? 'ابحث وقارن' : 'Search & Compare', desc: lang === 'ar' ? 'تصفح العقارات المتاحة وقارن بين الميزات والأسعار.' : 'Browse available properties and compare features and prices.' },
                    { icon: FileText, title: lang === 'ar' ? 'تقدم بطلب' : 'Apply', desc: lang === 'ar' ? 'أرسل طلب استئجار سريع ومباشر لمدير العقار.' : 'Submit a fast, direct rental enquiry to the property manager.' },
                    { icon: Key, title: lang === 'ar' ? 'استلم مفاتيحك' : 'Move In', desc: lang === 'ar' ? 'بعد الموافقة، استعد للانتقال واستلم مفاتيح منزلك.' : 'Once approved, get ready to move in and receive your keys.' },
                  ].map((step, i) => (
                    <div key={i} className="text-center px-4">
                      <div className="w-16 h-16 mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 flex items-center justify-center mb-6">
                        <step.icon className="w-8 h-8 text-blue-600" />
                      </div>
                      <h3 className="text-lg font-bold text-[#0B162C] mb-3">{step.title}</h3>
                      <p className="text-slate-600 text-sm leading-relaxed">{step.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* ---- FEATURED PROPERTIES ---- */}
            <section className="py-20 bg-white">
              <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between mb-10 gap-4">
                  <div>
                    <h2 className="text-3xl font-bold text-[#0B162C] mb-2">
                      {t('publicFeaturedTitle')}
                    </h2>
                    <p className="text-slate-600">{t('publicFeaturedSub')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetFilters();
                      navigateTo('listings');
                    }}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600 hover:text-blue-700 bg-blue-50 px-5 py-2.5 rounded-full transition-colors whitespace-nowrap"
                  >
                    {t('publicViewAllProperties')}
                    <ArrowLeft className="w-4 h-4 rotate-180 rtl:rotate-0" />
                  </button>
                </div>

                {error && (
                  <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                    {trValue(error)}
                  </div>
                )}

                {loading ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-[400px] bg-slate-50 rounded-2xl animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                    {properties.map((p) => (
                      <PropertyCard key={p.id} property={p} onOpen={openPropertyDetails} />
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* ---- CALL TO ACTION ---- */}
            <section className="py-20 bg-[#0B162C] relative overflow-hidden">
              <div className="absolute inset-0 opacity-10">
                <div className="absolute top-0 right-0 w-96 h-96 bg-blue-500 rounded-full blur-3xl" />
                <div className="absolute bottom-0 left-0 w-96 h-96 bg-blue-500 rounded-full blur-3xl" />
              </div>
              <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 text-center">
                <h2 className="text-3xl sm:text-4xl font-bold text-white mb-6">
                  {lang === 'ar' ? 'هل أنت مدير عقارات؟' : 'Are you a Property Manager?'}
                </h2>
                <p className="text-lg text-slate-300 max-w-2xl mx-auto mb-10">
                  {t('publicPortalBannerSub')}
                </p>
                <button
                  type="button"
                  onClick={() => onOpenLogin('signin')}
                  className="inline-flex items-center justify-center gap-2 px-8 py-4 bg-blue-600 hover:bg-blue-500 text-white text-base font-semibold rounded-full transition-colors shadow-lg"
                >
                  <LogIn className="w-5 h-5" />
                  {t('publicSignIn')}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* ========== LISTINGS ========== */}
        {page === 'listings' && (
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="text-3xl font-bold text-[#0B162C]">
                  {t('publicListingsTitle')}
                </h1>
                <p className="text-slate-600 mt-1">{t('publicListingsSub')}</p>
              </div>
              <div className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-full text-sm font-medium text-slate-700 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-blue-600" />
                {filteredListings.length} {lang === 'ar' ? 'نتيجة' : 'Results'}
              </div>
            </div>

            {/* Filters Bar */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col lg:flex-row gap-4">
              <div className="flex-1 relative">
                <Search className="w-5 h-5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('publicSearchPlaceholder')}
                  className="w-full ps-10 pe-3 py-3 text-sm bg-slate-50 border-none rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </div>

              <div className="flex flex-wrap lg:flex-nowrap gap-2">
                <FilterSelect value={locationFilter} onChange={setLocationFilter} placeholder={t('publicAllLocations')} options={cities.map(c => ({value: c, label: trValue(c)}))} />
                <FilterSelect value={typeFilter} onChange={setTypeFilter} placeholder={t('publicAllTypes')} options={propertyTypes.map(pt => ({value: pt, label: trValue(pt)}))} />
                <FilterSelect value={bedroomsFilter} onChange={setBedroomsFilter} placeholder={t('publicAnyBedrooms')} options={[{value: '1', label: '1+ BD'}, {value: '2', label: '2+ BD'}, {value: '3', label: '3+ BD'}]} />
                
                <button
                  type="button"
                  onClick={resetFilters}
                  disabled={activeFilterCount === 0}
                  className="px-5 py-3 text-sm font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-xl transition-colors disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4 inline me-2" />
                  {t('publicResetFilters')}
                </button>
              </div>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="h-[400px] bg-white border border-slate-200 rounded-2xl animate-pulse" />
                ))}
              </div>
            ) : filteredListings.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-16 text-center shadow-sm">
                <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Search className="w-8 h-8 text-slate-400" />
                </div>
                <h3 className="text-lg font-bold text-[#0B162C] mb-2">{t('publicNoMatchesTitle')}</h3>
                <p className="text-slate-500 mb-6">{t('publicNoMatches')}</p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-full"
                >
                  {t('publicResetFilters')}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {filteredListings.map((p) => (
                  <PropertyCard
                    key={p.id}
                    property={p}
                    onOpen={openPropertyDetails}
                    matchingUnits={p.matchingUnits}
                    matchingMinRent={p.matchingMinRent}
                    matchingMaxRent={p.matchingMaxRent}
                    onEnquire={(unitId?: number | null) => setEnquiryModalTarget({ propertyId: p.id, unitId: unitId ?? null })}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ========== DETAILS ========== */}
        {page === 'details' && (
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
            <button
              type="button"
              onClick={() => navigateTo('listings')}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-500 hover:text-[#0B162C] transition-colors"
            >
              <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
              {t('publicBackToListings')}
            </button>

            {detailError && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
                {trValue(detailError)}
              </div>
            )}

            {detailLoading || !propertyDetail ? (
              <div className="space-y-8">
                <div className="h-[400px] bg-white border border-slate-200 rounded-2xl animate-pulse" />
                <div className="h-64 bg-white border border-slate-200 rounded-2xl animate-pulse" />
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-10 items-start">
                  {/* Gallery */}
                  <div className="lg:col-span-2 space-y-4">
                    <div className="h-[400px] lg:h-[500px] bg-slate-100 rounded-3xl overflow-hidden shadow-sm">
                      <SafeImage
                        src={activeImageUrl || propertyDetail.property.cover_image_url}
                        alt={trValue(propertyDetail.property.name)}
                        className="w-full h-full object-cover"
                        fallbackTitle={trValue(propertyDetail.property.name)}
                      />
                    </div>

                    {galleryItems.length > 1 && (
                      <div className="grid grid-cols-4 sm:grid-cols-5 gap-3">
                        {galleryItems.map((img) => {
                          const selected = (activeImageUrl || propertyDetail.property.cover_image_url) === img.url;
                          return (
                            <button
                              key={img.id}
                              type="button"
                              onClick={() => setActiveImageUrl(img.url)}
                              className={`relative aspect-square rounded-xl overflow-hidden border-2 transition-all ${
                                selected ? 'border-blue-600 shadow-md' : 'border-transparent hover:border-slate-300 opacity-70 hover:opacity-100'
                              }`}
                            >
                              <SafeImage src={img.url} alt={img.title} className="w-full h-full object-cover" />
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Sidebar */}
                  <div className="lg:col-span-1 bg-white border border-slate-200 rounded-3xl p-8 shadow-sm sticky top-24">
                    <div className="mb-6">
                      <div className="inline-block px-3 py-1 bg-blue-50 text-blue-700 text-xs font-bold uppercase tracking-wider rounded-full mb-3">
                        {trValue(propertyDetail.property.property_type)}
                      </div>
                      <h1 className="text-2xl font-bold text-[#0B162C] leading-tight mb-2">
                        {trValue(propertyDetail.property.name)}
                      </h1>
                      <p className="text-slate-500 text-sm flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 shrink-0" />
                        {trValue(propertyDetail.property.address_line1)}, {trValue(propertyDetail.property.city)}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-4 py-6 border-y border-slate-100 mb-6">
                      <div>
                        <p className="text-xs text-slate-500 mb-1">{t('publicStartingAt')}</p>
                        <p className="text-2xl font-bold text-[#0B162C]">
                          {propertyDetail.units.length > 0
                            ? formatCurrency(Math.min(...propertyDetail.units.map((u) => Number(u.monthly_rent))))
                            : '—'}
                          <span className="text-sm font-normal text-slate-500 ms-1">{t('publicPerMonth')}</span>
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-500 mb-1">{t('publicAvailableUnitsHeading')}</p>
                        <p className="text-2xl font-bold text-[#0B162C]">{propertyDetail.units.length}</p>
                      </div>
                    </div>

                    <div className="mb-8">
                      <h3 className="text-sm font-bold text-[#0B162C] mb-2">{t('publicAboutProperty')}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {trValue(propertyDetail.property.description)}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => scrollToDetailsEnquiry(propertyDetail.units[0]?.id)}
                      className="w-full py-4 bg-blue-600 hover:bg-blue-700 text-white text-base font-semibold rounded-full transition-colors shadow-lg shadow-blue-600/30"
                    >
                      {t('publicEnquireNow')}
                    </button>
                  </div>
                </div>

                {/* Units */}
                <div className="pt-10">
                  <h2 className="text-2xl font-bold text-[#0B162C] mb-6">
                    {t('publicAvailableUnitsHeading')}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {propertyDetail.units.map((u) => (
                      <div key={u.id} className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row justify-between gap-6 hover:shadow-md transition-shadow">
                        <div className="space-y-3">
                          <div className="flex items-center gap-3">
                            <h3 className="text-lg font-bold text-[#0B162C]">
                              {t('publicUnitLabel')} {u.unit_number}
                            </h3>
                            <StatusText status={u.status} />
                          </div>
                          <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600">
                            <span className="flex items-center gap-1.5"><BedDouble className="w-4 h-4 text-slate-400"/> {u.bedrooms} {t('publicBedroomsShort')}</span>
                            <span className="flex items-center gap-1.5"><Bath className="w-4 h-4 text-slate-400"/> {u.bathrooms} {t('publicBathroomsShort')}</span>
                            <span className="flex items-center gap-1.5"><Maximize2 className="w-4 h-4 text-slate-400"/> {u.sqft.toLocaleString()} {t('publicSqft')}</span>
                          </div>
                          {u.description && <p className="text-sm text-slate-500 line-clamp-2">{trValue(u.description)}</p>}
                        </div>
                        <div className="sm:text-end shrink-0 flex flex-col justify-between">
                          <div>
                            <p className="text-xl font-bold text-[#0B162C]">
                              {formatCurrency(u.monthly_rent)}<span className="text-xs font-normal text-slate-500 ms-1">{t('publicPerMonth')}</span>
                            </p>
                            <p className="text-xs text-slate-500 mt-1">{t('securityDeposit')}: {formatCurrency(u.deposit_amount)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => scrollToDetailsEnquiry(u.id)}
                            className="mt-4 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-full transition-colors w-full sm:w-auto"
                          >
                            {t('publicEnquireNow')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Enquiry Form Section */}
                <div ref={enquirySectionRef} className="pt-10">
                  <div className="bg-white border border-slate-200 rounded-3xl p-8 shadow-sm max-w-3xl mx-auto">
                    <PublicEnquiryForm
                      properties={properties}
                      initialPropertyId={propertyDetail.property.id}
                      initialUnitId={detailsEnquiryUnitId}
                      lockedProperty={propertyDetail.property}
                      lockedUnits={propertyDetail.units}
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {/* ==================== FOOTER ==================== */}
      <footer className="bg-white border-t border-slate-200 py-12 mt-auto">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-[#0B162C] font-bold text-lg">
            <Building2 className="w-6 h-6" />
            {t('brand')}
          </div>
          <div className="flex items-center gap-6 text-sm text-slate-500 font-medium">
            <button onClick={() => navigateTo('home')} className="hover:text-blue-600 transition-colors">{t('publicHome')}</button>
            <button onClick={() => navigateTo('listings')} className="hover:text-blue-600 transition-colors">{t('publicProperties')}</button>
            <button onClick={() => onOpenLogin('signin')} className="hover:text-blue-600 transition-colors">{t('publicSignIn')}</button>
          </div>
          <p className="text-xs text-slate-400">
            &copy; {new Date().getFullYear()} {t('brand')}. All rights reserved.
          </p>
        </div>
      </footer>

      {/* ==================== ENQUIRY MODAL ==================== */}
      {enquiryModalTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B162C]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-8 relative max-h-[90vh] overflow-y-auto shadow-2xl">
            <button
              type="button"
              onClick={() => setEnquiryModalTarget(null)}
              className="absolute top-5 end-5 p-2 text-slate-400 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-full transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
            <PublicEnquiryForm
              properties={properties}
              initialPropertyId={enquiryModalTarget.propertyId}
              initialUnitId={enquiryModalTarget.unitId}
              onClose={() => setEnquiryModalTarget(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   SUB-COMPONENTS
   ============================================================ */

function FilterSelect({ value, onChange, placeholder, options }: { value: string; onChange: (v: string) => void; placeholder: string; options: { value: string; label: string }[]; }) {
  return (
    <div className="relative min-w-[140px] flex-1 lg:flex-none">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full appearance-none bg-slate-50 border-none rounded-xl px-4 py-3 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-100 cursor-pointer"
      >
        <option value="All">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <ChevronDown className="w-4 h-4 text-slate-400 absolute end-3 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  );
}

function PropertyCard({ property: p, onOpen, matchingUnits, matchingMinRent, onEnquire }: any) {
  const { t, trValue, lang } = useI18n();
  const units = matchingUnits || p.units;
  const displayRent = matchingMinRent || p.min_rent;

  return (
    <article 
      onClick={() => onOpen(p.id)}
      className="group cursor-pointer bg-white rounded-3xl overflow-hidden border border-slate-200 shadow-sm hover:shadow-xl hover:border-blue-200 transition-all duration-300 flex flex-col"
    >
      <div className="relative h-[240px] overflow-hidden">
        <SafeImage
          src={p.cover_image_url}
          alt={trValue(p.name)}
          className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
          fallbackTitle={trValue(p.name)}
        />
        <div className="absolute top-4 start-4 flex gap-2">
          <span className="px-3 py-1.5 bg-white/95 backdrop-blur-md rounded-full text-xs font-bold text-[#0B162C] shadow-sm">
            {units.length} {t('publicUnitsAvailableShort')}
          </span>
        </div>
        {displayRent && (
          <div className="absolute bottom-4 start-4 px-4 py-2 bg-[#0B162C]/90 backdrop-blur-md text-white rounded-2xl shadow-lg">
            <span className="text-lg font-bold font-mono">{formatCurrency(displayRent)}</span>
            <span className="text-xs font-normal opacity-80 ms-1">{t('publicPerMonth')}</span>
          </div>
        )}
      </div>
      
      <div className="p-6 flex-1 flex flex-col">
        <h3 className="text-lg font-bold text-[#0B162C] mb-1 group-hover:text-blue-600 transition-colors line-clamp-1">
          {trValue(p.name)}
        </h3>
        <p className="text-sm text-slate-500 flex items-center gap-1.5 mb-4">
          <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="truncate">{trValue(p.city)}, {p.state}</span>
        </p>
        
        <div className="mt-auto pt-4 border-t border-slate-100 flex items-center justify-between">
          <div className="flex gap-4 text-sm text-slate-600 font-medium">
            <span className="flex items-center gap-1.5"><BedDouble className="w-4 h-4 text-slate-400"/> {units[0]?.bedrooms || 2} BD</span>
            <span className="flex items-center gap-1.5"><Bath className="w-4 h-4 text-slate-400"/> {units[0]?.bathrooms || 2} BA</span>
          </div>
          <button className="text-sm font-bold text-blue-600 group-hover:translate-x-1 transition-transform flex items-center gap-1">
            {t('publicViewDetails')} <ArrowLeft className="w-4 h-4 rotate-180 rtl:rotate-0" />
          </button>
        </div>
      </div>
    </article>
  );
}

function PublicEnquiryForm({ properties, initialPropertyId, initialUnitId, lockedProperty, lockedUnits, onClose }: any) {
  const { t, trValue, lang } = useI18n();
  const [propertyId, setPropertyId] = useState<number>(initialPropertyId);
  const [unitId, setUnitId] = useState<number | ''>(() => {
    const initialUnits =
      lockedProperty && lockedUnits && initialPropertyId === lockedProperty.id
        ? lockedUnits
        : properties.find((p: any) => p.id === initialPropertyId)?.units || [];
    if (initialUnitId && initialUnits.some((u: any) => u.id === initialUnitId)) {
      return initialUnitId;
    }
    return initialUnits[0]?.id ?? '';
  });
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [desiredMoveIn, setDesiredMoveIn] = useState(defaultMoveInDate());
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<any>(null);

  const availableUnits = useMemo(() => {
    if (lockedProperty && lockedUnits && propertyId === lockedProperty.id) return lockedUnits;
    return properties.find((p: any) => p.id === propertyId)?.units || [];
  }, [lockedProperty, lockedUnits, properties, propertyId]);

  useEffect(() => {
    setPropertyId(initialPropertyId);
    const targetUnits =
      lockedProperty && lockedUnits && initialPropertyId === lockedProperty.id
        ? lockedUnits
        : properties.find((p: any) => p.id === initialPropertyId)?.units || [];
    if (initialUnitId && targetUnits.some((u: any) => u.id === initialUnitId)) {
      setUnitId(initialUnitId);
    } else {
      setUnitId(targetUnits[0]?.id ?? '');
    }
  }, [initialPropertyId, initialUnitId]);

  useEffect(() => {
    if (availableUnits.length === 0) {
      if (unitId !== '') setUnitId('');
      return;
    }
    if (unitId === '' || !availableUnits.some((u: any) => u.id === unitId)) {
      setUnitId(availableUnits[0].id);
    }
  }, [availableUnits, unitId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) return setError(lang === 'ar' ? 'الاسم مطلوب' : 'Name required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError(lang === 'ar' ? 'بريد غير صحيح' : 'Invalid email');
    if (phone.trim().length < 6) return setError(lang === 'ar' ? 'هاتف غير صحيح' : 'Invalid phone');

    const selectedUnit = availableUnits.find((u: any) => u.id === Number(unitId));
    if (!selectedUnit) {
      return setError(
        lang === 'ar'
          ? 'لا توجد وحدات متاحة لهذا العقار حالياً.'
          : 'No available units are currently listed for this property.'
      );
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<any>('/public/enquiries', {
        method: 'POST',
        body: JSON.stringify({
          property_id: propertyId,
          unit_id: selectedUnit.id,
          applicant_name: fullName.trim(),
          applicant_email: email.trim(),
          applicant_phone: phone.trim(),
          desired_move_in: desiredMoveIn,
          message: message.trim(),
        }),
      });
      setSubmitted({ id: res.id, propertyName: res.property_name, unitNumber: res.unit_number });
    } catch (err: any) {
      setError(err?.message || 'Error');
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="text-center py-6">
        <div className="w-20 h-20 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckCircle2 className="w-10 h-10 text-green-600" />
        </div>
        <h3 className="text-2xl font-bold text-[#0B162C] mb-2">{t('publicEnquirySuccessTitle')}</h3>
        <p className="text-slate-600 mb-6">{t('publicEnquirySuccessDesc')}</p>
        <div className="bg-slate-50 p-4 rounded-xl text-sm font-mono text-slate-700 mb-8">
          {t('publicReference')}: ENQ-{submitted.id}
        </div>
        <button onClick={() => onClose ? onClose() : setSubmitted(null)} className="px-8 py-3 bg-[#0B162C] text-white font-medium rounded-full hover:bg-slate-800 transition-colors">
          {t('dismiss')}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="text-center mb-6">
        <h2 className="text-2xl font-bold text-[#0B162C]">{t('publicEnquiryTitle')}</h2>
        <p className="text-sm text-slate-500 mt-1">{t('publicEnquirySub')}</p>
      </div>

      {error && <div className="p-3 bg-red-50 text-red-700 text-sm rounded-xl border border-red-100">{trValue(error)}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('publicFullName')}</label>
          <input type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors" />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('emailLabel')}</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors" />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('phone')}</label>
          <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors" />
        </div>
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('publicDesiredMoveIn')}</label>
          <input type="date" required value={desiredMoveIn} onChange={(e) => setDesiredMoveIn(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors" />
        </div>
        {!lockedProperty && (
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('publicSelectProperty')}</label>
            <select
              value={propertyId}
              onChange={(e) => {
                const nextPropId = Number(e.target.value);
                setPropertyId(nextPropId);
                const nextUnits = properties.find((p: any) => p.id === nextPropId)?.units || [];
                setUnitId(nextUnits[0]?.id ?? '');
              }}
              className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors"
            >
              {properties.map((p: any) => <option key={p.id} value={p.id}>{trValue(p.name)}</option>)}
            </select>
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('publicSelectUnit')}</label>
          <select
            value={unitId}
            disabled={availableUnits.length === 0}
            onChange={(e) => setUnitId(e.target.value ? Number(e.target.value) : '')}
            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors disabled:opacity-60"
          >
            {availableUnits.length === 0 ? (
              <option value="">
                {lang === 'ar' ? 'لا توجد وحدات متاحة' : 'No available units'}
              </option>
            ) : (
              availableUnits.map((u: any) => <option key={u.id} value={u.id}>{t('publicUnitLabel')} {u.unit_number} - {formatCurrency(u.monthly_rent)}</option>)
            )}
          </select>
        </div>
      </div>

      <div>
        <label className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wide">{t('publicMessageLabel')}</label>
        <textarea rows={3} required value={message} onChange={(e) => setMessage(e.target.value)} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500 focus:bg-white transition-colors resize-none" placeholder={t('publicMessagePlaceholder')} />
      </div>

      <div className="pt-2">
        <button type="submit" disabled={submitting || availableUnits.length === 0} className="w-full py-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition-colors shadow-lg shadow-blue-600/30 disabled:opacity-50">
          {submitting ? t('publicSubmitting') : t('publicSubmitEnquiry')}
        </button>
      </div>
    </form>
  );
}