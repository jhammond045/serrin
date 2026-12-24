import { CustomBlending, HalfFloatType, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, Vector2, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** The most pixels to soften. Beyond this the picture is drawn smaller, which a blur hides. */
const MOST = 2.2e6;

/** Draws something as a whole, out of focus and see-through, over what is already there. */
export class Haze {
  private readonly target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }); private readonly size = new Vector2();
  private readonly quad = new FullScreenQuad(new ShaderMaterial({
    uniforms: { picture: { value: this.target.texture }, spread: { value: new Vector2() }, strength: { value: 1 } },
    depthTest: false, depthWrite: false, transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // Samples a sunflower pattern. The picture is already multiplied by its alpha, so edges soften without a dark rim.
    fragmentShader: `varying vec2 at; uniform sampler2D picture; uniform vec2 spread; uniform float strength;
      void main() {
        vec4 sum = vec4(0.0); float weight = 0.0;
        for (int i = 0; i < 28; i++) { float n = (float(i) + 0.5) / 28.0, turn = float(i) * 2.39996, w = 1.2 - n; vec4 c = texture2D(picture, at + spread * sqrt(n) * vec2(cos(turn), sin(turn))); sum += w * vec4(min(c.rgb, vec3(3.0)), c.a); weight += w; }
        sum /= weight; if (sum.a < 0.002) discard;
        gl_FragColor = vec4(sum.rgb / sum.a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor *= sum.a * strength;
      }`,
  }));

  constructor(private readonly renderer: WebGLRenderer) {}

  /** `blur` is a radius as a part of the height. */
  draw(strength: number, blur: number, paint: () => void): void {
    const { renderer, target, size } = this; renderer.getDrawingBufferSize(size); const k = Math.min(1, Math.sqrt(MOST / (size.x * size.y))), w = Math.ceil(size.x * k), h = Math.ceil(size.y * k);
    if (target.width !== w || target.height !== h) target.setSize(w, h);
    renderer.setRenderTarget(target); renderer.clear(); paint(); renderer.setRenderTarget(null);
    const { uniforms } = this.quad.material as ShaderMaterial; uniforms.strength!.value = strength; uniforms.spread!.value.set(blur * h / w, blur); this.quad.render(renderer);
  }
  dispose(): void { this.target.dispose(); (this.quad.material as ShaderMaterial).dispose(); this.quad.dispose(); }
}
