// New light for one photograph: night, lamps with a warm-up, a slow camera, and a little depth if you have a picture of the distances.
// const p = await fvPhoto(canvas, { photo: 'room.jpg', depth: 'DL.png' });          depth may be left out; light = near
// window.draw = (t) => p.draw(t, { view: [x, y, width],                              which part of the photo is seen: its middle and width, in pixels of the photo
//   night: .3,                                                                         how much is left without lamps: 1 = the photo as it is
//   lamps: [[x, y, r, on], ...],                                                       places and radius in the photo; on 0..1, see p.warm(t - click)
//   push: [px, 0] });                                                                  near things move by this much against far ones, 30 at most
// Same t, same picture. Up to 40 lamps.
globalThis.fvPhoto = async (
  canvas,
  { photo, depth, warm = [1, 0.6, 0.27], cool = [0.3, 0.46, 0.78] },
) => {
  const g = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
  if (!g) throw Error("needs WebGL2");
  const vs = `#version 300 es\nin vec2 p;out vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0,1);}`;
  const fs = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D ph,dp; uniform vec2 res,size,push; uniform vec3 view,W,C; uniform float night,seed; uniform int n; uniform vec4 lamp[40];
float hash(vec2 q){ q=fract(q*vec2(.1031,.1030)+seed*.0137); q+=dot(q,q.yx+33.33); return fract((q.x+q.y)*q.x*97.); }
void main(){
  vec2 q=view.xy+(uv-.5)*res*(view.z/res.x), P=q; float d=texture(dp,q/size).r;
  for(int i=0;i<8;i++){ d=texture(dp,P/size).r; P=q-push*(d-.5); }
  vec3 c=pow(texture(ph,P/size).rgb,vec3(2.2)); float L=dot(c,vec3(.2126,.7152,.0722)), light=0.,glow=0.,core=0.;
  for(int i=0;i<n;i++){ vec4 l=lamp[i]; if(l.w<=0.) continue; vec2 v=(P-l.xy)/size.x; float e=length(P-l.xy)/l.z;
    light+=l.w*pow(l.z/size.x/.033,2.)*.0095/(.013+dot(v,v)); glow+=l.w*(.32*exp(-max(e-.9,0.)*2.6)+.03*exp(-e*.42)); core=max(core,l.w*smoothstep(1.03,.9,e)); }
  vec3 dark=mix(C*(L*.75+L*L*.9),c,smoothstep(.6,1.,night))*night;
  vec3 r=dark+W*(L*.9+L*L*1.1+.004)*light+W*glow*.8; r=mix(r,vec3(1.25,.98,.62)*(.35+1.*L),core);
  r=r/(1.+max(r-.72,0.)*.55); r=pow(clamp(r,0.,1.),vec3(1./2.2)); r+=(hash(floor(uv*res/1.6))+hash(floor(uv*res/1.6)+71.)-1.)*.035; o=vec4(r,1.); }`;
  const pr = g.createProgram();
  for (const [k, s] of [
    [g.VERTEX_SHADER, vs],
    [g.FRAGMENT_SHADER, fs],
  ]) {
    const h = g.createShader(k);
    g.shaderSource(h, s);
    g.compileShader(h);
    if (!g.getShaderParameter(h, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(h));
    g.attachShader(pr, h);
  }
  g.linkProgram(pr);
  g.useProgram(pr);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const a = g.getAttribLocation(pr, "p");
  g.enableVertexAttribArray(a);
  g.vertexAttribPointer(a, 2, g.FLOAT, false, 0, 0);
  const u = (k) => g.getUniformLocation(pr, k),
    load = async (src, unit) => {
      let im;
      if (src) {
        im = new Image();
        im.src = src;
        await im.decode();
      } else {
        im = new ImageData(1, 1);
        im.data.set([128, 128, 128, 255]);
      }
      g.activeTexture(g.TEXTURE0 + unit);
      g.bindTexture(g.TEXTURE_2D, g.createTexture());
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, im);
      g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
      for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T])
        g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
      return im;
    };
  const im = await load(photo, 0);
  await load(depth, 1);
  g.uniform1i(u("ph"), 0);
  g.uniform1i(u("dp"), 1);
  g.uniform2f(u("size"), im.width, im.height);
  g.uniform2f(u("res"), canvas.width, canvas.height);
  g.uniform3fv(u("W"), warm);
  g.uniform3fv(u("C"), cool);
  return {
    width: im.width,
    height: im.height,
    warm: (t) => (t <= 0 ? 0 : 1 - Math.exp(-t / 0.085)),
    off: (t) => (t <= 0 ? 1 : Math.exp(-t / 0.05)),
    draw(
      t,
      { view = [im.width / 2, im.height / 2, im.width], night = 1, lamps = [], push = [0, 0] } = {},
    ) {
      if (lamps.length > 40) throw Error("at most 40 lamps");
      g.viewport(0, 0, canvas.width, canvas.height);
      g.uniform3fv(u("view"), view);
      g.uniform1f(u("night"), night);
      g.uniform2fv(u("push"), push);
      g.uniform1f(u("seed"), Math.floor(t * 24 + 1e-6) % 997);
      g.uniform1i(u("n"), lamps.length);
      if (lamps.length) g.uniform4fv(u("lamp"), new Float32Array(lamps.flat()));
      g.drawArrays(g.TRIANGLES, 0, 3);
    },
  };
};
