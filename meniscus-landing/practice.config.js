/**
 * Central Practice & Booking Configuration for air.meniscus.space
 * Edit session names, CAD rates, durations, timezone, and weekly hours here.
 * Private coordinates (ONLINE_ROOM_URL, SANCTUARY_ADDRESS) live in Worker secrets / .dev.vars
 * and are revealed only after a booking is confirmed.
 */
export const PRACTICE_CONFIG = {
  practiceName: 'Meniscus / air',
  subtitle: 'Breathwork, restorative movement & vocal resonance',
  datumLabel: 'air.meniscus.space · φ 1.618',
  currency: 'CAD',
  timezone: 'America/Toronto',
  publicLocationLabel: 'In-person studio & private remote room',
  practitionerName: 'Meniscus / air',
  defaultPractitionerEmail: 'hello@meniscus.space',

  schedule: {
    bufferMinutes: 30,
    minNoticeHours: 24,
    rescheduleWindowHours: 24,
    slotStepMinutes: 30,
    holdDurationMinutes: 15,
    horizonDays: 60,

    // Weekly availability windows in practice timezone (0 = Sun, 1 = Mon ... 6 = Sat)
    // Protects mornings (until 11:30 AM) and midday (1:00–1:45 PM Daily Breath & Movement Room)
    weeklyWindows: {
      online: {
        2: [{ start: '14:30', end: '18:30' }], // Tuesday
        3: [{ start: '14:30', end: '18:30' }], // Wednesday
        4: [{ start: '14:30', end: '18:30' }], // Thursday
        5: [{ start: '14:30', end: '18:30' }], // Friday
        6: [{ start: '11:00', end: '16:00' }]  // Saturday
      },
      in_person: {
        3: [{ start: '14:30', end: '18:30' }], // Wednesday
        5: [{ start: '14:30', end: '18:30' }], // Friday
        6: [{ start: '11:00', end: '16:00' }]  // Saturday
      }
    }
  },

  modes: {
    online: {
      id: 'online',
      label: 'Online',
      shortDetail: 'Private video room',
      publicNote: 'Standing private room link (plus simple instructions if preparing a warm herbal compress at home) is shared upon confirmation.'
    },
    in_person: {
      id: 'in_person',
      label: 'In-person',
      shortDetail: 'Quiet studio',
      publicNote: 'Exact studio address and arrival notes (with warm herbal oil compresses prepared for you) are shared upon confirmation.'
    }
  },

  sessions: [
    {
      id: 'ongoing',
      idx: '01',
      title: 'Breath & Movement',
      domain: '75 min · Gentle Joint Clearing (Né-Jang), Vessel Breath & Custom Routine',
      durationMinutes: 75,
      amountCents: 16500,
      priceFormatted: '$165 CAD',
      study: 'proportion',
      plateCaption: 'Fig. I · Lower-belly vessel partition',
      description:
        'An unhurried one-to-one session pairing somatic listening with a tailored daily routine drawn from twenty-four gentle joint-clearing movements (Né-Jang) and soft lower-belly vessel breath retention (Bumpachen), matched to your body and the season.'
    },
    {
      id: 'initial',
      idx: '02',
      title: 'Vocal Resonance & Settling',
      domain: '60 min · Five Acoustic Tones, Breath Cadence & Nervous-System Reset',
      durationMinutes: 60,
      amountCents: 14000,
      priceFormatted: '$140 CAD',
      study: 'refraction',
      plateCaption: 'Fig. II · Acoustic breath wave',
      description:
        'Focused sound-and-breath work using five structured vocal resonance tones and gentle diaphragmatic pacing to quiet an overactive nervous system, soften held tension in the chest and jaw, and restore steady breathing.'
    },
    {
      id: 'immersion',
      idx: '03',
      title: 'Warm Compress & Deep Restoration',
      domain: '90 min · Nervous-System Recovery, Spiced-Oil Compress (Hor-mé) & Grounding',
      durationMinutes: 90,
      amountCents: 19500,
      priceFormatted: '$195 CAD',
      study: 'archive',
      plateCaption: 'Fig. III · Warmth & tidal contour',
      description:
        'Extended restorative care for burnout, grief, shock, or major life transitions. Combines slow vocal grounding and breath pacing with warm spiced-oil herbal compresses (Hor-mé) pressed onto key tension points along the head, neck, spine, and palms (applied directly in person, or guided step-by-step with your own warm compress online).'
    }
  ],

  policySummary:
    'Sessions are integrative complementary care and not a substitute for medical or crisis treatment. Request a time below; once confirmed by email from hello@meniscus.space, reciprocity is settled via Interac e-Transfer or card link, with self-serve rescheduling open up to 24 hours before our start time.'
};

export function getSessionById(sessionId) {
  return PRACTICE_CONFIG.sessions.find(s => s.id === sessionId) || null;
}

export function getModeById(modeId) {
  return PRACTICE_CONFIG.modes[modeId] || null;
}
