// public/tibetan-diagnosis.js
// Sowa Rigpa Medical & Traditional Tibetan Astrology Diagnostic Engine
// Lineage: Dr. Nida Chenagtsang / Sorig Khang International tradition.
((root) => {
  const ELEMENT_CYCLE = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];

  const MEWA_DATA = {
    1: {
      number: 1,
      color: 'White',
      element: 'Metal',
      direction: 'North',
      realm: 'Lha (Celestial / Deva realm)',
      symbol: 'White Conch',
      gate: 'Gate of Pure Mind & Discernment',
      nature:
        'Intuitive, truth-seeking, sensitive to energetic pollution (drib), contemplative, quiet authority.'
    },
    2: {
      number: 2,
      color: 'Black',
      element: 'Water',
      direction: 'South-West',
      realm: 'Preta / Asura (Deep Subterranean / Underworld)',
      symbol: 'Black Mirror',
      gate: 'Gate of the Shadow & Transmutation',
      nature:
        'Deep emotional endurance, shadow integration, intense karma, needs purification, fiercely loyal once trust is earned.'
    },
    3: {
      number: 3,
      color: 'Blue',
      element: 'Water',
      direction: 'East',
      realm: 'Nāga (Water spirit realm)',
      symbol: 'Indigo Jewel',
      gate: 'Gate of Fluid Wisdom & Mysticism',
      nature:
        'Fluid, nocturnal, mystical, prone to moody water currents, natural psychic receptivity, artistic sensitivity.'
    },
    4: {
      number: 4,
      color: 'Green',
      element: 'Wood',
      direction: 'South-East',
      realm: 'Human / Forest Nature spirit',
      symbol: 'Flowering Tree',
      gate: 'Gate of Organic Growth & Cultivation',
      nature:
        'Expansive, creative, entrepreneurial, gentle communicator, deeply restored by living nature and plant medicine.'
    },
    5: {
      number: 5,
      color: 'Yellow',
      element: 'Earth',
      direction: 'Center',
      realm: 'Cosmic Axis / Golden Turtle Pivot',
      symbol: 'Square Earth Mandala',
      gate: 'Gate of the Unmoving Pivot',
      nature:
        'Heavy responsibility, family anchor, karmic mediator, immovable, high endurance, carries ancestral karma.'
    },
    6: {
      number: 6,
      color: 'White',
      element: 'Metal',
      direction: 'North-West',
      realm: 'Lha (Divine Rulers / Monastic Order)',
      symbol: 'Sword of Dharma',
      gate: 'Gate of Sacred Order & Law',
      nature:
        'High ethical standards, disciplined, natural leadership, monastic memory, allergic to deceit and chaos.'
    },
    7: {
      number: 7,
      color: 'Red',
      element: 'Fire',
      direction: 'West',
      realm: 'Tsen (Wrathful Mountain / Warrior spirit)',
      symbol: 'Blazing Spear',
      gate: 'Gate of the Fierce Passion & Warrior Spirit',
      nature:
        'Sharp speech, passion, rapid temper, high charisma, born defender, prone to blood/liver heat.'
    },
    8: {
      number: 8,
      color: 'White',
      element: 'Metal',
      direction: 'North-East',
      realm: 'Lha / Rishi (Hermit / Mountain Sage)',
      symbol: 'Crystal Mountain Peak',
      gate: 'Gate of Solitary Wisdom & Purity',
      nature:
        'Quiet, steadfast, spiritual asceticism, emotional self-sufficiency, clean boundaries, deep meditative capacity.'
    },
    9: {
      number: 9,
      color: 'Red',
      element: 'Fire',
      direction: 'South',
      realm: 'Sun / Solar Deva',
      symbol: 'Radiant Sun Lamp',
      gate: 'Gate of Solar Radiance & Illumination',
      nature:
        'Visible, artistic, highly expressive, proud, heart-centered, quick to inspire, must guard against burnout.'
    }
  };

  const ANIMALS = [
    {
      name: 'Mouse / Rat',
      tibetan: 'Byi',
      sok: 'Water',
      key: 'Wood',
      lungtaGroup: 'Monkey, Mouse, Dragon',
      organ: 'Bladder',
      nature: 'Resourceful, adaptable, perceptive, subterranean endurance.'
    },
    {
      name: 'Ox',
      tibetan: 'Glang',
      sok: 'Earth',
      key: 'Wood',
      lungtaGroup: 'Snake, Bird, Ox',
      organ: 'Spleen',
      nature: 'Steadfast, patient, slow to anger, unshakeable stamina.'
    },
    {
      name: 'Tiger',
      tibetan: 'Stag',
      sok: 'Wood',
      key: 'Water',
      lungtaGroup: 'Tiger, Horse, Dog',
      organ: 'Gallbladder',
      nature: 'Dynamic, brave, sovereign, sudden leaps in life, forest energy.'
    },
    {
      name: 'Hare / Rabbit',
      tibetan: 'Yos',
      sok: 'Wood',
      key: 'Water',
      lungtaGroup: 'Pig, Sheep, Hare',
      organ: 'Liver',
      nature:
        'Refined, intuitive, diplomatic, aesthetic sensitivity, gentle pace.'
    },
    {
      name: 'Dragon',
      tibetan: "'Brug",
      sok: 'Earth',
      key: 'Metal',
      lungtaGroup: 'Monkey, Mouse, Dragon',
      organ: 'Stomach',
      nature: 'Visionary, magnetic, dramatic timing, thunderous impact.'
    },
    {
      name: 'Snake / Serpent',
      tibetan: 'Sbrul',
      sok: 'Fire',
      key: 'Metal',
      lungtaGroup: 'Snake, Bird, Ox',
      organ: 'Heart',
      nature:
        'Deeply intuitive, strategic, secret wisdom, transformative shedding.'
    },
    {
      name: 'Horse',
      tibetan: 'Rta',
      sok: 'Fire',
      key: 'Wood',
      lungtaGroup: 'Tiger, Horse, Dog',
      organ: 'Small Intestine',
      nature:
        'Passionate, freedom-loving, noble, rapid circulation, visionary speed.'
    },
    {
      name: 'Sheep / Goat',
      tibetan: 'Lug',
      sok: 'Earth',
      key: 'Wood',
      lungtaGroup: 'Pig, Sheep, Hare',
      organ: 'Stomach / Spleen',
      nature: 'Gentle, artistic, harmonious, peacemaker, deeply communal.'
    },
    {
      name: 'Monkey',
      tibetan: "Spre'u",
      sok: 'Metal',
      key: 'Water',
      lungtaGroup: 'Monkey, Mouse, Dragon',
      organ: 'Large Intestine',
      nature: 'Ingenious, witty, playful, agile problem solver, inventor.'
    },
    {
      name: 'Bird / Rooster',
      tibetan: 'Bya',
      sok: 'Metal',
      key: 'Water',
      lungtaGroup: 'Snake, Bird, Ox',
      organ: 'Lungs',
      nature:
        'Piercing discernment, vocal clarity, punctuality, boundary sentinel.'
    },
    {
      name: 'Dog',
      tibetan: 'Khyi',
      sok: 'Earth',
      key: 'Metal',
      lungtaGroup: 'Tiger, Horse, Dog',
      organ: 'Stomach',
      nature: 'Loyal, protective guardian, vigilant, high sense of justice.'
    },
    {
      name: 'Pig / Boar',
      tibetan: 'Phag',
      sok: 'Water',
      key: 'Metal',
      lungtaGroup: 'Pig, Sheep, Hare',
      organ: 'Kidneys',
      nature:
        'Generous, honest, unpretentious, deep somatic appetites and kindness.'
    }
  ];

  const LUNGTA_MAP = {
    'Tiger, Horse, Dog': 'Metal',
    'Pig, Sheep, Hare': 'Fire',
    'Monkey, Mouse, Dragon': 'Wood',
    'Snake, Bird, Ox': 'Water'
  };

  const MOTHER_MAP = {
    Wood: 'Water',
    Fire: 'Wood',
    Earth: 'Fire',
    Metal: 'Earth',
    Water: 'Metal'
  };

  const ORGAN_MAP = {
    Wood: {
      solid: 'Liver (mChin-pa)',
      hollow: 'Gallbladder (mKhris-pa)',
      sensory: 'Eyes (Mig)',
      tissue: 'Tendons & Ligaments (rGyus-pa)',
      nyepa: 'rLung (Wind) with secondary mKhris-pa (Bile heat)',
      pathology:
        'Liver-wind rising, tendon tightness, visual strain, irritability, emotional constriction.'
    },
    Fire: {
      solid: 'Heart (sNying)',
      hollow: 'Small Intestine (rGyu-ma)',
      sensory: 'Tongue (lCe)',
      tissue: 'Blood & Circulatory Vessels (rTsa)',
      nyepa: 'mKhris-pa (Bile / Metabolic Fire)',
      pathology:
        'Heart heat, hypertension, blood toxicity, sleep disruption, palpitations, burnout.'
    },
    Earth: {
      solid: 'Spleen (mCher-pa)',
      hollow: 'Stomach (Pho-ba)',
      sensory: 'Mouth & Lips (mChu)',
      tissue: 'Muscle & Flesh (Sha)',
      nyepa: 'Bad-kan (Phlegm / Damp / Cold)',
      pathology:
        'Digestive sluggishness (Medrod decline), fluid retention, heavy lethargy, muscle weakness.'
    },
    Metal: {
      solid: 'Lungs (Glo-ba)',
      hollow: 'Large Intestine (Long-ga)',
      sensory: 'Nose & Olfaction (sNa)',
      tissue: 'Skin, Pores & Body Hair (Pags-pa)',
      nyepa: 'rLung / Cold Metal constriction',
      pathology:
        'Respiratory allergies, dry skin, colon stagnation, grief, rigid nervous boundaries.'
    },
    Water: {
      solid: 'Kidneys (mKhal-ma)',
      hollow: "Urinary Bladder (lGang-bu) & Reproductive Vessels (bSam-se'u)",
      sensory: 'Ears & Hearing (rNa-ba)',
      tissue: 'Bones (Rus-pa) & Bone Marrow (rKang)',
      nyepa: 'Bad-kan cold / Kidney Jing decline',
      pathology:
        'Lower back cold, joint stiffness, bone brittleness, ear ringing, soul fatigue (La-khyer).'
    }
  };

  const VITAL_FORCE_SEATS = {
    sok: {
      name: 'Life Force (Sok / srog)',
      seat: 'Heart (sNying) and Central Life-Channel (srog-rtsa)',
      governance:
        'Vital root continuum, autonomic rhythm, primal survival drive'
    },
    lu: {
      name: 'Physical Body (Lü / lus)',
      seat: 'Spleen, Flesh (Sha), and Bone Mineral Matrix (Rus-pa)',
      governance: 'Tissue integrity, immunity, physical resistance to illness'
    },
    wangtang: {
      name: 'Capacity / Power (Wangtang / dbang-thang)',
      seat: 'Liver (mChin-pa) and Blood circulation (khrag)',
      governance:
        'Economic magnetism, personal sovereignty, authority, charismatic radiance'
    },
    lungta: {
      name: 'Fortune / Windhorse (Lungta / rlung-rta)',
      seat: "Lungs (Glo-ba) and Chest ascending wind (Gyenthur-rgyu-ba'i rlung)",
      governance:
        'Synchronicity, luck, social momentum, avoidance of scandal/obstacles'
    },
    la: {
      name: 'Soul / Psychic Shield (La / bla)',
      seat: 'Kidneys (mKhal-ma), Ojas, and the 30-day lunar subtle body tracks (bla-gnas)',
      governance:
        'Psychospiritual coherence, emotional resilience, aura protection against spirit harm (gdon)'
    }
  };

  const VITAL_FORCE_ARCHETYPES = {
    sok: {
      Wood: {
        title: 'Arboreal & Branching Vitality',
        signature:
          'Expansive, organic, highly regenerative life spark resembling living bamboo or deep forest roots.',
        description:
          'Vitality regenerates through movement, open space, creative emergence, and proximity to living nature. Primal instincts are alert and supple.',
        vulnerability:
          'Vulnerable to sudden wind (rLung) shock, nervous uprooting, acute betrayal, or abrupt dislocation.',
        nourishment:
          'Forest bathing, circular breathwork, soothing oily foot massages (Zug-chags), and avoidance of erratic rushing.'
      },
      Fire: {
        title: 'Solar & Ardent Vitality',
        signature:
          'Luminous, warm metabolic spark operating on visionary inspiration and cardiac fervor.',
        description:
          'Possesses immense creative enthusiasm, rapid metabolic drive, and an inspiring vital radiance. Runs naturally hot and purposeful.',
        vulnerability:
          'Prone to sudden cardiac burnout, liver/blood heat, irritability, insomnia, and exhaustion from over-giving.',
        nourishment:
          'Calm evening meditation, cool hydrating teas (pomegranate, mint), shelter from scorching sun, and paced stillness.'
      },
      Earth: {
        title: 'Mountainous & Enduring Vitality',
        signature:
          'Rock-solid, unshakeable somatic anchor with profound resistance to sudden acute shocks.',
        description:
          'Enjoys deep constitutional stamina, high longevity potential, and an innate ballast that weathers crises calmly without hysteria.',
        vulnerability:
          'Prone to heavy metabolic stagnation, cold phlegm (Bad-kan), lethargy, and prolonged healing cycles once injured.',
        nourishment:
          'Digestive fire stimulation (ginger, pippali, sedru 5), vigorous movement, dry heat, and avoiding cold sedentary habits.'
      },
      Metal: {
        title: 'Crystalline & Sword-like Vitality',
        signature:
          'Crisp, structured, razor-sharp life force with disciplined nervous and breathing rhythms.',
        description:
          'Survival instincts operate with exceptional clarity, high ethical fortitude, and sharp boundary discernment.',
        vulnerability:
          'Prone to brittleness under prolonged chronic strain—snapping rather than bending. Prone to dry tissue constriction and lung exhaustion.',
        nourishment:
          'Deep diaphragmatic breathing, unctuous nourishing soups, aged ghee, gentle stretching, and releasing perfectionism.'
      },
      Water: {
        title: 'Nocturnal & Oceanic Vitality',
        signature:
          'Deep ancestral reserve (Thigle/Jing) anchored in primal kidney-essence and cold endurance.',
        description:
          'Survives severe hardship through quiet conservation, subtle fluidity, nocturnal resilience, and psychological adaptability.',
        vulnerability:
          'Vulnerable to deep-seated constitutional cold, chronic dread/fear, adrenal depletion, and marrow fatigue.',
        nourishment:
          'Warm mineral foot soaks, kidney moxa, hot ginger-cardamom water, abundant restorative sleep, and emotional warmth.'
      }
    },
    lu: {
      Wood: {
        title: 'Fibrous & Neuro-Vascular Vessel',
        signature:
          'Light, flexible physical frame with porous tissues and heightened neurological sensitivity.',
        description:
          'Physically agile and quick to react, but tissues conduct sensory signals with intense velocity. Governed by liver-wind and tendons (rGyus-pa).',
        vulnerability:
          'Prone to rLung (wind) agitation, muscle twitching, tendon strain, sensory overload, and erratic digestion.',
        nourishment:
          'Heavy, warm, unctuous foods: bone broth, warm milk with nutmeg, sesame oil body massage (Ku Nye).'
      },
      Fire: {
        title: 'Thermogenic & Hyper-Metabolic Vessel',
        signature:
          'Warm, vascular body with powerful digestive fire (Medrod) and active blood circulation (rTsa).',
        description:
          'Rapid physical digestion, high core temperature, lean musculature, and quick waste elimination.',
        vulnerability:
          'Prone to mKhris-pa (bile) inflammation, acid reflux, skin eruptions, fevers, and vascular hypertension.',
        nourishment:
          'Cooling, gentle foods: basmati rice, cucumber, coconut oil, cilantro, fresh ghee, and avoiding fermented/spicy foods.'
      },
      Earth: {
        title: 'Dense & Muscular Vessel',
        signature:
          'Heavy somatic density with robust muscle mass (Sha) and dense physical immunity.',
        description:
          'Naturally strong resistance to external contagion and environmental toxins; grounded physical vessel with stable weight.',
        vulnerability:
          'Prone to Bad-kan (phlegm) cold accumulation, lymphatic sluggishness, water retention, and cystic stagnation.',
        nourishment:
          'Warm, dry, light dishes: roasted barley (tsampa), black pepper, honey, brisk daily walks, and fasting protocols.'
      },
      Metal: {
        title: 'Compact & Sclerotic Vessel',
        signature:
          'Dense bone density, taut fascia, clean skin pores (Pags-pa), and strong skeletal framing.',
        description:
          'Efficient respiratory mechanics and resilient skin barriers when hydrated; natural physical discipline and posture.',
        vulnerability:
          'Prone to tissue dryness, joint crackling/calcification, colon sluggishness, and bronchial constriction in cold dry air.',
        nourishment:
          'Moistening broths, sesame seed paste, warm baths, humidified living spaces, and regular hydration.'
      },
      Water: {
        title: 'Fluid & Marrow-Rich Vessel',
        signature:
          'Abundant synovial fluid, well-lubricated joints, supple cellular matrix, and deep bone marrow (rKang).',
        description:
          'Smooth physical movement, high cellular hydration, soft skin, and strong endocrine/reproductive vitality.',
        vulnerability:
          'Susceptible to lower-back cold, fluid retention in the extremities, bladder stagnation, and chilling of the digestive hearth.',
        nourishment:
          'Solar thermal therapies, moxibustion over kidney points, hot soups with warming herbs, and thermal clothing.'
      }
    },
    wangtang: {
      Wood: {
        title: 'Generative Cultivation & Visionary Enterprise',
        signature:
          'Manifests authority through education, intellectual innovation, mentoring, and pioneering long-term growth.',
        description:
          'Draws worldly resources and career advancement by planting early conceptual seeds, nurturing creative talent, and branching out into multi-disciplinary fields.',
        vulnerability:
          'Scattering energy across too many immature branches; impatience with bureaucratic slowness.',
        nourishment:
          'Maintaining focus on primary mature projects before seeding new ventures; establishing clear organizational milestones.'
      },
      Fire: {
        title: 'Charismatic Radiance & Solar Leadership',
        signature:
          'Manifests authority through public visibility, magnetic speech, dramatic presence, and passionate advocacy.',
        description:
          'Commands rooms effortlessly, attracts capital and allies through visionary enthusiasm, and creates immediate cultural momentum.',
        vulnerability:
          'Over-exposure, vanity, friction with rival authorities, and burning through resources or partnerships too rapidly.',
        nourishment:
          'Practicing discreet strategic discretion, delegating administrative maintenance, and cultivating humility.'
      },
      Earth: {
        title: 'Consolidating Stewardship & Enduring Capital',
        signature:
          'Manifests authority through tangible assets, land, institutional reliability, and unwavering patience.',
        description:
          'A master builder of lasting structures. Accumulates wealth slowly, conservatively, and cumulatively, creating generational stability that survives market collapses.',
        vulnerability:
          'Resistance to necessary pivots; hoarding resources or becoming overly stubborn in outdated paradigms.',
        nourishment:
          'Welcoming adaptable younger advisors; periodic audits to shed unproductive holdings.'
      },
      Metal: {
        title: 'Systemic Precision & Architectural Discipline',
        signature:
          'Manifests authority through structured engineering, law, technology, rigorous standards, and surgical clarity.',
        description:
          'Commands power through impeccable craftsmanship, operational efficiency, transparent contracts, and eliminating ambiguity.',
        vulnerability:
          'Hyper-critical rigidity, alienating team members through impossible perfectionism, and paralysis by analysis.',
        nourishment:
          'Cultivating compassion for human error; celebrating progress alongside structural precision.'
      },
      Water: {
        title: 'Fluid Diplomacy & Strategic Stealth',
        signature:
          'Manifests authority through emotional intelligence, discreet negotiation, global networking, and flowing around barriers.',
        description:
          'Achieves immense worldly sovereignty without frontal warfare. Navigates complex hierarchies like water finding the deepest channel.',
        vulnerability:
          'Indirectness breeding distrust; shifting alliances too quickly or drifting into cynicism.',
        nourishment:
          'Upholding strict ethical North Stars; communicating core boundaries clearly and unevasively.'
      }
    },
    lungta: {
      Wood: {
        title: 'Branching & Organic Serendipity',
        signature:
          'Fortune multiplies through organic networks, lifelong study, travel to green landscapes, and collaborative partnerships.',
        description:
          'Good luck behaves like an ancient grove—expanding season after season. Fortuitous opportunities arrive through mentors, teachers, and intellectual allies.',
        vulnerability:
          'Luck stalls when confined in sterile, windowless, or intellectually suffocating environments.',
        nourishment:
          'Hoisting green windhorse prayer flags in high forested places; supporting schools, libraries, and reforestation.'
      },
      Fire: {
        title: 'Incandescent & Lightning Breakthroughs',
        signature:
          'Fortune arrives in dramatic, viral leaps—sudden public acclaim, rapid career elevations, and serendipitous windfalls.',
        description:
          'Windhorse gallops like an untamed blaze. Dramatic opportunities open with little forewarning, rewarding bold and immediate initiative.',
        vulnerability:
          'Sudden public controversies or backlashes if momentum is mishandled with arrogance.',
        nourishment:
          'Hoisting red windhorse flags on sunny ridges; performing Sang smoke offerings at sunrise; sharing credit generously.'
      },
      Earth: {
        title: 'Steadfast & Cumulative Good Fortune',
        signature:
          'Fortune is deeply grounded, reliable, and immune to catastrophic overnight collapses.',
        description:
          'Windhorse advances with the steady gait of a mountain ox. Synchronicity rewards persistence, physical craftsmanship, and ancestral loyalty.',
        vulnerability:
          'Frustration during periods of quiet incubation where worldly momentum appears slow.',
        nourishment:
          'Hoisting yellow windhorse flags on sturdy stone elevations; grounding intentions in physical soil offerings.'
      },
      Metal: {
        title: 'Decisive & Incisive Windfalls',
        signature:
          'Fortune crystallizes through bold surgical decisions, cutting toxic cords cleanly, and timing strategic strikes.',
        description:
          'Windhorse operates with the precision of a razor edge. Major breakthroughs occur immediately after pruning dead weight or setting clear boundaries.',
        vulnerability:
          'Loss of luck when wallowing in indecision, compromise with dishonesty, or unprincipled ambiguity.',
        nourishment:
          'Hoisting white windhorse flags on rocky peaks; ringing pure-tone singing bowls and tingshas; maintaining pristine honesty.'
      },
      Water: {
        title: 'Meandering Tide & Nocturnal Synchronicity',
        signature:
          'Fortune flows through maritime travel, nocturnal insights, deep intuition, and unexpected trans-oceanic alliances.',
        description:
          'Windhorse glides effortlessly along unseen tidal currents. Serendipity manifests when surrender replaces brute force and intuition is obeyed.',
        vulnerability:
          'Luck evaporates when trying to force rigid timetables against natural elemental currents.',
        nourishment:
          'Hoisting blue windhorse flags near clean waterfalls, rivers, or oceans; making water bowl offerings with clear mind.'
      }
    },
    la: {
      Wood: {
        title: 'Forest Sanctuary & Living Canopy',
        signature:
          'The subtle soul (La) requires living forests, fresh open air, artistic liberty, and creative space to remain anchored.',
        description:
          'The psychic shield is radiant when surrounded by green life, vibrant botany, and unconstrained intellectual freedom.',
        vulnerability:
          'The La dislodges easily from harsh artificial lighting, prolonged urban confinement, noise pollution, and emotional stifling.',
        nourishment:
          'Resting against ancient trees, keeping living houseplants in sleeping quarters, and wearing natural plant fibers.'
      },
      Fire: {
        title: 'Sacred Hearth & Solar Communion',
        signature:
          'The subtle soul (La) anchors in warm heartfelt connection, creative joy, authentic laughter, and direct sunlight.',
        description:
          'The subtle protective aura is recharged by community rituals, genuine friendship, artistic devotion, and sacred fire ceremonies.',
        vulnerability:
          'The La flees from emotional abandonment, cold cynical atmospheres, isolation, and prolonged damp gloom.',
        nourishment:
          'Lighting butter lamps or beeswax candles, gathering around a warm hearth, receiving sunlight at dawn, and loving touch.'
      },
      Earth: {
        title: 'Mountain Hearth & Bedrock Sanctuary',
        signature:
          'The subtle soul (La) roots into physical soil, predictable daily rhythms, a solid home sanctuary, and nourishing meals.',
        description:
          'The psychic shield is grounded and protective like a fortress when somatic stability, good sleep, and earth connection are present.',
        vulnerability:
          'The La is shaken by chaotic schedules, frequent nomadic dislocations, financial panic, and sleeplessness.',
        nourishment:
          'Barefoot contact with earth, heavy nourishing root stews, weighted blankets, and sanctifying the home threshold.'
      },
      Metal: {
        title: 'Crystalline Cloister & Sacred Geometry',
        signature:
          'The subtle soul (La) thrives in pristine, silent, uncluttered sanctuaries with immaculate aesthetic and ethical boundaries.',
        description:
          'The psychic shield functions as a mirrored armor reflecting negative energies (gdon) when internal integrity and order prevail.',
        vulnerability:
          'The La splinters from sensory chaos, clutter, ethical hypocrisy, foul odors, and porous personal boundaries.',
        nourishment:
          'Disciplined silent retreats, sacred geometric mandalas, high-frequency sound bells, and pristine environmental hygiene.'
      },
      Water: {
        title: 'Oceanic Stillness & Deep Spring Sanctuary',
        signature:
          'The subtle soul (La) rests in subterranean stillness, emotional authenticity, clean flowing waters, and deep contemplation.',
        description:
          'The psychic shield is luminous and telepathic, feeling into the deep currents of existence with profound spiritual sensitivity.',
        vulnerability:
          'The La is dislodged by frantic rushing, superficial small-talk, dehydration, jarring sudden alarms, and grief.',
        nourishment:
          'Hot mineral salt baths, quiet retreat by lakes or rivers, pristine hydration, and silent meditative recitation of Om Ah Hum.'
      }
    }
  };

  function getMewaNumber(year) {
    const offset = (year - 1984) % 9;
    let val = (7 - offset) % 9;
    if (val <= 0) val += 9;
    return val;
  }

  function getWangtangToKeyRelation(wangtang, key) {
    if (wangtang === key) return 'Same';
    const w = ELEMENT_CYCLE.indexOf(wangtang);
    const k = ELEMENT_CYCLE.indexOf(key);

    if ((w + 1) % 5 === k) return 'Mother';
    if ((k + 1) % 5 === w) return 'Child';
    if (
      (w === 3 && k === 0) ||
      (w === 0 && k === 2) ||
      (w === 1 && k === 3) ||
      (w === 2 && k === 4) ||
      (w === 4 && k === 1)
    )
      return 'Enemy';
    return 'Friend';
  }

  function calculate5Forces(year) {
    const diff = year - 1984;
    const aIdx = ((diff % 12) + 12) % 12;
    const eIdx = ((diff % 10) + 10) % 10;

    const ELEMENTS = [
      'Wood',
      'Wood',
      'Fire',
      'Fire',
      'Earth',
      'Earth',
      'Metal',
      'Metal',
      'Water',
      'Water'
    ];
    const GENDERS = [
      'Male',
      'Female',
      'Male',
      'Female',
      'Male',
      'Female',
      'Male',
      'Female',
      'Male',
      'Female'
    ];

    const animal = ANIMALS[aIdx];
    const wangtang = ELEMENTS[eIdx];
    const gender = GENDERS[eIdx];
    const sok = animal.sok;
    const la = MOTHER_MAP[sok];
    const lungta = LUNGTA_MAP[animal.lungtaGroup];

    const rel = getWangtangToKeyRelation(wangtang, animal.key);
    const luMap = {
      Mother: 'Wood',
      Child: 'Water',
      Friend: 'Fire',
      Enemy: 'Earth',
      Same: 'Metal'
    };
    const lu = luMap[rel] || 'Metal';
    const mewaNum = getMewaNumber(year);

    return {
      year,
      animal: animal.name,
      tibetanAnimal: animal.tibetan,
      gender,
      sign: `${wangtang} ${gender} ${animal.name}`,
      sok,
      lu,
      wangtang,
      lungta,
      la,
      mewaNumber: mewaNum,
      mewa: `${mewaNum} ${MEWA_DATA[mewaNum].color}`,
      mewaDetails: MEWA_DATA[mewaNum]
    };
  }

  function getRelationship(elemA, elemB) {
    if (elemA === elemB) return 'Self (Same)';
    const idxA = ELEMENT_CYCLE.indexOf(elemA);
    const idxB = ELEMENT_CYCLE.indexOf(elemB);

    if ((idxB + 1) % 5 === idxA) return 'Mother';
    if ((idxA + 1) % 5 === idxB) return 'Child';
    if ((idxA + 2) % 5 === idxB) return 'Friend';
    if ((idxB + 2) % 5 === idxA) return 'Enemy';
    return 'Unknown';
  }

  function analyzeInternalTensions(natal) {
    const { sok, lu, wangtang, lungta, la } = natal;
    const tensions = [];

    // Axis 1: Wangtang (Capacity / Ambition) vs La (Soul / Emotional Sanctuary)
    const wVsLaRel = getRelationship(la, wangtang);
    if (wVsLaRel === 'Enemy') {
      const enemyMap = {
        Metal_Wood: {
          rel: 'Metal cuts Wood',
          diag: 'Your career ambition, mental precision, and intense focus (Metal) tend to sever or over-dry your gentle emotional essence and soul sanctuary (Wood). Overworking causes immediate soul depletion (La-khyer).',
          somatic:
            'Liver/Gallbladder tension, dry nervous system, ocular strain, insomnia from mental over-focus.',
          remedy:
            'Nourish Wood with quiet nature immersion, deep hydration, and emotional stillness. Consecrate a red or dark blue La-cord on the ring fingers.'
        },
        Fire_Metal: {
          rel: 'Fire smelts Metal',
          diag: 'Intense passion, public urgency, and rapid metabolic drive (Fire) tend to smelt and overwhelm your crisp cognitive clarity, nervous boundaries, and respiratory reserve (Metal).',
          somatic:
            'Lung/Large Intestine sensitivity, dry skin flare-ups, chest heat, racing thoughts, grief or boundary exhaustion under stress.',
          remedy:
            'Cool the blood with hydrating unctuous foods (ghee, pear, coconut), calm the Shen, avoid stimulants and heated debates.'
        },
        Wood_Earth: {
          rel: 'Wood depletes Earth',
          diag: 'Expansive entrepreneurial drive, constant forward movement, and restless ideation (Wood) over-plow and deplete your physical groundedness, digestive stability, and somatic tranquility (Earth).',
          somatic:
            'Digestive sluggishness, spleen depletion (Medrod decline), bloating, worry, erratic energy highs and crashes.',
          remedy:
            'Ground the Earth with warm root vegetables, consistent meal times, barefoot walking, and structured predictability.'
        },
        Earth_Water: {
          rel: 'Earth dams Water',
          diag: 'Heavy administrative burdens, immovable duty, and excessive worldly weight (Earth) dam and obstruct your fluid intuition, emotional flow, and kidney ojas (Water).',
          somatic:
            'Kidney/Urinary bladder sluggishness, lower back aching, water retention, stagnation of creative feeling.',
          remedy:
            'Drink warm spiced broths, incorporate ginger and gentle movement to keep fluid channels (chu-kham) open.'
        },
        Water_Fire: {
          rel: 'Water quenches Fire',
          diag: 'Fluctuating nocturnal currents, deep emotional tides, or fear-based over-adaptation (Water) extinguish the vital warmth, joy, and heart radiance of your soul (Fire).',
          somatic:
            'Heart/Small Intestine chill, low enthusiasm, cold hands/feet, sudden emotional withdrawal or melancholia.',
          remedy:
            'Kindle the inner flame with morning sunlight, warm devotional community, joyful creative expression, and ginger.'
        }
      };
      const key = `${wangtang}_${la}`;
      const entry = enemyMap[key] || {
        rel: `${wangtang} subdues ${la}`,
        diag: `External worldly ambition (${wangtang}) directly conflicts with and depletes your inner soul sanctuary (${la}).`,
        somatic: `Stress in ${ORGAN_MAP[wangtang].solid} impacting ${ORGAN_MAP[la].solid}.`,
        remedy: `Nourish ${la} with restorative rest and boundary protection.`
      };
      tensions.push({
        axis: 'Wangtang (Power) vs La (Soul)',
        relation: entry.rel,
        severity: 'High Clinical Priority',
        diagnosis: entry.diag,
        somatic_impact: entry.somatic,
        remedy: entry.remedy
      });
    } else if (wVsLaRel === 'Child') {
      tensions.push({
        axis: 'Wangtang (Power) vs La (Soul)',
        relation: `${la} generates and feeds ${wangtang} (Child / Outward Flow)`,
        severity: 'Moderate Tension (Energy Expenditure)',
        diagnosis: `Your subtle soul sanctuary (${la}) continuously expends its essence to fuel your external career and creative magnetism (${wangtang}). While productive, this outward pouring depletes deep ojas if not deliberately replenished through silent retreat and restorative sleep.`,
        somatic_impact: `Gradual depletion of ${ORGAN_MAP[la].solid} reserves and decline in vital regenerative radiance (mdangs).`,
        remedy: `Set non-negotiable boundaries around work hours; nourish the ${la} element with rest and silence.`
      });
    } else if (wVsLaRel === 'Mother') {
      tensions.push({
        axis: 'Wangtang (Power) vs La (Soul)',
        relation: `${wangtang} feeds and restores ${la} (Mother to Child)`,
        severity: 'Harmonious Asset',
        diagnosis: `Your worldly authority, economic accomplishments, and active career engagement (${wangtang}) naturally nourish, warm, and secure your inner emotional peace and soul sanctuary (${la}). Meaningful worldly contribution directly restores your psychological resilience.`,
        somatic_impact: `Stable ${ORGAN_MAP[la].solid} vitality, sound sleep, and flourishing ojas.`,
        remedy: `Maintain purposeful creative engagement aligned with your spiritual values.`
      });
    } else if (wVsLaRel === 'Friend') {
      tensions.push({
        axis: 'Wangtang (Power) vs La (Soul)',
        relation: `${la} naturally masters and directs ${wangtang} (Friend / Subdued Resource)`,
        severity: 'Controlled Mastery',
        diagnosis: `Your intuitive soul essence (${la}) maintains sovereign mastery over your worldly ambition and outward capacity (${wangtang}). Material achievements serve inner peace rather than compromising it.`,
        somatic_impact: `Balanced nervous system with minimal stress spillover into somatic tissues.`,
        remedy: `Trust your intuitive instincts when making career and practical life decisions.`
      });
    } else {
      tensions.push({
        axis: 'Wangtang (Power) vs La (Soul)',
        relation: `${wangtang} and ${la} vibrate in ${wangtang} concordance (Self / Concordance)`,
        severity: 'Neutral Equilibrium',
        diagnosis: `Your outward persona and inward soul presence share the identical elemental frequency (${wangtang}). What you present to the world is genuine to what you feel within, ensuring minimal internal dissonance.`,
        somatic_impact: `Consistent energetic expenditure without constitutional fracture.`,
        remedy: `Guard against excess of the ${wangtang} element by maintaining lifestyle diversity.`
      });
    }

    // Axis 2: Sok (Life Force Root) vs Lü (Physical Body / Tissues)
    const luVsSokRel = getRelationship(lu, sok);
    if (luVsSokRel === 'Mother') {
      tensions.push({
        axis: 'Sok (Vitality) & Lü (Body)',
        relation: `${sok} generates and restores ${lu} (Mother to Child)`,
        severity: 'Harmonious Asset',
        diagnosis: `Your central life vitality and inner spirit flame (${sok}) naturally regenerate and warm your physical tissues, flesh, and bones (${lu}). When you stay inspired, physical recovery is swift.`,
        somatic_impact: `${ORGAN_MAP[sok].solid} warmth feeds digestive warmth (Medrod) and tissue regeneration (lus-zungs); robust resilience against cold degenerative diseases.`,
        remedy: `Keep the inner flame lit through meaningful devotional practice (sadhana) and warm dietary choices.`
      });
    } else if (luVsSokRel === 'Child') {
      tensions.push({
        axis: 'Sok (Vitality) & Lü (Body)',
        relation: `${lu} anchors and houses ${sok} (Somatic Foundation)`,
        severity: 'Somatic Dependency',
        diagnosis: `Your central life continuum (${sok}) relies heavily on physical somatic stability and bodily habits (${lu}). Bodily depletion or irregular rhythm immediately dampens your mental enthusiasm and vitality.`,
        somatic_impact: `Sensitivity to fatigue, digestive irregularity, or physical over-exertion.`,
        remedy: `Prioritize somatic regularity: consistent meal times, adequate sleep, and grounding movement.`
      });
    } else if (luVsSokRel === 'Enemy') {
      tensions.push({
        axis: 'Sok (Vitality) & Lü (Body)',
        relation: `Friction between Life Force (${sok}) and Physical Body (${lu})`,
        severity: 'High Clinical Priority',
        diagnosis: `A structural tension exists between your central life drive (${sok}) and your physical tissue vessel (${lu}). Intense mental urgency can burn through, overheat, or dry out physical reserves, causing somatic symptoms under stress.`,
        somatic_impact: `Vulnerability to ${ORGAN_MAP[lu].pathology} triggered by emotional or spiritual intensity.`,
        remedy: `Gentle somatic practices (Kum Nye / Tibetan yoga), regular warm sesame oil massage (Ku-nye), and avoiding extreme physical exhaustion.`
      });
    } else if (luVsSokRel === 'Friend') {
      tensions.push({
        axis: 'Sok (Vitality) & Lü (Body)',
        relation: `${sok} directs and masters ${lu} (Mastery / Control)`,
        severity: 'Balanced Asset',
        diagnosis: `Your core life force (${sok}) exerts strong mastery over physical tiredness, allowing you to push through physical challenges, though you must take care not to ignore somatic warning signs.`,
        somatic_impact: `High stamina with risk of sudden exhaustion if somatic signals are overridden.`,
        remedy: `Build scheduled rest cycles into high-performance phases.`
      });
    } else {
      tensions.push({
        axis: 'Sok (Vitality) & Lü (Body)',
        relation: `${sok} and ${lu} are unified in ${sok} (Concordance)`,
        severity: 'Harmonious Concordance',
        diagnosis: `Complete elemental unity between your life spark and physical vessel. Your body responds immediately and transparently to your energetic state.`,
        somatic_impact: `Unified somatic response without internal fragmentation.`,
        remedy: `Keep the ${sok} element balanced with appropriate seasonal diet.`
      });
    }

    // Axis 3: Lungta (Fortune / Windhorse) vs Sok (Life Root)
    const sokVsLungtaRel = getRelationship(sok, lungta);
    if (sokVsLungtaRel === 'Enemy') {
      tensions.push({
        axis: 'Lungta (Fortune) vs Sok (Life Force)',
        relation: `Windhorse (${lungta}) challenges Life Root (${sok}) (Friction)`,
        severity: 'Moderate Tension',
        diagnosis: `Sudden changes in social fortune, external scandals, or turbulent environmental circumstances (${lungta}) directly rattle your central life channel (srog-rtsa) in the ${ORGAN_MAP[sok].solid}. You tend to absorb external chaos into your heart.`,
        somatic_impact: `Heart-wind (sNying-rlung) symptoms: sudden anxiety, sleep disruption when external plans fall through, chest tightness.`,
        remedy: `Hoist Lungta prayer flags on favorable lunar dates; perform Sang smoke purification; cultivate equanimity in the face of praise and blame.`
      });
    } else if (sokVsLungtaRel === 'Mother') {
      tensions.push({
        axis: 'Lungta (Fortune) & Sok (Life Force)',
        relation: `Windhorse (${lungta}) feeds Life Root (${sok}) (Generative Support)`,
        severity: 'Harmonious Asset',
        diagnosis: `Good fortune, social synchronicity, and external momentum (${lungta}) naturally nurture and reinforce your core life vitality (${sok}). Fortunate allies consistently emerge in moments of need.`,
        somatic_impact: `Buoyant cardiovascular energy and optimistic spirit.`,
        remedy: `Share good fortune generously through acts of altruism to expand the virtuous cycle.`
      });
    }

    // Axis 4: La (Soul) & Sok (Life Continuum) Invariant
    tensions.push({
      axis: 'La (Soul) & Sok (Life Continuum)',
      relation: `${la} is the Innate Mother of ${sok} (Foundational Lineage Law)`,
      severity: 'Foundational Anchor',
      diagnosis: `In classical Sowa Rigpa, the soul (La) is inherently the generative Mother element of the life force (Sok). The subtle lunar nectar traveling through the 30-day body stations (bla-gnas) is the root nutrition of the heart's life channel (srog-rtsa). Guarding the La against fright, trauma, and exhaustion guarantees the longevity of Sok.`,
      somatic_impact: `Resilient heart-kidney axis (sNying-mKhal), deep emotional endurance, clear complexion (mdangs).`,
      remedy: `Protect the seasonal lunar points of the body on the calendar from surgery, injury, or bloodletting.`
    });

    return tensions;
  }

  function diagnoseSkeletalAndBones(natal) {
    const { lu, la, sok, wangtang } = natal;

    const densityMap = {
      Earth:
        'Dense, heavy, highly mineralized skeletal foundation (Earth Rus-pa). Exceptional structural endurance; guard against calcification, bone spurs, and stiff cold damp.',
      Metal:
        'Crisp, defined, structural skeletal frame (Metal Rus-pa). Strong boundary integrity and tensile strength; susceptible to brittleness, cracking joints, and dry cold constriction.',
      Water:
        'Deeply mineral-rich bone base nourished by abundant marrow fluid (Water Rus-pa). Resilient flexibility; sensitive to damp cold weather, barometric drops, and deep bone aching.',
      Wood: 'Sinewy, spring-like skeletal structure with strong ligamentous anchoring (Wood Rus-pa). Agile and responsive; prone to tendon tightness, joint stiffness under wind/stress, and crepitus.',
      Fire: 'Warm, metabolically active bone matrix (Fire Rus-pa). Lighter porous density with rapid remodeling; susceptible to inflammatory arthritis, burning sensations, and heat in the marrow.'
    };

    const jointMap = {
      Wood: 'Tendons, fascia, and ligaments (rGyus-pa) require continuous hydration; joints easily become dry or tight during emotional tension or Liver-wind rising.',
      Water:
        "Abundant synovial fluid (Bad-kan 'byor-byed); joint capsules are well-cushioned and supple; requires gentle heat to prevent sluggish dampness.",
      Fire: 'High metabolic warmth in joint capsules; prone to heat flare-ups or dryness if systemic hydration and electrolytes are low.',
      Earth:
        'Heavily cushioned, stable joint structures; excellent load-bearing capacity; prone to sluggish morning stiffness that eases with movement.',
      Metal:
        'Tight ligamentous binding; joints can experience dry clicking, reduced range of motion, and sensitivity to cold drafts.'
    };

    let marrowNotes;
    if (getRelationship(la, wangtang) === 'Enemy') {
      marrowNotes = `Clinical Alert: Career ambition and cognitive over-exertion (${wangtang}) directly drain the subtle kidney-marrow reserve (${la}). Chronic overworking depletes bone marrow (rKang-mar). Rest and deep nourishing broths are essential.`;
    } else {
      const m = {
        Water:
          'Naturally abundant marrow reserves and strong kidney ojas; guard against cold damp exhaustion.',
        Earth:
          'Stable and grounded marrow storage; provides unshakeable somatic stamina and physical immunity.',
        Metal:
          'Refined, crystalline marrow reserves; sensitive to nervous exhaustion and energetic pollution (grib).',
        Wood: 'Marrow essence actively feeds the nervous system and motor agility; requires regular restorative sleep.',
        Fire: 'Warm marrow activity; guard against systemic heat drying up deep regenerative fluids.'
      };
      marrowNotes = m[la] || 'Stable marrow reserves';
    }

    const constituents = [];
    if (sok === 'Fire' || wangtang === 'Fire')
      constituents.push('Blood (Khrag) and circulatory vessels (rTsa)');
    if (lu === 'Earth' || sok === 'Earth')
      constituents.push('Flesh and Muscle (Sha)');
    if (la === 'Water' || lu === 'Water')
      constituents.push('Bone Marrow (rKang) and Ojas (mDangs)');
    if (lu === 'Metal' || wangtang === 'Metal')
      constituents.push('Skin, Pores, and Body Hair (Pags-pa)');
    if (la === 'Wood' || sok === 'Wood')
      constituents.push('Tendons and Ligaments (rGyus-pa)');

    let clinicalNotes;
    if (lu === 'Earth' || lu === 'Water') {
      clinicalNotes =
        'Bones (Rus) are Earth-dense and Water-nourished. Guard against stiffness by avoiding cold, raw foods and drafty environments.';
    } else if (lu === 'Fire' || sok === 'Fire') {
      clinicalNotes =
        'Clear metabolic heat from the bone marrow with cooling herbs (saffron, sandalwood); avoid excess alcohol and pungent spices.';
    } else {
      clinicalNotes =
        'Protect bone joints and ligaments from dry wind (rLung) with warm sesame oil massage (Ku-nye) and bone broths.';
    }

    return {
      mineral_density: densityMap[lu] || 'Normal bone density',
      joint_lubrication: jointMap[la] || 'Fluid joint mobility',
      kidney_marrow_seat: marrowNotes,
      lus_zungs_vulnerabilities: constituents,
      sowa_rigpa_clinical_notes: clinicalNotes
    };
  }

  function analyzeTransitCollisions(natal, transit) {
    const natalIdx = ANIMALS.findIndex((a) =>
      natal.animal
        .toLowerCase()
        .includes(a.name.split('/')[0].trim().toLowerCase())
    );
    const transitIdx = ANIMALS.findIndex((a) =>
      transit.animal
        .toLowerCase()
        .includes(a.name.split('/')[0].trim().toLowerCase())
    );

    const signDiff = (transitIdx - natalIdx + 12) % 12;
    const isLoKak = signDiff === 0;
    const isDunZur = signDiff === 6;
    const isShiShe = signDiff === 3 || signDiff === 9;
    const isThunSum = signDiff === 4 || signDiff === 8;
    const isMewaGuMik = natal.mewaNumber === transit.mewaNumber;

    let transitLabel = 'Standard Transit';
    if (isLoKak) transitLabel = 'Lo-kak (Animal Return / 12-Year Cycle)';
    else if (isDunZur)
      transitLabel = `Dun-zur (7th Opposite Clash with ${transit.animal})`;
    else if (isShiShe)
      transitLabel = `Shi-she (Four Obstacles / Square Collision with ${transit.animal})`;
    else if (isThunSum)
      transitLabel = `Thun-sum (Harmonious Trine Alliance with ${transit.animal})`;

    let warning;
    if (isLoKak && isMewaGuMik) {
      warning =
        'MAJOR DOUBLE RETURN: Animal sign (Lo-kak) and Birth Mewa (Mewa Gu-mik) both return in the same year. Rare 36-year karmic watershed clearing old ledgers. Practice deep mindful pacing and spiritual retreat.';
    } else if (isDunZur && isMewaGuMik) {
      warning = `OPPOSITION RETURN: Direct animal opposition (Dun-zur vs ${transit.animal}) combined with 9-year karmic return. High volatility; avoid risky ventures, disputes, and radical life shifts.`;
    } else if (isLoKak) {
      warning =
        'Animal return year (Lo-kak). Practice caution, mindful pacing, and avoid hazardous travel.';
    } else if (isDunZur) {
      warning = `Direct opposite clash (Dun-zur) with ${transit.animal}. Guard against interpersonal conflict, litigation, and sudden disruptions.`;
    } else if (isMewaGuMik) {
      warning =
        'Karmic Mewa return (Mewa Gu-mik). Focus on spiritual purification and clearing ancestral debts.';
    } else if (isShiShe) {
      warning = `Obstacle transit (Shi-she square collision with ${transit.animal}). Guard against legal disputes, administrative hurdles, and misunderstandings.`;
    } else if (isThunSum) {
      warning = `Harmonious trine year (Thun-sum alliance with ${transit.animal}). Favorable for expansion, collaborative projects, and travel.`;
    } else {
      warning = 'Standard transit year with balanced cyclic currents.';
    }

    const pebbleMeanings = {
      Mother: {
        label: 'Three White Pebbles (OOO - Mother)',
        interpretation:
          'Supreme blessing; the transit element feeds and restores your force naturally.'
      },
      Friend: {
        label: 'Two White Pebbles (OO - Friend)',
        interpretation:
          'Positive prosperity; success achieved smoothly through personal effort.'
      },
      'Self (Same)': {
        label: 'White-Black Pebble (OX - Self)',
        interpretation:
          'Neutral / steady equilibrium; familiar territory with no sudden shocks.'
      },
      Child: {
        label: 'Two Black Pebbles (XX - Child)',
        interpretation:
          'Energy drainage; you are feeding the year. High creative expenditure.'
      },
      Enemy: {
        label: 'Three Black Pebbles (XXX - Enemy)',
        interpretation:
          'Direct friction; external environment attacks this force. Requires protection and caution.'
      }
    };

    const getPebbleInfo = (natalElem, transitElem) => {
      const rel = getRelationship(natalElem, transitElem);
      const p = pebbleMeanings[rel] || {
        label: 'Neutral',
        interpretation: 'Normal transit'
      };
      return {
        natal: natalElem,
        transit: transitElem,
        relation: rel,
        pebbles: p.label,
        interpretation: p.interpretation
      };
    };

    const pebbles = {
      sok: getPebbleInfo(natal.sok, transit.sok),
      lu: getPebbleInfo(natal.lu, transit.lu),
      wangtang: getPebbleInfo(natal.wangtang, transit.wangtang),
      lungta: getPebbleInfo(natal.lungta, transit.lungta),
      la: getPebbleInfo(natal.la, transit.la)
    };

    const afflictions = [];
    const forceNames = {
      sok: 'Life Force (Sok)',
      lu: 'Physical Body (Lü)',
      wangtang: 'Capacity / Power (Wangtang)',
      lungta: 'Fortune / Windhorse (Lungta)',
      la: 'Soul / Psychic Shield (La)'
    };

    for (const [key, p] of Object.entries(pebbles)) {
      if (p.relation === 'Enemy') {
        let danger, rimdro;
        if (key === 'wangtang') {
          danger =
            'External environment directly attacks your economic magnetism and career authority. Risk of financial friction or professional burnout.';
          rimdro =
            'Commission Yellow Jambhala wealth practices; avoid high-risk financial investments; wear mediating element cord.';
        } else if (key === 'sok') {
          danger =
            'Direct external threat to physical vitality and life channel. Vulnerable to sudden illness or vital shocks.';
          rimdro =
            'Perform Tsedrub (longevity practice), liberate captive animals (Tsethar), and avoid funeral ceremonies.';
        } else if (key === 'la') {
          danger =
            'Severe soul disturbance and emotional vulnerability. Risk of soul wandering (La-khyer), sleep disorders, and sudden panic.';
          rimdro =
            'Consecrate La-chings cord on ring finger; perform La-guk soul-retrieval ritual; avoid cutting hair or nails on La-wandering days.';
        } else if (key === 'lungta') {
          danger =
            'Sudden collapse of luck, scandals, loss of support, or travel accidents.';
          rimdro =
            'Hoist Lungta prayer flags on wood/horse days; perform Sang smoke offering at sunrise on high mountain ridges.';
        } else {
          danger =
            'Direct physical injury, surgery risk, or acute illness in the physical tissues.';
          rimdro =
            'Perform Medicine Buddha sadhana; abstain from invasive medical procedures during peak transit months unless urgent.';
        }
        afflictions.push({
          force: forceNames[key],
          natal_element: p.natal,
          transit_element: p.transit,
          severity: 'Direct Attack (Three Black Pebbles - XXX)',
          clinical_danger: danger,
          rimdro_antidote: rimdro
        });
      } else if (p.relation === 'Child') {
        afflictions.push({
          force: forceNames[key],
          natal_element: p.natal,
          transit_element: p.transit,
          severity: 'Energy Drainage (Two Black Pebbles - XX)',
          clinical_danger: `You are feeding the transit year force. High energy expenditure leading to fatigue in ${forceNames[key]}.`,
          rimdro_antidote: `Replenish the ${p.natal} element with rest, appropriate nutrition, and pacifying recitations.`
        });
      }
    }

    return {
      isLoKak,
      isDunZur,
      isShiShe,
      isThunSum,
      isMewaGuMik,
      transitLabel,
      warning,
      pebbles,
      afflictions
    };
  }

  function generatePrescriptions(natal, transit, transitAnalysis) {
    const { sok, lu, wangtang, lungta, la, mewa } = natal;

    const laCordColorMap = {
      Wood: 'Red consecrated wool cord (calling back vital fire warmth) or indigo silk thread',
      Fire: 'Green silk cord (Wood mother feeds Fire) or consecrated red wool cord',
      Earth: 'Red silk cord (Fire mother feeds Earth) or deep golden wool cord',
      Metal:
        'Golden yellow silk cord (Earth mother feeds Metal) or white consecrated wool cord',
      Water: 'White silk cord (Metal mother feeds Water) or dark blue wool cord'
    };

    const protectiveThreads = [
      {
        item: `La-chings Soul String (${laCordColorMap[la] || 'Red Wool String'})`,
        placement: 'Ring fingers (nameless finger / srin-lag) and big toes',
        purpose: `Anchors the subtle ${la} La in the ${ORGAN_MAP[la].solid}; seals the 30-day lunar energy gates against soul leakage (La-khyer) and nocturnal fright.`
      },
      {
        item: 'Five-Color Consecrated Cord (Srung-skud)',
        placement: 'Neck or left wrist (women: right wrist, men: left wrist)',
        purpose: `Harmonizes the five elemental lights (Space, Water, Earth, Fire, Wood) to actively shield against ${transit.year} transit collisions.`
      }
    ];

    const enemyAffliction = transitAnalysis.afflictions.find((a) =>
      a.severity.includes('XXX')
    );
    if (enemyAffliction) {
      protectiveThreads.push({
        item: `Transit Antidote Cord for ${enemyAffliction.force}`,
        placement: 'Right or left wrist according to gender',
        purpose: `Neutralizes transit ${enemyAffliction.transit_element} attack on natal ${enemyAffliction.natal_element}. ${enemyAffliction.rimdro_antidote}`
      });
    }

    const deityAmuletMap = {
      Wood: {
        deity: 'Noble Green Tara & Medicine Buddha (Bhaisajyaguru)',
        herbal_core:
          'Consecrated saffron (Kache Gurkum), nutmeg (Dzati - heart-wind balance), and sandalwood',
        func: 'Calms liver-wind, pacifies sudden obstacles, and protects vital continuity.'
      },
      Fire: {
        deity: 'Wrathful Hayagriva (Tamdrin) & Vajrapani',
        herbal_core:
          'Consecrated cloves (Li-shi), white sandalwood, and camphor',
        func: 'Subdues blood-heat, protects the heart center from spiritual shock (gdon), and clears fever.'
      },
      Earth: {
        deity: 'Yellow Jambhala & Ushnisha Vijaya (Namgyalma)',
        herbal_core:
          'Consecrated cardamom (Sugmel), saffron, and pure honey/ghee',
        func: 'Strengthens metabolic heat (Medrod), protects physical tissues, and stabilizes ground presence.'
      },
      Metal: {
        deity: 'Simhamukha (Lion-Faced Dakini) & White Tara',
        herbal_core:
          'Consecrated bamboo manna (Chugang), terminalia chebula (A-ru-ra), and white sandalwood',
        func: 'Protects the lungs and nervous boundaries, deflects harsh gossip and psychological attacks.'
      },
      Water: {
        deity: 'Buddha of Boundless Life (Amitayus / Tsepame)',
        herbal_core:
          'Consecrated A-ru-ra (King of Medicines), mineral shilajit (Brag-zhun), and long pepper (Pi-pi-ling)',
        func: 'Renews kidney marrow (rKang), anchors the soul against wandering, and extends vital longevity.'
      }
    };

    const targetElem = enemyAffliction ? enemyAffliction.natal_element : la;
    const amuletData = deityAmuletMap[targetElem] || deityAmuletMap.Wood;

    const talismanicSeals = [
      {
        talisman: 'Srid-pa-ho (Cosmic Sipaho Turtle)',
        backing: `Inscribe personal 5 forces (${sok} Sok · ${lu} Lü · ${wangtang} Wangtang · ${lungta} Lungta · ${la} La), natal Mewa (${mewa}), and the Sipaho root mantra (Om Ah Hum Hrih Om Padma Shri Mamani Hum Phet) on the reverse side.`,
        function:
          'Transforms birth chart from a passive vulnerability chart into an active directional and environmental shield.'
      },
      {
        talisman: `Empowered ${amuletData.deity} Amulet (Srung-khor)`,
        herbal_core: amuletData.herbal_core,
        function: amuletData.func
      }
    ];

    const dietAndBehavior = [];

    if (
      ORGAN_MAP[sok].nyepa.includes('rLung') ||
      ORGAN_MAP[la].nyepa.includes('rLung')
    ) {
      dietAndBehavior.push(
        'Prioritize warm, heavy, unctuous broths, aged ghee, boiled warm milk with nutmeg, and cooked root vegetables. Avoid raw cold salads, iced water, bitter foods, and prolonged fasting.'
      );
    } else if (
      ORGAN_MAP[sok].nyepa.includes('mKhris-pa') ||
      ORGAN_MAP[wangtang].nyepa.includes('mKhris-pa')
    ) {
      dietAndBehavior.push(
        'Prioritize cooling, hydrating foods: basmati rice, cucumber, pomegranate, coconut water, fresh ghee, and mint teas. Strictly avoid excess alcohol, pungent spices, deep-fried food, and sour fermented items.'
      );
    } else {
      dietAndBehavior.push(
        'Prioritize warm, dry, easily digestible dishes with warming spices: fresh ginger, black pepper, cinnamon, cardamom, and roasted barley. Avoid dairy, iced drinks, heavy sweets, and sedentary reclining after meals.'
      );
    }

    const envMap = {
      Wood: 'Spend structured quiet time in living forests and nature sanctuaries to replenish the Wood La.',
      Water:
        'Ensure deep hydration, warm foot soaks, and rest near clean flowing water to nourish the Water La.',
      Fire: 'Cultivate joyful warmth, creative community, and gentle early morning sunlight for the Fire La.',
      Earth:
        'Ground through physical contact with the earth, barefoot walking, and steady predictable routines.',
      Metal:
        'Breathe clean mountain air, practice pranayama, and maintain calm, orderly physical environments.'
    };
    dietAndBehavior.push(
      `Nourish and protect ${ORGAN_MAP[la].solid} (${la} La) and ${ORGAN_MAP[sok].solid} (${sok} Sok). ${envMap[la] || envMap.Wood}`
    );

    if (
      transitAnalysis.isLoKak ||
      transitAnalysis.isDunZur ||
      transitAnalysis.isMewaGuMik ||
      transitAnalysis.isShiShe
    ) {
      dietAndBehavior.push(
        `Transit Alert for ${transit.year}: ${transitAnalysis.warning}`
      );
    } else {
      dietAndBehavior.push(
        `Maintain regular seasonal rhythm; keep digestive heat (Medrod) steady with warm drinks throughout the day.`
      );
    }

    return {
      protective_threads: protectiveThreads,
      talismanic_seals: talismanicSeals,
      diet_and_behavior: dietAndBehavior
    };
  }

  function diagnoseTibetanChart(input) {
    let natal;
    if (
      typeof input === 'number' ||
      (input && (input.birthYear || input.year))
    ) {
      const yr =
        typeof input === 'number'
          ? input
          : parseInt(input.birthYear || input.year, 10);
      natal = calculate5Forces(yr);
    } else {
      natal = input;
    }

    const {
      year = 1990,
      sign = 'Metal Male Horse',
      animal = 'Horse',
      tibetanAnimal = 'Rta',
      gender = 'Male',
      mewaNumber = 1,
      mewa = '1 White',
      mewaDetails = MEWA_DATA[1],
      sok = 'Fire',
      lu = 'Earth',
      wangtang = 'Metal',
      lungta = 'Metal',
      la = 'Wood'
    } = natal;

    const currentYear =
      input && input.transitYear && typeof input.transitYear === 'number'
        ? input.transitYear
        : 2026;
    const transit = calculate5Forces(currentYear);

    const organs = {
      sok: {
        ...VITAL_FORCE_SEATS.sok,
        element: sok,
        anatomy: ORGAN_MAP[sok],
        archetype: VITAL_FORCE_ARCHETYPES.sok[sok]
      },
      lu: {
        ...VITAL_FORCE_SEATS.lu,
        element: lu,
        anatomy: ORGAN_MAP[lu],
        archetype: VITAL_FORCE_ARCHETYPES.lu[lu]
      },
      wangtang: {
        ...VITAL_FORCE_SEATS.wangtang,
        element: wangtang,
        anatomy: ORGAN_MAP[wangtang],
        archetype: VITAL_FORCE_ARCHETYPES.wangtang[wangtang]
      },
      lungta: {
        ...VITAL_FORCE_SEATS.lungta,
        element: lungta,
        anatomy: ORGAN_MAP[lungta],
        archetype: VITAL_FORCE_ARCHETYPES.lungta[lungta]
      },
      la: {
        ...VITAL_FORCE_SEATS.la,
        element: la,
        anatomy: ORGAN_MAP[la],
        archetype: VITAL_FORCE_ARCHETYPES.la[la]
      }
    };

    const internalTensions = analyzeInternalTensions(natal);
    const boneDiagnosis = diagnoseSkeletalAndBones(natal);
    const transitAnalysis = analyzeTransitCollisions(natal, transit);
    const prescriptions = generatePrescriptions(
      natal,
      transit,
      transitAnalysis
    );

    return {
      patient_summary: {
        birth_year: year,
        year_sign: sign,
        natal_mewa: mewa,
        mewa_karmic_gate: mewaDetails ? mewaDetails.gate : 'Unknown Gate',
        mewa_past_life_realm: mewaDetails ? mewaDetails.realm : 'Unknown Realm',
        mewa_nature: mewaDetails ? mewaDetails.nature : '',
        mewa_symbol: mewaDetails ? mewaDetails.symbol : '',
        core_constitution: `${sok} Sok · ${lu} Lü · ${wangtang} Wangtang · ${lungta} Lungta · ${la} La`
      },
      astrological_cycles: {
        transit_year: `${transit.year} (${transit.sign})`,
        transit_mewa: transit.mewa,
        transit_dynamic_label: transitAnalysis.transitLabel,
        is_lo_kak_return: transitAnalysis.isLoKak,
        is_dun_zur_opposition: transitAnalysis.isDunZur,
        is_shi_she_clash: transitAnalysis.isShiShe,
        is_thun_sum_trine: transitAnalysis.isThunSum,
        is_mewa_gu_mik_return: transitAnalysis.isMewaGuMik,
        karmic_reset_warning: transitAnalysis.warning
      },
      five_vital_forces_anatomy: organs,
      skeletal_and_bone_matrix: boneDiagnosis,
      internal_somatic_conflicts: internalTensions,
      transit_annual_collision: transitAnalysis.pebbles,
      transit_afflictions: transitAnalysis.afflictions,
      sowa_rigpa_prescriptions: prescriptions
    };
  }

  const api = {
    ELEMENT_CYCLE,
    MEWA_DATA,
    ANIMALS,
    LUNGTA_MAP,
    MOTHER_MAP,
    ORGAN_MAP,
    VITAL_FORCE_SEATS,
    VITAL_FORCE_ARCHETYPES,
    getMewaNumber,
    getWangtangToKeyRelation,
    calculate5Forces,
    getRelationship,
    diagnoseTibetanChart
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.TibetanDiagnosis = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
