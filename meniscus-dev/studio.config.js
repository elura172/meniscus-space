/**
 * Central Studio Configuration for dev.meniscus.space
 * Edit availability, featured specimens, capabilities, and contact details here.
 */
export const STUDIO_CONFIG = {
  studioName: 'Meniscus / dev',
  subtitle:
    'Full-spectrum web engineering, interactive shaders & sovereign systems',
  datumLabel: 'dev.meniscus.space · φ 1.618',
  publicSiteUrl: 'https://dev.meniscus.space',
  siblingPracticeUrl: 'https://air.meniscus.space',
  portalUrl: 'https://meniscus.space',
  defaultContactEmail: 'hello@meniscus.space',
  githubUrl: 'https://github.com/elura172',
  timezoneLabel: 'Eastern Time · Remote Worldwide',
  availabilityLabel: 'Open for select projects',

  scopeOptions: [
    { id: 'fullstack', label: 'Full-Stack & Edge App', tone: 'edge' },
    { id: 'website', label: 'Bespoke Website', tone: 'ui' },
    { id: 'shader', label: 'WebGL / Shaders & UI Craft', tone: 'shader' },
    { id: 'ai', label: 'AI & Sovereign Tools', tone: 'ai' },
    { id: 'retainer', label: 'Architecture / Retainer', tone: 'rust' }
  ],

  timelineOptions: [
    'Immediate (2–4 weeks)',
    'Next 1–2 months',
    'Flexible / Exploratory'
  ],

  budgetOptions: ['Under $3k', '$3k–$8k', '$8k–$20k', '$20k+', 'Exploratory'],

  projects: [
    {
      slug: 'meniscus-air',
      idx: '01',
      title: 'Meniscus / air',
      scopes: ['fullstack', 'shader'],
      previewSrc: '/work/meniscus-air.svg',
      previewAlt:
        'Preview of air.meniscus.space showing the 60-day booking calendar, time slots, and opaline glass surface',
      previewCaption:
        'Sovereign Cloudflare Workers + D1 booking ledger, Proton ICS sync, RFC 5545 invites, and GLSL water surface.',
      previewBadge: 'Live · Product Preview',
      liveUrl: 'https://air.meniscus.space',
      inquireScope: 'fullstack'
    },
    {
      slug: 'vibrantu-wellness',
      idx: '02',
      title: 'Vibrant.U Wellness',
      scopes: ['fullstack', 'website'],
      previewSrc: '/work/vibrantu-wellness.svg',
      previewAlt:
        'Preview of vibrantuwellness.com studio homepage alongside its passwordless magic-link client portal',
      previewCaption:
        'Next.js 15, Neon Postgres, Drizzle ORM, Stripe Checkout commerce, and private client/practitioner care portal.',
      previewBadge: 'Live · Studio & Portal',
      liveUrl: 'https://vibrantuwellness.com/',
      inquireScope: 'website'
    },
    {
      slug: 'heliophase',
      idx: '03',
      title: 'Heliophase',
      scopes: ['fullstack', 'retainer'],
      previewSrc: '/work/heliophase.svg',
      previewAlt:
        'Annotated architecture preview of Heliophase showing deterministic protocol forking, ICS feed sync, and redacted triage queue',
      previewCaption:
        'Redacted architecture preview: Rust (Axum/SQLx) protocol runtime, drift-aware ICS feeds, and append-only adherence ledger.',
      previewBadge: 'Private Build · Annotated',
      liveUrl: null,
      inquireScope: 'fullstack'
    },
    {
      slug: 'troy-benoit-art',
      idx: '04',
      title: 'Troy Benoit Art',
      scopes: ['website', 'shader'],
      previewSrc: '/work/troy-benoit-art.svg',
      previewAlt:
        'Annotated monograph preview of Troy Benoit Art showing multi-stage 1x to 1.75x optical loupe zoom and extracted pigment swatches',
      previewCaption:
        'Redacted studio preview: Next.js + Sanity CMS monograph with 1×/1.35×/1.75× linework loupe and extracted artwork palettes.',
      previewBadge: 'Private Preview · Annotated',
      liveUrl: null,
      inquireScope: 'website'
    },
    {
      slug: 'agewell-brief',
      idx: '05',
      title: 'AgeWell Brief',
      scopes: ['website'],
      previewSrc: '/work/agewell-brief.svg',
      previewAlt:
        'Preview of agewellbrief.com three-column Astro editorial grid with citation badges and zero-JS performance layout',
      previewCaption:
        'Astro Content Collections publication engineered for instant first paint, clear DOI attribution, and WCAG AA legibility.',
      previewBadge: 'Live · Editorial Grid',
      liveUrl: 'https://agewellbrief.com/',
      inquireScope: 'website'
    },
    {
      slug: 'shaders-spatial-ai',
      idx: '06',
      title: 'Shaders, Spatial UI & AI Systems',
      scopes: ['shader', 'ai', 'retainer'],
      previewSrc: '/work/shaders-spatial-ai.svg',
      previewAlt:
        'Optical bench and harmonic interference preview for custom GLSL shaders, Three.js spatial UI, and MCP agent tooling',
      previewCaption:
        'R&D bench: pixel-budgeted GLSL shaders, Three.js spatial canvases, Web Audio DSP, and local-first MCP/MLX tooling.',
      previewBadge: 'R&D · Optical & AI Bench',
      liveUrl: null,
      inquireScope: 'shader'
    }
  ]
};

export function parseWorkHash(
  hashStr = '',
  validSlugs = null,
  validScopes = null
) {
  const cleaned = String(hashStr || '').replace(/^#/, '');
  const [rawPath, rawQuery = ''] = cleaned.split('?');
  const segments = rawPath
    .split('/')
    .filter(Boolean)
    .map((s) => decodeURIComponent(s).toLowerCase());
  const rawBase = segments[0] || '';
  const alias =
    {
      contact: 'inquire',
      about: 'approach',
      services: 'capabilities',
      projects: 'work'
    }[rawBase] || rawBase;
  const params = new URLSearchParams(rawQuery);
  const rawScope = (params.get('scope') || '').trim().toLowerCase();
  const scopeSet =
    validScopes || new Set(STUDIO_CONFIG.scopeOptions.map((s) => s.id));
  const slugSet =
    validSlugs || new Set(STUDIO_CONFIG.projects.map((p) => p.slug));
  const scope = scopeSet.has(rawScope) ? rawScope : '';
  const rawSlug = alias === 'work' && segments[1] ? segments[1] : '';
  const slug = slugSet.has(rawSlug) ? rawSlug : '';
  return { view: alias || 'index', slug, scope };
}
