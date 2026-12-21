// Meniscus Home — Living threshold surface bridging daylight oil-on-water (air.)
// and inverted obsidian oil-on-water (dev.) with a radial meniscus eclipse wave.
// Golden-ratio (phi = 1.618034) harmonic proportions, double-ring capillary echo & anisotropic thin-film shear.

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
uniform float uEclipse;
uniform vec2 uPortalOrigin;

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

  float br = 0.5 + 0.5*sin(t * INV_PHI2);
  uv /= (0.988 + 0.017*br);

  // Harmonic double-ring capillary droplet (primary wave + golden-ratio trailing echo)
  float rippleCrest = 0.0;
  float amp = abs(uRipple.w);
  if(amp > 0.002){
    vec2 dr = uv - uRipple.xy;
    float dist = length(dr);
    float delta = dist - uRipple.z;
    float ring = amp / (1.0 + delta * delta * 1200.0);
    float echoDelta = dist - uRipple.z * INV_PHI;
    float ringEcho = (amp * 0.36 * step(0.0, uRipple.w)) / (1.0 + echoDelta * echoDelta * 1680.0);
    float totalRing = ring + ringEcho;
    vec2 dir = dist > 0.0001 ? dr / dist : vec2(0.0);
    uv -= dir * (totalRing * 0.036 * sign(uRipple.w));
    rippleCrest = totalRing * (uRipple.w < 0.0 ? 0.54 : 1.0);
  }

  // 6-point phi-tapered cursor wake tracer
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

  const float cosA = 0.786151, sinA = 0.618034;
  vec2 rotUV = vec2(uv.x*cosA - uv.y*sinA, uv.x*sinA + uv.y*cosA);

  float drift = t * 0.027;
  vec2 pSwell = vec2(rotUV.x * 1.382 + drift * INV_PHI, rotUV.y * PHI - drift * INV_PHI2);
  vec2 swWarp = vec2(fbm(pSwell + t*0.028), fbm(pSwell.yx - t*0.019)) - 0.5;
  vec2 pSw = pSwell + swWarp * INV_PHI * uSwell * 1.72;
  float sw = fbm(pSw);

  float causticLines = pow(max(0.0, 1.0 - abs(vnoise(pSw * 2.618) * 2.0 - 1.0)), 3.3);

  // Radial obsidian eclipse blooming organically from the hovered dev doorway (skipped when uEclipse is 0)
  float eclipseMask = 0.0;
  float eclipseRim = 0.0;
  if(uEclipse > 0.0001){
    float portalDist = length(rawUV - uPortalOrigin + swWarp * 0.09);
    float waveFront = uEclipse * 2.85;
    eclipseMask = smoothstep(waveFront + 0.30, waveFront - 0.16, portalDist) * smoothstep(0.0, 0.14, uEclipse);
    eclipseRim = eclipseMask * (1.0 - eclipseMask) * 4.0;
  }

  // Air-wing warm pearlescent lift when hovering 01 / air
  float airBloom = clamp((1.0 - uOptics.x) * 2.6, 0.0, 1.0) * (1.0 - eclipseMask);

  vec2 sunDelta = (gl_FragCoord.xy / uRes - vec2(INV_PHI)) + swWarp * (0.064 * uSwell);
  sunDelta.x *= uRes.x / max(uRes.y, 1.0);
  float sunPool = 1.0 / (1.0 + dot(sunDelta, sunDelta) * 11.5);

  float body = smoothstep(0.20, 0.70, sw);
  float seams = clamp(causticLines * INV_PHI * uSwell * 0.84, 0.0, 1.0);

  // Anisotropic oil-on-water thin-film interference field (analytical gradient avoids redundant fbm pass)
  vec2 pOil = pSw * 0.84 + vec2(-drift * INV_PHI, drift * INV_PHI2) + swWarp * 0.94;
  vec3 oilField = fbmGrad(pOil);
  float oilThickness = oilField.x;
  float oilShear = clamp(abs(dot(oilField.yz, vec2(0.055, -0.042))) * 7.5, 0.0, 1.0);
  float oilCurl = vnoise(pOil * PHI + vec2(sw * 1.42, -t * 0.024));

  float opd = oilThickness * 2.18 + oilCurl * 0.94 + oilShear * 0.36
            + (uv.x * 0.34 - uv.y * 0.24) - t * 0.035
            + wakeCrest * 0.72 * uTrailEnergy + rippleCrest * 0.90 + eclipseRim * 0.45;
  vec3 oilSpectrum = 0.5 + 0.5 * cos(6.28318 * (opd + vec3(0.05, 0.37, 0.70)));

  // Grazing Fresnel distribution: serene readability center, richer iridescence toward aperture & outer flow
  float edgeGrazing = smoothstep(0.15, 0.92, length(rawUV * vec2(0.9, 1.05)));
  float slickLobes = smoothstep(0.24, 0.76, oilThickness * 0.64 + oilCurl * 0.36);
  float slickContour = pow(max(0.0, 0.5 + 0.5 * sin(opd * 6.28318)), 2.5);
  float oilMask = clamp(
    slickLobes * (0.34 + 0.28 * slickContour + 0.16 * oilShear)
    + seams * 0.24
    + sunPool * (0.15 + 0.08 * airBloom)
    + edgeGrazing * 0.12
    + wakeCrest * 0.38 * uTrailEnergy
    + rippleCrest * 0.46
    + eclipseRim * 0.48,
    0.0,
    0.84
  );

  vec3 col = vec3(0.0);
  vec3 lightOilTint = vec3(0.988, 0.992, 0.997);

  if(eclipseMask < 0.9999){
    // --- Daylight Surface (air. sister threshold) ---
    const vec3 lightDeep = vec3(0.11, 0.32, 0.62);
    const vec3 lightMid  = vec3(0.56, 0.71, 0.86);
    const vec3 lightBase = vec3(0.988, 0.992, 0.997);
    const vec3 lightSeam = vec3(0.034, 0.040, 0.052);

    vec3 lightPigment = mix(lightMid, lightDeep, body * INV_PHI + seams * INV_PHI2);
    float lightDensity = clamp((0.235 - 0.042 * sunPool - 0.025 * airBloom) + 0.205 * body + 0.125 * seams, 0.0, 0.62);
    vec3 colLight = mix(lightBase, lightPigment, lightDensity);
    colLight -= lightSeam * seams;
    lightOilTint = mix(lightBase, oilSpectrum, 0.72 + 0.08 * airBloom);
    colLight = mix(colLight, lightOilTint, oilMask * (0.48 + 0.10 * airBloom));
    colLight += vec3(0.016, 0.018, 0.020) * sunPool * (0.44 + 0.56 * sw);
    col = colLight;
  }

  if(eclipseMask > 0.0001){
    // --- Nocturnal Obsidian Surface (dev. eclipse mirror) ---
    const vec3 darkBase = vec3(0.036, 0.048, 0.072);
    const vec3 darkMid  = vec3(0.076, 0.116, 0.190);
    const vec3 darkDeep = vec3(0.155, 0.285, 0.485);
    const vec3 darkSeam = vec3(0.052, 0.080, 0.122);

    vec3 darkPigment = mix(darkMid, darkDeep, body * INV_PHI + seams * INV_PHI2);
    float darkDensity = clamp((0.23 + 0.04 * sunPool) + 0.22 * body + 0.14 * seams, 0.0, 0.62);
    vec3 colDark = mix(darkBase, darkPigment, darkDensity);
    colDark += darkSeam * seams;
    vec3 darkOilTint = mix(vec3(0.046, 0.066, 0.104), oilSpectrum * 0.62, 0.80);
    colDark = mix(colDark, darkOilTint, oilMask * 0.58);
    colDark += vec3(0.022, 0.036, 0.058) * sunPool * (0.42 + 0.58 * sw);

    col = eclipseMask >= 0.9999 ? colDark : mix(col, colDark, eclipseMask);
    col += oilSpectrum * eclipseRim * 0.16;
  }

  // Specular highlights along cursor wake, harmonic ripple & sunlit caustics
  float specular = clamp(wakeCrest * 0.18 * uTrailEnergy + rippleCrest * 0.26 + sunPool * seams * 0.16, 0.0, 0.36);
  if(specular > 0.001){
    vec3 specLight = mix(vec3(0.996, 0.998, 1.000), lightOilTint, 0.32);
    vec3 specDark  = mix(vec3(0.70, 0.86, 0.99), oilSpectrum * 0.86, 0.44);
    col = mix(col, mix(specLight, specDark, eclipseMask), specular);
  }

  col += (br - 0.5) * mix(0.015, 0.011, eclipseMask);

  // Anti-banding mineral micro-dither
  float dither = (hash(gl_FragCoord.xy + fract(t) * 17.0) - 0.5) * mix(0.005, 0.011, eclipseMask);
  col += dither;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
