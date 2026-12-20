// Adapted from Desktop/field-guide.html, Meniscus. Three noise octaves instead of five.
export const fragment = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uMouse;
uniform vec3 uRipples[4];
uniform float uDispersion;
uniform float uSwell;
uniform float uTouch;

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

float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for(int i=0; i<3; i++){
    s += vnoise(p)*a;
    p = p*2.04 + vec2(2.3, 1.9);
    a *= 0.5;
  }
  return s;
}

// Five ten-second phases, smoothly returning from crystal white to blue.
vec3 spectrum(float phase){
  float stage = mod(phase, 5.0);
  float blend = smoothstep(0.18, 0.90, fract(stage));
  vec3 blue = vec3(0.08, 0.40, 0.95);
  vec3 green = vec3(0.06, 0.70, 0.38);
  vec3 red = vec3(0.95, 0.17, 0.20);
  vec3 yellow = vec3(1.0, 0.79, 0.10);
  vec3 crystal = vec3(0.88, 0.94, 1.0);
  if(stage < 1.0) return mix(blue, green, blend);
  if(stage < 2.0) return mix(green, red, blend);
  if(stage < 3.0) return mix(red, yellow, blend);
  if(stage < 4.0) return mix(yellow, crystal, blend);
  return mix(crystal, blue, blend);
}

// Material weights share the palette timing, including white-to-blue wrap.
float materialWeight(float id, float stage){
  float current = floor(stage);
  float next = mod(current + 1.0, 5.0);
  float blend = smoothstep(0.18, 0.90, fract(stage));
  return (1.0-step(0.5,abs(current-id)))*(1.0-blend)
       + (1.0-step(0.5,abs(next-id)))*blend;
}

vec3 blueNodules(vec2 uv, vec2 warp, float t, vec3 base){
  vec2 q = uv*3.7 + warp*0.40 + vec2(t*0.015, -t*0.009);
  vec2 cell = floor(q);
  vec2 local = fract(q);
  float nearest = 10.0;
  vec2 sphere = vec2(0.0);
  // Nine nearby analytic domes; no particles, meshes, or extra draw calls.
  for(int y=-1;y<=1;y++){
    for(int x=-1;x<=1;x++){
      vec2 offset = vec2(float(x),float(y));
      vec2 id = cell+offset;
      vec2 center = vec2(hash(id),hash(id+71.0))*0.48+0.26;
      vec2 delta = local-offset-center;
      float radius = 0.34+hash(id+23.0)*0.14;
      float d = length(delta)/radius;
      if(d<nearest){nearest=d;sphere=delta/radius;}
    }
  }
  float inside = 1.0-smoothstep(0.80,1.12,nearest);
  vec3 normal = normalize(vec3(sphere,sqrt(max(0.04,1.0-dot(sphere,sphere)))));
  float light = max(dot(normal,normalize(vec3(-0.55,0.65,0.8))),0.0);
  float specular = pow(max(dot(normal,normalize(vec3(-0.30,0.38,1.0))),0.0),24.0);
  vec3 dome = mix(vec3(0.38,0.59,0.87),vec3(0.69,0.85,1.0),light);
  dome += specular*vec3(0.27,0.25,0.20);
  float rim = exp(-abs(nearest-0.94)*24.0);
  return mix(base,dome,inside*0.76)+rim*vec3(0.025,0.05,0.07);
}

vec3 greenWind(vec2 uv, float sw, float t, vec3 base){
  vec2 windUV = vec2(uv.x*1.8-t*0.14,uv.y*3.2);
  float bend = vnoise(windUV)*1.2 + sin(uv.x*2.4-t*0.32)*0.30;
  float stream = uv.y*48.0 + bend*10.0 + sw*3.0 - t*0.65;
  float longLines = pow(0.5+0.5*sin(stream),12.0);
  float fineLines = pow(0.5+0.5*sin(stream*1.91+uv.x*2.0-t*0.4),20.0);
  float gust = 0.5+0.5*sin(uv.x*3.0+uv.y-t*0.5);
  vec3 air = mix(base,vec3(0.40,0.82,0.58),0.20+gust*0.12);
  air = mix(air,vec3(0.89,1.0,0.90),longLines*(0.14+0.23*gust));
  return air + fineLines*vec3(0.045,0.065,0.035);
}

vec3 redFire(vec2 uv, float t, vec3 base){
  // Stretch turbulence vertically and advect upward; moving tips stay coherent.
  vec2 fireUV = vec2(uv.x*4.3,uv.y*1.7-t*0.21);
  float turbulence = fbm(fireUV);
  float flamePhase = uv.x*22.0 + turbulence*13.0
                   + sin(uv.y*3.5-t*0.8)*1.4;
  float tongues = pow(0.5+0.5*sin(flamePhase),3.0);
  float heat = tongues*smoothstep(0.20,0.72,turbulence);
  float core = pow(heat,2.0);
  vec3 fire = mix(base,vec3(0.98,0.38,0.29),0.46);
  fire = mix(fire,vec3(1.0,0.69,0.30),heat*0.82);
  return mix(fire,vec3(1.0,0.96,0.74),core*0.88);
}

float dust(vec2 uv,float scale,float seed,float t){
  vec2 q = uv*scale+vec2(t*0.19,-t*0.32)+seed;
  vec2 id = floor(q);
  float random = hash(id+seed);
  vec2 center = vec2(hash(id+17.0),hash(id+43.0))*0.6+0.2;
  float d = length(fract(q)-center);
  float radius = mix(0.035,0.085,random);
  float aa = scale/uRes.y;
  float dotShape = 1.0-smoothstep(radius,radius+aa,d);
  return dotShape*step(0.48,random)*(0.65+0.35*sin(t*0.7+random*20.0));
}

vec3 yellowDust(vec2 uv,float t,vec3 base){
  float nearDust = dust(uv,42.0,3.7,t);
  float farDust = dust(uv,77.0,29.2,t*0.6);
  vec3 gold = mix(base,vec3(1.0,0.88,0.40),0.16);
  gold -= nearDust*vec3(0.24,0.19,0.06);
  return mix(gold,vec3(1.0,1.0,0.91),farDust*0.85);
}

vec3 whiteMirror(vec2 uv,float sw,float seams,float t){
  // Distorted environment bands simulate polished reflection on the same fluid.
  float reflection = uv.y*1.8+uv.x*0.35+sw*1.3+sin(uv.x*2.6+t*0.10)*0.17;
  float band = 0.5+0.5*sin(reflection*9.0-t*0.18);
  float silver = smoothstep(0.35,0.62,band);
  vec3 mirror = mix(vec3(0.53,0.61,0.69),vec3(0.97,0.985,1.0),silver);
  float edge = exp(-abs(band-0.60)*90.0);
  float broadSheen = pow(0.5+0.5*sin(reflection*4.7+t*0.13),16.0);
  mirror = mix(mirror,vec3(1.0),edge*0.82+broadSheen*0.30);
  return mirror-seams*vec3(0.028,0.025,0.017);
}

void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5*uRes)/uRes.y;
  float t = uTime;

  // I. RESONANCE & V. BREATH: Master cadence (~15s)
  float br = 0.5 + 0.5*sin(t * 0.42);
  // Clicks displace the glass itself; four recent impulses can overlap.
  vec2 rippleWarp = vec2(0.0);
  for(int i=0; i<4; i++){
    float age = t-uRipples[i].z;
    if(age >= 0.0 && age < 5.0){
      vec2 delta = uv-uRipples[i].xy;
      float distanceFromClick = length(delta);
      float front = distanceFromClick-age*0.24;
      float envelope = exp(-front*front/0.012)*exp(-age*0.85)
                     *smoothstep(0.0,0.12,age)*(1.0-smoothstep(4.0,5.0,age));
      rippleWarp += delta/max(distanceFromClick,0.001)
                  *sin(front*48.0)*envelope*0.045;
    }
  }
  uv += rippleWarp;
  uv /= (0.985 + 0.022*br);

  // Optional observer touch deflection
  vec2 mouseUV = uMouse;
  float dMouse = length(uv - mouseUV);
  float mouseActive = (1.0-smoothstep(0.0, 2.0, length(mouseUV))) * uTouch;
  if(mouseActive > 0.001){
    vec2 mouseWarp = normalize(uv - mouseUV + vec2(0.0001)) * (0.05 / (dMouse*dMouse*18.0 + 0.35)) * mouseActive;
    uv -= mouseWarp;
  }

  // Rotate coordinates to diagonal wave frame (~37 degrees)
  float cosA = 0.798, sinA = 0.602;
  vec2 rotUV = vec2(uv.x*cosA - uv.y*sinA, uv.x*sinA + uv.y*cosA);
  float u = rotUV.x;
  float v = rotUV.y;

  float drift = t * 0.032;

  // Continuous oceanic glass with sky-blue caustic folds.
  vec2 pSwell = vec2(u*1.45 + drift*0.65, v*1.75 - drift*0.45);
  vec2 swWarp = vec2(fbm(pSwell + t*0.04), fbm(pSwell.yx - t*0.03)) - 0.5;
  vec2 pSw = pSwell + swWarp * 1.2 * uSwell;

  float sw = fbm(pSw);
  // Sharp caustic ridge lines in the upper swell (image 92)
  float causticLines = pow(1.0 - abs(vnoise(pSw*2.4) * 2.0 - 1.0), 3.0);
  float causticLines2 = pow(1.0 - abs(vnoise(pSw*4.2 + 3.7) * 2.0 - 1.0), 4.0);

  vec3 pigment = spectrum(max(t - 12.0, 0.0) / 10.0);
  vec3 crystalWhite = vec3(0.985, 0.995, 1.0);

  // Inverted relief: luminous body, denser colored seams in the glass.
  float body = smoothstep(0.18, 0.70, sw);
  float seams = clamp((causticLines*0.45 + causticLines2*0.30)*uSwell, 0.0, 1.0);
  float ribbonPhase = pSw.y*19.0 + pSw.x*6.0 + sw*15.0 - drift;
  float ribbon = pow(0.5+0.5*sin(ribbonPhase), 18.0);
  float ribbonLight = smoothstep(0.32, 0.68, sw);
  float density = clamp(0.34 + 0.25*body + 0.15*seams, 0.0, 0.78);
  vec3 col = mix(crystalWhite, pigment, density);

  // Cool refraction remains visible through the crystal-white phase.
  col -= vec3(0.075, 0.055, 0.025)*seams;
  vec3 film = 0.5+0.5*cos(6.28318*(sw*1.7+pSw.x*0.12-t*0.018
                         +vec3(0.02,0.32,0.64)));
  col = mix(col, mix(crystalWhite, film, 0.12*uDispersion),
            ribbon*ribbonLight*0.20*uSwell);
  float stage = mod(max(t-12.0,0.0)/10.0,5.0);
  float blueWeight = materialWeight(0.0,stage);
  float greenWeight = materialWeight(1.0,stage);
  float redWeight = materialWeight(2.0,stage);
  float yellowWeight = materialWeight(3.0,stage);
  float whiteWeight = materialWeight(4.0,stage);
  vec3 material = vec3(0.0);
  // Uniform phase branches: evaluate only the one or two visible materials.
  if(blueWeight>0.0) material += blueWeight*blueNodules(uv,swWarp,t,col);
  if(greenWeight>0.0) material += greenWeight*greenWind(uv,sw,t,col);
  if(redWeight>0.0) material += redWeight*redFire(uv,t,col);
  if(yellowWeight>0.0) material += yellowWeight*yellowDust(uv,t,col);
  if(whiteWeight>0.0) material += whiteWeight*whiteMirror(uv,sw,seams,t);
  col = material;
  col += (br-0.5)*0.025;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
