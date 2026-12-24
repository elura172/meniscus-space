// Meniscus Air — Translucent daylight oil-on-water optical glass surface.
// Golden-ratio (phi = 1.618034) harmonic proportions throughout:
// - High-precision FP guard + portrait-safe golden span normalization
// - Live somatic breath coupling (uBreath: natural 16.18s tide <-> opt-in 4-2-6 pacer)
// - Three luminous session optical regimes (uRegime: vessel, resonance, warmth, viscosity)
// - Pitch-coupled acoustic cymatic standing waves & elemental thin-film tint (uCymatic, uToneTint)
// - Harmonic double-ring capillary echo (primary wave + phi^-1 trailing echo)
// - Anisotropic thin-film oil-on-water shear filaments + mineral micro-dither.

export const fragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uTrail[6];
uniform float uTrailEnergy;
uniform float uSwell;
uniform vec4 uRipple;
uniform vec2 uOptics;
uniform vec2 uBreath;
uniform vec4 uRegime;
uniform vec4 uCymatic;
uniform vec4 uToneTint;

const float PHI = 1.618034;
const float INV_PHI = 0.618034;
const float INV_PHI2 = 0.381966;

float hash(vec2 p){
  p = fract(p*vec2(123.34, 456.21));
  p += dot(p, p+45.32);
  return fract(p.x*p.y);
}

float vnoise(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i+vec2(1.0, 0.0));
  float c = hash(i+vec2(0.0, 1.0));
  float d = hash(i+vec2(1.0, 1.0));
  vec2 u = f*f*(3.0 - 2.0*f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec3 vnoiseGrad(vec2 p){
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i+vec2(1.0, 0.0));
  float c = hash(i+vec2(0.0, 1.0));
  float d = hash(i+vec2(1.0, 1.0));
  vec2 u = f*f*(3.0 - 2.0*f);
  vec2 du = 6.0*f*(1.0 - f);
  float ab = b - a;
  float ac = c - a;
  float abcd = a - b - c + d;
  float val = a + ab*u.x + ac*u.y + abcd*u.x*u.y;
  vec2 grad = du * vec2(ab + abcd*u.y, ac + abcd*u.x);
  return vec3(val, grad);
}

vec3 fbmGrad(vec2 p){
  vec3 g1 = vnoiseGrad(p);
  const float lac = PHI + INV_PHI2;
  vec3 g2 = vnoiseGrad(p * lac + vec2(PHI, INV_PHI));
  return vec3(
    g1.x * INV_PHI + g2.x * INV_PHI2,
    g1.yz * INV_PHI + g2.yz * (INV_PHI2 * lac)
  );
}

// Golden-partitioned 2-octave FBM: 0.618 + 0.382 = 1.0, lacunarity = PHI + INV_PHI2
float fbm(vec2 p){
  float s = vnoise(p) * INV_PHI;
  p = p * (PHI + INV_PHI2) + vec2(PHI, INV_PHI);
  s += vnoise(p) * INV_PHI2;
  return s;
}

void main(){
  float span = mix(uRes.y, min(uRes.x, uRes.y), INV_PHI);
  vec2 uv = (gl_FragCoord.xy - 0.5*uRes) / span;
  vec2 rawUV = uv;
  float t = uTime;

  // Session optical regime weights: x = Laminar Vessel, y = Acoustic Cymatics, z = Hor-me Warmth, w = Viscosity damping
  float rVessel = clamp(uRegime.x, 0.0, 1.0);
  float rResonance = clamp(uRegime.y, 0.0, 1.0);
  float rWarmth = clamp(uRegime.z, 0.0, 1.0);
  float rVisc = clamp(uRegime.w, 0.0, 1.0);

  // Measured optical breath cadence (16.18s) smoothly coupled to opt-in 4-2-6 breath pacer
  float ambientBr = 0.5 + 0.5*sin(t * INV_PHI2);
  float br = mix(ambientBr, clamp(uBreath.y, 0.0, 1.0), clamp(uBreath.x, 0.0, 1.0));
  uv /= (0.988 + (0.017 + 0.036 * uBreath.x + 0.009 * rVessel) * br);

  // Harmonic double-ring signed Lorentzian droplet (concave tension hold vs outward wave + phi^-1 echo)
  float rippleCrest = 0.0;
  float amp = abs(uRipple.w);
  if(amp > 0.002){
    vec2 dr = uv - uRipple.xy;
    float dist = length(dr);
    float delta = dist - uRipple.z;
    float ring = amp / (1.0 + delta * delta * 1240.0);
    float echoDelta = dist - uRipple.z * INV_PHI;
    float ringEcho = (amp * 0.38 * step(0.0, uRipple.w)) / (1.0 + echoDelta * echoDelta * 1720.0);
    float totalRing = ring + ringEcho;
    vec2 dir = dist > 0.0001 ? dr / dist : vec2(0.0);
    uv -= dir * (totalRing * 0.036 * sign(uRipple.w));
    rippleCrest = totalRing * (uRipple.w < 0.0 ? 0.54 : 1.0);
  }

  // Pitch-coupled acoustic cymatic standing waves (5 vocal tones + subtle ambient resonance lattice)
  float cymaticCrest = 0.0;
  float cymAmp = clamp(uCymatic.w, 0.0, 1.0);
  if(cymAmp > 0.002){
    vec2 dc = uv - uCymatic.xy;
    float cDist = length(dc);
    float cFreq = max(14.0, uCymatic.z);
    float cDecay = exp(-cDist * 1.85);
    float radialWave = sin(cDist * cFreq - t * 3.1);
    float harmonicNode = cos(cDist * (cFreq * INV_PHI) + t * 1.45);
    float cymPattern = (0.64 * radialWave + 0.36 * harmonicNode) * cDecay * cymAmp;
    vec2 cDir = cDist > 0.0001 ? dc / cDist : vec2(0.0);
    uv -= cDir * (cymPattern * 0.0145);
    cymaticCrest = clamp((0.5 + 0.5 * radialWave) * (0.55 + 0.45 * abs(harmonicNode)) * cDecay * cymAmp, 0.0, 1.0);
  }

  // 6-point cursor wake tracer: phi-tapered refractive displacement + luminous crest
  float wakeCrest = 0.0;
  if(uTrailEnergy > 0.004){
    vec2 wakeShift = vec2(0.0);
    float taper = 1.0;
    for(int i=0; i<6; i++){
      vec2 d = uv - uTrail[i];
      float d2 = dot(d, d);
      float w = taper / (d2 * 60.0 + 1.0);
      wakeShift += d * w;
      wakeCrest += w * w * taper;
      taper *= 0.78615;
    }
    uv -= wakeShift * (0.038 * uTrailEnergy * (1.0 - 0.18 * rVisc));
  }

  // Rotate coordinates to Golden Angle complement (sin = INV_PHI = 0.618034)
  const float cosA = 0.786151, sinA = 0.618034;
  vec2 rotUV = vec2(uv.x*cosA - uv.y*sinA, uv.x*sinA + uv.y*cosA);

  // Subtle laminar calm / viscous poise without phase discontinuities
  float drift = t * 0.028;

  // Golden rectangle UV scale (1.382 : PHI) and drift vector (INV_PHI : -INV_PHI2)
  vec2 pSwell = vec2(rotUV.x * 1.382 + drift * INV_PHI, rotUV.y * PHI - drift * INV_PHI2);
  vec2 swWarp = vec2(fbm(pSwell + t*0.030), fbm(pSwell.yx - t*0.019)) - 0.5;
  float warpDamp = 1.0 - 0.14 * rVessel - 0.24 * rWarmth + 0.06 * rResonance;
  vec2 pSw = pSwell + swWarp * INV_PHI * uSwell * 1.72 * warpDamp;

  float sw = fbm(pSw);

  // Caustic ridge line at PHI^2 harmonic frequency (2.618)
  float causticLines = pow(max(0.0, 1.0 - abs(vnoise(pSw * 2.618) * 2.0 - 1.0)), mix(3.3, 2.75, rWarmth));

  // Translucent mineral glass, Prussian cobalt & bright vellum palette
  const vec3 colorDeep = vec3(0.09, 0.28, 0.58);
  const vec3 colorMid = vec3(0.54, 0.67, 0.82);
  const vec3 colorLight = vec3(0.986, 0.990, 0.996);
  const vec3 colorSeam = vec3(0.038, 0.044, 0.056);
  const vec3 filmPhase = vec3(0.06, 0.34, 0.64);

  // Regime-tuned mineral pigment accents (strictly luminous vellum envelope)
  const vec3 vesselMid = vec3(0.49, 0.71, 0.72);
  const vec3 vesselDeep = vec3(0.10, 0.37, 0.44);
  const vec3 warmthMid = vec3(0.76, 0.71, 0.64);
  const vec3 warmthDeep = vec3(0.44, 0.33, 0.24);
  const vec3 resonanceMid = vec3(0.54, 0.66, 0.88);

  vec3 activeMid = mix(colorMid, vesselMid, rVessel * 0.46);
  activeMid = mix(activeMid, resonanceMid, rResonance * 0.36);
  activeMid = mix(activeMid, warmthMid, rWarmth * 0.52);

  vec3 activeDeep = mix(colorDeep, vesselDeep, rVessel * 0.44);
  activeDeep = mix(activeDeep, warmthDeep, rWarmth * 0.40);

  // Wave-refracted Golden-Section aperture at (61.8% x, 38.2% y from top)
  vec2 sunDelta = (gl_FragCoord.xy / uRes - vec2(INV_PHI)) + swWarp * (0.064 * uSwell * warpDamp);
  sunDelta.x *= uRes.x / max(uRes.y, 1.0);
  float sunRadius = length(sunDelta);
  float sunSpread = mix(12.0, 7.8, rWarmth);
  float sunPool = 1.0 / (1.0 + dot(sunDelta, sunDelta) * sunSpread);

  // Subtle laminar vessel concentric poise & acoustic resonance shimmer around golden aperture
  float vesselPoise = rVessel * exp(-sunRadius * 2.2) * (0.5 + 0.5 * cos(sunRadius * 14.0 - br * 1.4));
  float resLattice = rResonance * exp(-sunRadius * 1.95) * pow(max(0.0, 0.5 + 0.5 * cos(sunRadius * 28.0 - t * 1.35 + sw * 2.4)), 2.2);

  // Reading-tide calm lift when a stage is open (uSwell -> 0.96)
  float stageCalm = clamp((PHI - uSwell) / (PHI - 0.96), 0.0, 1.0);

  float body = smoothstep(0.20, 0.70, sw);
  float seamDamp = 1.0 - 0.28 * rWarmth - 0.12 * rVessel + 0.12 * rResonance;
  float seams = clamp(causticLines * INV_PHI * uSwell * (0.76 + 0.24 * uOptics.y) * seamDamp, 0.0, 1.0);
  float ribbonPhase = pSw.y*23.0 + pSw.x*9.0 + sw*13.0 - drift;
  float rBase = max(0.0, 0.5+0.5*sin(ribbonPhase));
  float r2 = rBase * rBase;
  float r4 = r2 * r2;
  float r8 = r4 * r4;
  float ribbon = r8 * r8 * r4;
  float ribbonLight = smoothstep(0.382, 0.618, sw);

  vec3 pigment = mix(activeMid, activeDeep, body * INV_PHI + seams * INV_PHI2);
  float density = clamp((0.245 - 0.064 * stageCalm - 0.036 * sunPool - 0.018 * rWarmth) + (0.215 - 0.048 * stageCalm)*body + 0.13*seams, 0.0, 0.64);
  vec3 col = mix(colorLight, pigment, density);

  // Fine hairline seam refraction contrast
  col -= colorSeam * seams * (1.0 - 0.24 * rWarmth);

  // Translucent thin-film oil-on-water iridescence with analytical shear gradient
  vec2 pOil = pSw * mix(0.84, 0.68, rWarmth) + vec2(-drift * INV_PHI, drift * INV_PHI2) + swWarp * (0.96 * warpDamp);
  vec3 oilField = fbmGrad(pOil);
  float oilThickness = oilField.x;
  float oilShear = clamp(abs(dot(oilField.yz, vec2(0.055, -0.042))) * 7.2, 0.0, 1.0);
  float oilCurl = vnoise(pOil * PHI + vec2(sw * 1.45, -t * 0.024));

  // Optical path difference modulated by film shear, viewing parallax, breath, cymatics, cursor wake & ripple
  float opd = oilThickness * 2.20 + oilCurl * 0.96 + oilShear * 0.34
            + (uv.x * 0.34 - uv.y * 0.24) - t * 0.036
            + uBreath.x * br * 0.24
            + wakeCrest * 0.72 * uTrailEnergy + rippleCrest * 0.90
            + cymaticCrest * 0.68 + resLattice * 0.32;

  // Pearlescent spectral interference bands shifted delicately by active optical regime
  vec3 regimePhase = vec3(0.05, 0.37, 0.70)
                   + vec3(0.14, 0.04, -0.08) * rVessel
                   + vec3(-0.06, 0.08, 0.14) * rResonance
                   + vec3(-0.08, -0.18, -0.30) * rWarmth;
  vec3 oilSpectrum = 0.5 + 0.5 * cos(6.28318 * (opd * mix(0.85, 1.15, clamp((uOptics.x - 0.6) * 0.5, 0.0, 1.0)) + regimePhase));
  vec3 oilTint = mix(colorLight, oilSpectrum, 0.74);

  // Soft elemental & session thin-film chromatic bias (keeps luminance strictly light mineral vellum)
  oilTint = mix(oilTint, vec3(0.76, 0.91, 0.87), rVessel * 0.30);
  oilTint = mix(oilTint, vec3(0.97, 0.88, 0.72), rWarmth * 0.48);
  float toneStr = clamp(uToneTint.w, 0.0, 1.0);
  if(toneStr > 0.002){
    vec3 toneFilm = mix(colorLight, uToneTint.rgb, 0.62);
    oilTint = mix(oilTint, toneFilm, toneStr * 0.58);
  }

  // Translucent slick veils with grazing-angle perimeter poise
  float edgeGrazing = smoothstep(0.18, 0.94, length(rawUV * vec2(0.9, 1.05)));
  float slickLobes = smoothstep(0.24, 0.76, oilThickness * 0.64 + oilCurl * 0.36);
  float slickContour = pow(max(0.0, 0.5 + 0.5 * sin(opd * 6.28318)), 2.5);
  float oilMask = clamp(
    slickLobes * (0.35 + 0.28 * slickContour + 0.16 * oilShear + 0.12 * rWarmth)
    + seams * 0.25
    + sunPool * (0.16 + 0.18 * rWarmth)
    + edgeGrazing * 0.10
    + wakeCrest * 0.38 * uTrailEnergy
    + rippleCrest * 0.44
    + cymaticCrest * 0.50
    + resLattice * 0.24
    + vesselPoise * 0.14,
    0.0,
    0.82
  );

  // Translucent oil-on-water blend (slightly calmer behind open reading stages)
  float oilPresence = oilMask * (0.58 - 0.18 * stageCalm + 0.08 * toneStr + 0.06 * rWarmth);
  col = mix(col, oilTint, clamp(oilPresence, 0.0, 0.76));

  // Specimen-coupled thin-film dispersion glaze along harmonic wave ribbons
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (sw * PHI + pSw.x * 0.18 - t * 0.028 + filmPhase + regimePhase * 0.25));
  col = mix(col, mix(colorLight, film, clamp(0.54 * uOptics.x, 0.0, 1.0)), ribbon * ribbonLight * (0.34 + 0.10 * rResonance) * uSwell * uOptics.y);

  // Warm honey-amber Hor-me aperture & celadon vessel buoyancy lift (pure daylight veil)
  if(rWarmth > 0.002){
    vec3 amberVellum = vec3(0.992, 0.952, 0.875);
    col = mix(col, amberVellum, sunPool * rWarmth * (0.42 - 0.12 * stageCalm));
  }
  if(rVessel > 0.002){
    vec3 celadonVellum = vec3(0.925, 0.976, 0.968);
    col = mix(col, celadonVellum, vesselPoise * (0.28 - 0.08 * stageCalm));
  }

  // Luminous harmonic standing-wave crests for active vocal tones & resonance regime
  float acousticLift = clamp(cymaticCrest * 0.34 + resLattice * 0.18, 0.0, 0.42);
  if(acousticLift > 0.002){
    vec3 cymColor = toneStr > 0.002 ? mix(vec3(0.994, 0.997, 1.0), uToneTint.rgb, 0.32) : mix(vec3(0.995, 0.998, 1.0), oilTint, 0.44);
    col = mix(col, cymColor, acousticLift);
  }

  // Soft luminous breath ring on the water when pacer is active
  if(uBreath.x > 0.01){
    float breathR = 0.14 + 0.17 * br;
    float bDelta = length(rawUV) - breathR;
    float bHalo = (0.28 * uBreath.x) / (1.0 + bDelta * bDelta * 360.0);
    col = mix(col, mix(vec3(0.996, 0.998, 1.0), oilTint, 0.42), bHalo);
  }

  // Crisp mineral daylight & opalescent specular along cursor wake, capillary drop, and cymatics
  vec3 sunTint = mix(vec3(0.012, 0.015, 0.020), vec3(0.022, 0.016, 0.006), rWarmth);
  col += sunTint * sunPool * (0.42 + 0.58 * sw);
  float sunGlint = sunPool * seams * 0.16;
  float specular = clamp(wakeCrest * 0.16 * uTrailEnergy + rippleCrest * 0.24 + cymaticCrest * 0.18 + sunGlint, 0.0, 0.38);
  if(specular > 0.001){
    vec3 specTint = mix(vec3(0.996, 0.998, 1.000), oilTint, 0.34);
    col = mix(col, specTint, specular);
  }

  // Subtle optical breath & fine mineral dither
  col += (br - 0.5) * (0.016 + 0.014 * uBreath.x);
  col += (hash(gl_FragCoord.xy + fract(t) * 13.0) - 0.5) * 0.005;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
