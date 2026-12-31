#version 460
#extension GL_EXT_nonuniform_qualifier : enable
#extension GL_EXT_ray_query : enable

// Step 9/12 (GPU-driven entities): fragment shader for GPU-driven decorative
// entities. Implements RT LOD: full ray-traced shadows for the top-N visible
// entities by screen-space area (or above a pixels^2 threshold), dome+ambient
// fallback for the rest and for decimated pixels.
// Per-entity data arrives from entity.mesh as per-vertex outputs.

layout(location = 0) flat in vec4 fragTint;
layout(location = 1) in vec2 fragTexCoord;
layout(location = 2) in vec2 fragLocalPos;
layout(location = 3) in vec2 fragWorldPos;
layout(location = 4) flat in uint fragTextureIndex;
layout(location = 5) flat in float fragRot;
layout(location = 6) flat in float fragScreenArea;    // screen-space area in pixels^2
layout(location = 7) flat in float fragLodThreshold;  // GPU top-N threshold (pixels^2)

layout(location = 0) out vec4 outColor;

layout(set = 0, binding = 0) uniform CameraUBO {
    mat4 viewProj;
    vec4 light;     // xy = orbiting light, z = intensity, w = time
    vec4 rtParams;  // x = rt samples, y = reflections, z = light disk radius, w = time
} camera;

layout(set = 0, binding = 1) uniform sampler2D textures[];
layout(set = 0, binding = 3) uniform accelerationStructureEXT tlas;

// Push constants for RT LOD (24 bytes, match entity.mesh / main.cpp).
layout(push_constant) uniform EntityLodPush {
    uint rtEntityLod;      // max visible decorative entities with full RT (0 = all)
    float rtLodThreshold;  // screen-space area threshold (pixels^2), 0 = GPU count-based
    uint rtDecimation;     // pixel decimation factor (1, 2, 4, 8, 16)
    float viewportWidth;   // render target width in pixels (used by mesh)
    float viewportHeight;  // render target height in pixels (used by mesh)
    uint reserved;
} lodPush;

// Fixed per-pixel hash (no temporal noise): rotates the shadow sample set.
float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

// Step 11 soft shadow: average visibility over `samples` shadow rays toward
// points on the light disk (1 = exact center-sample 1-ray baseline).
float entityShadowVisibility(vec2 originXY, vec2 lightCenter, float diskRadius,
                             int samples, float pixelHash) {
    const float kGoldenAngle = 2.399963229728653;
    float visible = 0.0;
    for (int i = 0; i < samples; ++i) {
        vec2 samplePos = lightCenter;
        if (samples > 1) {
            const float fi = float(i);
            const float radius = sqrt((fi + 0.5) / float(samples));
            const float theta = fi * kGoldenAngle + pixelHash * 6.28318530718;
            samplePos += vec2(cos(theta), sin(theta)) * (radius * diskRadius);
        }
        const vec2 toSample = samplePos - originXY;
        const float sampleDist = length(toSample);
        const vec3 dir = vec3(toSample / max(sampleDist, 1e-4), 0.0);
        rayQueryEXT rq;
        rayQueryInitializeEXT(rq, tlas,
                              gl_RayFlagsOpaqueEXT | gl_RayFlagsCullBackFacingTrianglesEXT |
                                  gl_RayFlagsTerminateOnFirstHitEXT,
                              0xFF, vec3(originXY, 0.0), 0.0, dir,
                              max(sampleDist - 0.02, 0.0));
        while (rayQueryProceedEXT(rq)) {
        }
        if (rayQueryGetIntersectionTypeEXT(rq, true) ==
            gl_RayQueryCommittedIntersectionNoneEXT) {
            visible += 1.0;
        }
    }
    return visible / float(samples);
}

// Dome + ambient fallback lighting (no ray queries). Used for LOD'd and
// decimated pixels of decorative entities.
vec3 domeAmbientShade(vec2 localXY, vec3 toLightLocal, float lightDist,
                      float intensity, float facing) {
    const float falloff = 1.0 / (1.0 + 0.30 * lightDist * lightDist);
    const vec3 lightColor = vec3(1.00, 0.90, 0.72);
    const vec3 ambient = vec3(0.38, 0.42, 0.56);
    // Dome term: simulate hemisphere lighting (slightly brighter from above).
    const float dome = 0.5 + 0.5 * localXY.y;  // y in [-1,1] -> dome in [0,1]
    return ambient * (0.7 + 0.3 * dome) +
           lightColor * (facing * 0.6 * falloff) * intensity;
}

void main() {
    vec4 texel = texture(textures[nonuniformEXT(int(fragTextureIndex))], fragTexCoord);
    // Fully transparent texels contribute nothing: skip tinting + the ray query.
    if (texel.a <= 0.004) {
        discard;
    }

    vec3 base = texel.rgb;
    float grey = dot(base, vec3(0.299, 0.587, 0.114));
    vec3 stateColor = clamp(mix(base, vec3(grey), 0.85) * 1.35, 0.0, 1.0) * fragTint.rgb;
    bool tinted = min(fragTint.r, min(fragTint.g, fragTint.b)) < 0.99;
    vec3 rgb = tinted ? stateColor : base;

    // ---- Lighting setup (common) --------------------------------------------
    const vec2 toLight = camera.light.xy - fragWorldPos;
    const float lightDist = length(toLight);
    const vec3 lightDir = vec3(toLight / max(lightDist, 1e-4), 0.0);
    const float c = cos(fragRot);
    const float s = sin(fragRot);
    const vec3 toLightLocal =
        normalize(vec3(c * lightDir.x + s * lightDir.y, -s * lightDir.x + c * lightDir.y, 0.0));
    const vec2 localXY = clamp(fragLocalPos * 2.0, vec2(-1.0), vec2(1.0));
    const vec3 normal = normalize(vec3(localXY * 0.9, 0.55));
    const float facing = 0.5 + 0.5 * dot(normal, vec3(toLightLocal.xy, 0.0));
    const float intensity = max(camera.light.z, 0.0);

    // ---- RT LOD decision ----------------------------------------------------
    // All entities in this pipeline are decorative (gameplay sprites use the
    // sprite pipeline). A nonzero rtLodThreshold is a CPU pixels^2 threshold and
    // takes precedence; otherwise rtEntityLod > 0 selects the top-K visible
    // entities, and entity_cull.comp writes the K-th largest area into the
    // indirect args -> fragLodThreshold (0.0 px^2 means every entity passes).
    const bool lodEnabled = lodPush.rtEntityLod > 0u || lodPush.rtLodThreshold > 0.0f;
    const float lodThreshold =
        (lodPush.rtLodThreshold > 0.0f) ? lodPush.rtLodThreshold : fragLodThreshold;
    const bool passesLod = !lodEnabled || fragScreenArea >= lodThreshold;

    // Pixel decimation: only the pixels with x % N == 0 and y % N == 0 of each
    // N x N screen-aligned block run the RT ray queries; the other N^2 - 1
    // pixels use the dome+ambient fallback.
    bool decimated = false;
    if (lodPush.rtDecimation > 1u) {
        const uvec2 pix = uvec2(gl_FragCoord.xy);
        decimated = (pix.x % lodPush.rtDecimation) != 0u ||
                    (pix.y % lodPush.rtDecimation) != 0u;
    }
    const bool useFullRT = passesLod && !decimated;

    // ---- Lighting: full RT shadows or dome+ambient fallback -----------------
    vec3 shade;
    if (useFullRT) {
        // Ray-traced 2D lighting: soft shadow rays over the light disk.
        const int shadowSamples = clamp(int(camera.rtParams.x + 0.5), 1, 8);
        const float rtShadow = entityShadowVisibility(
            fragWorldPos, camera.light.xy, camera.rtParams.z, shadowSamples,
            hash12(gl_FragCoord.xy));
        const float falloff = 1.0 / (1.0 + 0.30 * lightDist * lightDist);
        const vec3 lightColor = vec3(1.00, 0.90, 0.72);
        const vec3 ambient = vec3(0.38, 0.42, 0.56);
        shade = ambient +
                lightColor * (facing * 1.05 * falloff) * intensity * rtShadow;
    } else {
        // Dome + ambient fallback (no ray queries).
        shade = domeAmbientShade(localXY, toLightLocal, lightDist, intensity, facing);
    }

    rgb = min(rgb * shade, vec3(1.0));
    outColor = vec4(rgb, texel.a * fragTint.a);
}
