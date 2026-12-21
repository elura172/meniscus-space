// Meniscus Air — Translucent daylight oil-on-water optical glass surface.
// Golden-ratio (phi = 1.618034) harmonic proportions throughout:
// - High-precision FP guard + portrait-safe golden span normalization
// - Live somatic breath coupling (uBreath: natural 16.18s tide <-> opt-in 4-2-6 pacer)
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

  // Measured optical breath cadence (16.18s) smoothly coupled to opt-in 4-2-6 breath pacer
  float ambientBr = 0.5 + 0.5*sin(t * INV_PHI2);
  float br = mix(ambientBr, clamp(uBreath.y, 0.0, 1.0), clamp(uBreath.x, 0.0, 1.0));
  uv /= (0.988 + (0.017 + 0.036 * uBreath.x) * br);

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
    uv -= wakeShift * (0.038 * uTrailEnergy);
  }

  // Rotate coordinates to Golden Angle complement (sin = INV_PHI = 0.618034)
  const float cosA = 0.786151, sinA = 0.618034;
  vec2 rotUV = vec2(uv.x*cosA - uv.y*sinA, uv.x*sinA + uv.y*cosA);

  float drift = t * 0.028;

  // Golden rectangle UV scale (1.382 : PHI) and drift vector (INV_PHI : -INV_PHI2)
  vec2 pSwell = vec2(rotUV.x * 1.382 + drift * INV_PHI, rotUV.y * PHI - drift * INV_PHI2);
  vec2 swWarp = vec2(fbm(pSwell + t*0.030), fbm(pSwell.yx - t*0.019)) - 0.5;
  vec2 pSw = pSwell + swWarp * INV_PHI * uSwell * 1.72;

  float sw = fbm(pSw);

  // Caustic ridge line at PHI^2 harmonic frequency (2.618)
  float causticLines = pow(max(0.0, 1.0 - abs(vnoise(pSw * 2.618) * 2.0 - 1.0)), 3.3);

  // Translucent mineral glass, Prussian cobalt & bright vellum palette
  const vec3 colorDeep = vec3(0.09, 0.28, 0.58);
  const vec3 colorMid = vec3(0.54, 0.67, 0.82);
  const vec3 colorLight = vec3(0.986, 0.990, 0.996);
  const vec3 colorSeam = vec3(0.038, 0.044, 0.056);
  const vec3 filmPhase = vec3(0.06, 0.34, 0.64);

  // Wave-refracted Golden-Section aperture at (61.8% x, 38.2% y from top)
  vec2 sunDelta = (gl_FragCoord.xy / uRes - vec2(INV_PHI)) + swWarp * (0.064 * uSwell);
  sunDelta.x *= uRes.x / max(uRes.y, 1.0);
  float sunPool = 1.0 / (1.0 + dot(sunDelta, sunDelta) * 12.0);

  // Reading-tide calm lift when a stage is open (uSwell -> 0.96)
  float stageCalm = clamp((PHI - uSwell) / (PHI - 0.96), 0.0, 1.0);

  float body = smoothstep(0.20, 0.70, sw);
  float seams = clamp(causticLines * INV_PHI * uSwell * (0.76 + 0.24 * uOptics.y), 0.0, 1.0);
  float ribbonPhase = pSw.y*23.0 + pSw.x*9.0 + sw*13.0 - drift;
  float rBase = max(0.0, 0.5+0.5*sin(ribbonPhase));
  float r2 = rBase * rBase;
  float r4 = r2 * r2;
  float r8 = r4 * r4;
  float ribbon = r8 * r8 * r4;
  float ribbonLight = smoothstep(0.382, 0.618, sw);

  vec3 pigment = mix(colorMid, colorDeep, body * INV_PHI + seams * INV_PHI2);
  float density = clamp((0.245 - 0.064 * stageCalm - 0.036 * sunPool) + (0.215 - 0.048 * stageCalm)*body + 0.13*seams, 0.0, 0.66);
  vec3 col = mix(colorLight, pigment, density);

  // Fine hairline seam refraction contrast
  col -= colorSeam * seams;

  // Translucent thin-film oil-on-water iridescence with analytical shear gradient
  vec2 pOil = pSw * 0.84 + vec2(-drift * INV_PHI, drift * INV_PHI2) + swWarp * 0.96;
  vec3 oilField = fbmGrad(pOil);
  float oilThickness = oilField.x;
  float oilShear = clamp(abs(dot(oilField.yz, vec2(0.055, -0.042))) * 7.2, 0.0, 1.0);
  float oilCurl = vnoise(pOil * PHI + vec2(sw * 1.45, -t * 0.024));

  // Optical path difference modulated by film shear, viewing parallax, breath, cursor wake & ripple
  float opd = oilThickness * 2.20 + oilCurl * 0.96 + oilShear * 0.34
            + (uv.x * 0.34 - uv.y * 0.24) - t * 0.036
            + uBreath.x * br * 0.24
            + wakeCrest * 0.72 * uTrailEnergy + rippleCrest * 0.90;

  // Pearlescent spectral interference bands (aqua -> emerald -> rose-amber -> iris-violet)
  vec3 oilSpectrum = 0.5 + 0.5 * cos(6.28318 * (opd * mix(0.85, 1.15, clamp((uOptics.x - 0.6) * 0.5, 0.0, 1.0)) + vec3(0.05, 0.37, 0.70)));
  vec3 oilTint = mix(colorLight, oilSpectrum, 0.74);

  // Translucent slick veils with grazing-angle perimeter poise
  float edgeGrazing = smoothstep(0.18, 0.94, length(rawUV * vec2(0.9, 1.05)));
  float slickLobes = smoothstep(0.24, 0.76, oilThickness * 0.64 + oilCurl * 0.36);
  float slickContour = pow(max(0.0, 0.5 + 0.5 * sin(opd * 6.28318)), 2.5);
  float oilMask = clamp(
    slickLobes * (0.35 + 0.28 * slickContour + 0.16 * oilShear)
    + seams * 0.25
    + sunPool * 0.16
    + edgeGrazing * 0.10
    + wakeCrest * 0.38 * uTrailEnergy
    + rippleCrest * 0.44,
    0.0,
    0.80
  );

  // Translucent oil-on-water blend (slightly calmer behind open reading stages)
  float oilPresence = oilMask * (0.58 - 0.18 * stageCalm);
  col = mix(col, oilTint, oilPresence);

  // Specimen-coupled thin-film dispersion glaze along harmonic wave ribbons
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (sw * PHI + pSw.x * 0.18 - t * 0.028 + filmPhase));
  col = mix(col, mix(colorLight, film, clamp(0.54 * uOptics.x, 0.0, 1.0)), ribbon * ribbonLight * 0.34 * uSwell * uOptics.y);

  // Soft luminous breath ring on the water when pacer is active
  if(uBreath.x > 0.01){
    float breathR = 0.14 + 0.17 * br;
    float bDelta = length(rawUV) - breathR;
    float bHalo = (0.28 * uBreath.x) / (1.0 + bDelta * bDelta * 360.0);
    col = mix(col, mix(vec3(0.996, 0.998, 1.0), oilTint, 0.42), bHalo);
  }

  // Crisp mineral daylight & opalescent specular along cursor wake and capillary drop
  col += vec3(0.012, 0.015, 0.020) * sunPool * (0.42 + 0.58 * sw);
  float sunGlint = sunPool * seams * 0.16;
  float specular = clamp(wakeCrest * 0.16 * uTrailEnergy + rippleCrest * 0.24 + sunGlint, 0.0, 0.36);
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
