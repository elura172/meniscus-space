/**
 * Central Studio Configuration for dev.meniscus.space
 * Edit availability, featured specimens, capabilities, and contact details here.
 */
export const STUDIO_CONFIG = {
  studioName: 'Meniscus / dev',
  subtitle: 'Full-spectrum web engineering, interactive shaders & sovereign systems',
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

  budgetOptions: [
    'Under $3k',
    '$3k–$8k',
    '$8k–$20k',
    '$20k+',
    'Exploratory'
  ]
};
