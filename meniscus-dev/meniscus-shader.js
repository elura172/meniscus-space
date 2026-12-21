// Meniscus Dev — Inverted obsidian optical-glass & dark oil-on-water surface.
// Golden-ratio (phi = 1.618034) harmonic proportions throughout:
// - High-precision FP guard + portrait-safe golden span normalization
// - Octave weights: phi^-1 (0.618) + phi^-2 (0.382) = 1.000
// - Live thin-film dispersion bench uniform (uDispersion)
// - Harmonic double-ring capillary echo (primary wave + phi^-1 trailing echo)
// - Anisotropic thin-film oil shear filaments + 8-bit obsidian anti-banding micro-dither.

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
uniform float uDispersion;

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

  // Measured optical breath cadence (period = 10 * PHI ~ 16.18s)
  float br = 0.5 + 0.5*sin(t * INV_PHI2);
  uv /= (0.988 + 0.017*br);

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

  // Inverted deep obsidian, nocturnal cobalt & midnight-glass palette
  const vec3 colorBase = vec3(0.036, 0.048, 0.072);
  const vec3 colorMid = vec3(0.076, 0.116, 0.190);
  const vec3 colorDeep = vec3(0.155, 0.285, 0.485);
  const vec3 colorSeam = vec3(0.050, 0.078, 0.118);
  const vec3 filmPhase = vec3(0.06, 0.34, 0.64);

  // Wave-refracted Golden-Section moonlight aperture at (61.8% x, 38.2% y from top)
  vec2 sunDelta = (gl_FragCoord.xy / uRes - vec2(INV_PHI)) + swWarp * (0.064 * uSwell);
  sunDelta.x *= uRes.x / max(uRes.y, 1.0);
  float sunPool = 1.0 / (1.0 + dot(sunDelta, sunDelta) * 12.0);

  // Reading-tide calm when a stage is open (uSwell -> 0.96)
  float stageCalm = clamp((PHI - uSwell) / (PHI - 0.96), 0.0, 1.0);
  float disp = clamp(uDispersion, 0.25, 1.85);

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
  float density = clamp((0.23 - 0.06 * stageCalm + 0.04 * sunPool) + (0.24 - 0.06 * stageCalm)*body + 0.14*seams, 0.0, 0.64);
  vec3 col = mix(colorBase, pigment, density);

  // Inverted luminous caustic hairline seams
  col += colorSeam * seams;

  // Translucent dark-water oil-on-water thin-film iridescence with analytical shear gradient
  vec2 pOil = pSw * 0.84 + vec2(-drift * INV_PHI, drift * INV_PHI2) + swWarp * 0.96;
  vec3 oilField = fbmGrad(pOil);
  float oilThickness = oilField.x;
  float oilShear = clamp(abs(dot(oilField.yz, vec2(0.055, -0.042))) * 7.8, 0.0, 1.0);
  float oilCurl = vnoise(pOil * PHI + vec2(sw * 1.45, -t * 0.024));

  // Optical path difference modulated by film shear, dispersion, viewing parallax, wake & ripple
  float opd = (oilThickness * 2.20 + oilCurl * 0.96 + oilShear * 0.42) * mix(0.76, 1.24, clamp((disp - 0.35) / 1.5, 0.0, 1.0))
            + (uv.x * 0.34 - uv.y * 0.24) - t * 0.036
            + wakeCrest * 0.74 * uTrailEnergy + rippleCrest * 0.92;

  // Jewel-toned spectral interference bands floating on dark glass (luminance-capped for effortless white-ink contrast)
  vec3 oilSpectrum = 0.5 + 0.5 * cos(6.28318 * (opd * mix(0.85, 1.15, clamp((uOptics.x - 0.6) * 0.5, 0.0, 1.0)) + vec3(0.05, 0.37, 0.70)));
  vec3 oilTint = mix(vec3(0.046, 0.066, 0.104), oilSpectrum * 0.60, 0.80);

  // Translucent slick veils concentrating along shear filaments, contour bands, aperture & outer grazing angle
  float edgeGrazing = smoothstep(0.16, 0.94, length(rawUV * vec2(0.9, 1.05)));
  float slickLobes = smoothstep(0.24, 0.76, oilThickness * 0.64 + oilCurl * 0.36);
  float slickContour = pow(max(0.0, 0.5 + 0.5 * sin(opd * 6.28318)), 2.5);
  float oilMask = clamp(
    slickLobes * (0.36 + 0.30 * slickContour + 0.18 * oilShear)
    + seams * 0.26
    + sunPool * 0.16
    + edgeGrazing * 0.12
    + wakeCrest * 0.40 * uTrailEnergy
    + rippleCrest * 0.48,
    0.0,
    0.84
  );

  // Calmer slick presence behind open reading stages so chalk ink stays effortlessly sharp
  float oilPresence = clamp(oilMask * (0.60 - 0.20 * stageCalm) * mix(0.42, 1.18, clamp(disp * 0.72, 0.0, 1.0)), 0.0, 0.74);
  col = mix(col, oilTint, oilPresence);

  // Specimen-coupled iridescent wave-comb glints
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (sw * PHI + pSw.x * 0.18 - t * 0.028 + filmPhase));
  col += film * ribbon * ribbonLight * 0.24 * clamp(uOptics.x, 0.4, 1.6) * uSwell * uOptics.y * mix(0.55, 1.25, clamp(disp * 0.68, 0.0, 1.0)) * (1.0 - 0.35 * stageCalm);

  // Subtle nocturnal aperture sheen & opalescent wake/ripple specular
  col += vec3(0.022, 0.036, 0.058) * sunPool * (0.42 + 0.58 * sw);
  float sunGlint = sunPool * seams * 0.16;
  float specular = clamp(wakeCrest * 0.22 * uTrailEnergy + rippleCrest * 0.30 + sunGlint, 0.0, 0.40);
  if(specular > 0.001){
    vec3 specTint = mix(vec3(0.70, 0.86, 0.99), oilSpectrum * 0.86, 0.46);
    col = mix(col, specTint, specular);
  }

  // Subtle optical breath & 8-bit anti-banding mineral dither
  col += (br - 0.5) * 0.011;
  col += (hash(gl_FragCoord.xy + fract(t) * 19.0) - 0.5) * 0.011;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
