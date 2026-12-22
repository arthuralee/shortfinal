export const pointVertex = /* glsl */ `
  uniform float pixelRatio;
  uniform float visibility;
  uniform float wet;
  attribute vec3 litFront;
  attribute vec3 litBack;
  attribute vec2 facing;
  attribute vec2 lamp;
  varying vec3 radiance;
  varying float power;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec2 toCamera = cameraPosition.xz - world.xz;
    float range = length(cameraPosition - world.xyz);
    float side = dot(toCamera / max(1.0, length(toCamera)), facing);
    radiance = mix(litBack, litFront, smoothstep(-0.19, 0.19, side));
    float fog = range / visibility;
    power = lamp.y * exp2(-2.0 * fog * fog) / (1.0 + range * 0.00019);
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = pixelRatio * lamp.x * (1.0 + wet * 0.16)
      * clamp(3.4 + 2350.0 / max(40.0, -view.z), 3.4, 12.0);
  }
`;

export const pointFragment = /* glsl */ `
  uniform float dusk;
  uniform float wet;
  varying vec3 radiance;
  varying float power;
  void main() {
    float r = length(gl_PointCoord * 2.0 - 1.0);
    float core = exp(-r * r * 18.0);
    float halo = exp(-r * r * 5.7) * (1.0 - smoothstep(0.48, 1.0, r));
    vec3 color = mix(radiance, sqrt(radiance), core * 0.28);
    gl_FragColor = vec4(color, dusk * power * (core + halo * (0.31 + wet * 0.13)));
    #include <colorspace_fragment>
  }
`;

export const apronVertex = /* glsl */ `
        varying vec2 lightUv;
        varying float viewDepth;
        void main() {
          lightUv = uv;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          viewDepth = -view.z;
          gl_Position = projectionMatrix * view;
        }
      `;

export const apronFragment = /* glsl */ `
        uniform float apronPower;
        uniform float visibility;
        uniform float wet;
        varying vec2 lightUv;
        varying float viewDepth;
        void main() {
          vec2 d = (lightUv - vec2(0.5, 0.43)) * vec2(2.0, 2.1);
          float r = length(d);
          float fade = exp(-r * r * 4.0) * (1.0 - smoothstep(0.48, 0.9, r));
          float fog = viewDepth / visibility;
          gl_FragColor = vec4(1.0, 0.70, 0.45, fade * apronPower * (0.27 + wet * 0.07) * exp2(-2.0 * fog * fog));
          #include <colorspace_fragment>
        }
      `;
