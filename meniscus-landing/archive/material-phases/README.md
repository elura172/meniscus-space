# Material Phases Shader (Archived)

Extracted from Meniscus landing experiments.
Cycles through five material phases over 50 seconds:
1. **Blue analytic rounded nodules** (9 nearby 3D domes with specular lights and rims; bubbles/nodules)
2. **Green advected wind ribbons** (high-frequency stream bend and fine lines)
3. **Red vertically advected flame turbulence** (FBM heat core and tongues)
4. **Yellow procedural particulate layers** (near and far dust particles)
5. **White sharp silver reflection bands** (mirrored environment sheen)

Uniform branches evaluate only active materials to preserve performance budget (<=24fps, <=360k pixels).
