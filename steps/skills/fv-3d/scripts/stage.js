// A stage for solid things: camera, soft room to mirror, sun with a shadow, floor, and motion blur. draw(t) depends on t only.
import * as T from "three";
export function stage({
  width = 1080,
  height = 1350,
  ratio = 1,
  fov = 28,
  ground = "#e8e4dc",
  sky = ground,
  sun = [-6, 10, 7],
  reach = 9,
} = {}) {
  const r = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(ratio);
  r.setSize(width, height);
  r.shadowMap.enabled = true;
  r.shadowMap.type = T.PCFShadowMap;
  r.toneMapping = T.NoToneMapping;
  document.body.append(r.domElement);
  const scene = new T.Scene();
  scene.background = new T.Color(ground);
  // What shiny things mirror: a few big soft lamps in a room. Without it chrome is black and honey is plastic.
  const room = new T.Scene();
  room.background = new T.Color(ground).multiplyScalar(0.13);
  for (const [x, y, z, w, h, power] of [
    [-9, 9, 6, 9, 5, 4],
    [10, 3, 4, 2, 12, 4],
    [0, 12, -4, 14, 3, 1.4],
    [0, -8, 0, 30, 30, 0.5],
    [0, 4, 14, 10, 3, 0.02],
    [-12, 1, 0, 3, 10, 0.03],
  ]) {
    const m = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({
        color: new T.Color(1, 1, 1).multiplyScalar(power),
        side: T.DoubleSide,
      }),
    );
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  }
  const mirror = new T.PMREMGenerator(r).fromScene(room, 0.01).texture;
  // envMapIntensity counts only when the material has its own envMap (three 0.163 and later), so add() gives it one.
  const add = (o) => {
    o.traverse((m) => {
      if (m.isMesh) {
        m.castShadow = m.receiveShadow = true;
        m.material.envMap = mirror;
      }
    });
    scene.add(o);
    return o;
  };
  const l = new T.DirectionalLight("#fff4e0", 2.1);
  l.position.set(...sun).multiplyScalar(2);
  l.castShadow = true;
  l.shadow.mapSize.set(4096, 4096);
  Object.assign(l.shadow.camera, {
    left: -reach,
    right: reach,
    top: reach,
    bottom: -reach,
    near: 1,
    far: 60,
  });
  l.shadow.radius = 4;
  l.shadow.bias = -0.0003;
  l.shadow.normalBias = 0.02;
  scene.add(l);
  const above = new T.HemisphereLight("#ffffff", sky, 1.15);
  scene.add(above);
  const floor = new T.Mesh(
    new T.PlaneGeometry(200, 200),
    new T.MeshStandardMaterial({ color: ground, roughness: 1, envMapIntensity: 0.1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  add(floor);
  floor.castShadow = false;
  const camera = new T.PerspectiveCamera(fov, width / height, 0.1, 200);
  // Motion blur: draw several instants inside one picture and average them in linear light.
  const size = [width * ratio, height * ratio],
    one = new T.WebGLRenderTarget(...size, { type: T.HalfFloatType, samples: 4 }),
    sum = new T.WebGLRenderTarget(...size, { type: T.FloatType });
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    quad = (fragmentShader, uniforms, extra) => {
      const s = new T.Scene();
      s.add(
        new T.Mesh(
          new T.PlaneGeometry(2, 2),
          new T.ShaderMaterial({
            uniforms,
            depthTest: false,
            depthWrite: false,
            toneMapped: false,
            vertexShader: "varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}",
            fragmentShader,
            ...extra,
          }),
        ),
      );
      return s;
    };
  const k = { value: 1 },
    plus = quad(
      "uniform sampler2D a;uniform float k;varying vec2 v;void main(){gl_FragColor=vec4(texture2D(a,v).rgb*k,1.);}",
      { a: { value: one.texture }, k },
      {
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneFactor,
        transparent: true,
      },
    );
  const show = quad(
    "uniform sampler2D a;varying vec2 v;void main(){gl_FragColor=vec4(texture2D(a,v).rgb,1.);\n#include <colorspace_fragment>\n}",
    { a: { value: sum.texture } },
  );
  // move runs once for every sample: draw a canvas that is used as a picture before draw(), not inside move.
  // move(t) puts everything in its place for second t. samples: 1 for a look, 8 for calm, 16 to 32 for fast things.
  const draw = (t, move, { samples = 1, open = 0.5, rate = 60 } = {}) => {
    r.setRenderTarget(sum);
    r.setClearColor(0, 1);
    r.clear();
    k.value = 1 / samples;
    for (let i = 0; i < samples; i++) {
      move(t + ((samples > 1 ? (i + 0.5) / samples - 0.5 : 0) * open) / rate);
      r.setRenderTarget(one);
      r.render(scene, camera);
      r.autoClear = false;
      r.setRenderTarget(sum);
      r.render(plus, flat);
      r.autoClear = true;
    }
    r.setRenderTarget(null);
    r.render(show, flat);
  };
  return { T, renderer: r, scene, camera, sun: l, sky: above, floor, add, draw };
}
