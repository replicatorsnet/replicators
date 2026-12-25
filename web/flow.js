// The live chart's drawing: every tile is one transaction. Tiles arrive as a block, then fly to the stack
// of the program they used. All motion is worked out on the graphics card from the time each block arrived.
const MAX = 26_000, COLS = 12;
const VS = `#version 300 es
layout(location=0) in vec3 p;layout(location=1) in vec3 n;layout(location=2) in vec4 a;layout(location=3) in vec4 b;
uniform mat4 vp;uniform float time,mir,layer,gap,still;uniform float cx[${COLS}];uniform vec3 from;uniform vec4 slab;
out vec3 w,nn,lp;out float heat,shade,land,seen,col,tone;
float S(float x){x=clamp(x,0.,1.);return x*x*x*(x*(x*6.-15.)+10.);}
float h(float x){return fract(sin(x*91.7)*4375.5);}
mat3 rx(float t){float c=cos(t),s=sin(t);return mat3(1.,0.,0.,0.,c,s,0.,-s,c);}mat3 ry(float t){float c=cos(t),s=sin(t);return mat3(c,0.,-s,0.,1.,0.,s,0.,c);}
void main(){float sd=b.w,T=still>.5?99.:time-b.z;int c=int(a.z+.5);
 float t1=S((T-sd*.55)/.85),out0=1.55+(a.x*.5+.5)*.55+h(sd*7.)*.35,t2=S((T-out0)/1.15);
 vec3 slot=slab.xyz+vec3(a.x*slab.w,a.y*slab.w*b.x,0.);
 float i=a.w;vec3 cell=vec3(mod(i,5.)-2.,floor(i/20.),mod(floor(i/5.),4.)-1.5);
 vec3 home=vec3(cx[c]+cell.x*.5,(cell.y+.5)*layer,cell.z*.5);
 vec3 s0=from+vec3(h(sd)-.5,h(sd*3.)-.5,h(sd*5.)-.5)*vec3(3.,5.,6.);
 bool rest=c==9;if(rest)home=vec3((mod(i,56.)-27.5)*.64,.05+floor(i/1120.)*.07,-3.4-floor(mod(i,1120.)/56.)*.64);
 vec3 q=mix(s0,slot,t1);q+=vec3(0.,sin(t1*3.1416)*(1.5+3.*h(sd*11.)),sin(t1*3.1416)*4.*(h(sd*13.)-.3));
 vec3 r=mix(q,home,t2);float ar=sin(t2*3.1416);r+=vec3((h(sd*17.)-.5)*3.*ar,ar*(1.+2.5*h(sd*19.)),ar*(2.+5.*h(sd*23.)));
 float pitch=slab.w*b.y;vec3 z0=vec3(pitch*.84,pitch*.84,.12),z1=rest?vec3(.55,.55,.05):vec3(.5,.5,max(layer*gap,.012));
 vec3 sz=mix(z0*mix(.25,1.,t1),z1,t2);
 float fly1=sin(t1*3.1416),fly2=ar;mat3 R=ry(fly1*2.5*(h(sd*29.)-.5)+fly2*3.*(h(sd*31.)-.5))*rx(-1.5708*t2+fly2*2.*(h(sd*37.)-.5));
 vec3 pos=r+R*(p*sz);nn=R*n;lp=p;seen=T>sd*.55?1.:0.;heat=max(fly1*1.1,fly2);land=exp(-max(0.,T-out0-1.15)*3.)*step(out0+1.1,T);
 shade=mix(1.,.62+.38*h(i*.37+floor(i/20.)*1.3),t2);col=float(c);tone=cx[c];if(rest)shade*=mix(1.,.30,t2);if(mir>.5){pos.y=-pos.y;nn.y=-nn.y;}w=pos;
 gl_Position=seen>.5?vp*vec4(pos,1.):vec4(2.,2.,2.,1.);}`;
const FS = `#version 300 es
precision highp float;in vec3 w,nn,lp;in float heat,shade,land,seen,col,tone;uniform vec3 eye;uniform float mir,span,focus;out vec4 o;
vec3 ramp(float t){t=clamp(t,0.,1.);return t<.5?mix(vec3(.545,.302,1.),vec3(.36,.55,1.),t*2.):mix(vec3(.36,.55,1.),vec3(.12,.94,.64),t*2.-1.);}
void main(){vec3 n=normalize(nn),v=normalize(eye-w);vec3 g=col>8.5&&col<9.5?vec3(.34,.38,.62):ramp(tone/span*.5+.5+w.y*.01);if(focus>=0.)g*=abs(col-focus)<.5?1.25:.28;
 float f=pow(1.-max(dot(n,v),0.),3.),l=.30+.55*max(dot(n,normalize(vec3(-.35,.75,.6))),0.);
 vec3 q=abs(lp)*2.;float e=max(max(min(q.x,q.y),min(q.y,q.z)),min(q.x,q.z));e=smoothstep(.86,.98,e);
 vec3 c=g*l*shade+g*e*.22+mix(g,vec3(1.),.4)*f*.5+mix(g,vec3(1.),.35)*(heat*.95+land*.9);
 float a=1.;if(mir>.5){a=.17*exp(w.y*.5);c*=a;}else c*=mix(.62,1.,smoothstep(-.2,2.2,w.y+heat*3.));
 o=vec4(c,a);}`;
const QV = `#version 300 es
out vec2 u;void main(){u=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(u*2.-1.,0.,1.);}`;
const SKY = `#version 300 es
precision highp float;in vec2 u;uniform sampler2D t;uniform vec2 fit;uniform float amt;out vec4 o;void main(){vec2 q=(u-.5)*fit+.5;o=vec4(texture(t,vec2(q.x,1.-q.y)).rgb*amt,1.);}`;
const BLUR = `#version 300 es
precision highp float;in vec2 u;uniform sampler2D t;uniform vec2 d;uniform float cut;out vec4 o;void main(){vec3 c=vec3(0.);float k=0.;for(int i=-6;i<=6;i++){float g=exp(-float(i*i)/14.);vec3 s=texture(t,u+d*float(i)).rgb;c+=max(s-cut,0.)*g;k+=g;}o=vec4(c/k,1.);}`;
const OUT = `#version 300 es
precision highp float;in vec2 u;uniform sampler2D t,b,b2;uniform float seed;out vec4 o;float h(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2))+seed)*43758.5);}
void main(){vec3 c=texture(t,u).rgb+texture(b,u).rgb*.75+texture(b2,u).rgb*.95;c=c/(1.+max(max(c.r,max(c.g,c.b))-.9,0.));o=vec4(c+(h(u*900.)-.5)*.014,1.);}`;

const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function lens(eye, at, fov, aspect, shiftY = 0) {
  const z = norm(eye.map((x, i) => x - at[i])), x = norm(cross([0, 1, 0], z)), y = cross(z, x), f = 1 / Math.tan(fov / 2), n = 0.5, r = 260;
  const v = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1], p = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, shiftY, (r + n) / (n - r), -1, 0, 0, 2 * r * n / (n - r), 0];
  const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let q = 0; q < 4; q++) for (let k = 0; k < 4; k++) o[c * 4 + q] += p[k * 4 + q] * v[c * 4 + k]; return o;
}

export class Flow {
  constructor(canvas, sky, { samples = 4 } = {}) {
    const g = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: samples > 4 }); if (!g) throw new Error('no webgl2');
    Object.assign(this, { g, canvas, n: 0, x: new Float32Array(COLS), layer: 0.2, slab: [0, 14.2, -4, 7], from: [-34, 3, 14], focus: -1, span: 16, still: 0, count: new Array(COLS).fill(0), samples });
    const make = (v, f) => { const p = g.createProgram(); for (const [k, s] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) { const x = g.createShader(k); g.shaderSource(x, s); g.compileShader(x); g.attachShader(p, x); } g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw new Error(g.getProgramInfoLog(p) || 'shader'); const u = {}; for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) { const k = g.getActiveUniform(p, i).name; u[k.replace('[0]', '')] = g.getUniformLocation(p, k); } return { p, u }; };
    this.tile = make(VS, FS); this.skyP = make(QV, SKY); this.blurP = make(QV, BLUR); this.outP = make(QV, OUT);
    const pos = [], idx = []; for (let a = 0; a < 3; a++) for (const s of [-1, 1]) { const b = pos.length / 6, u = (a + 1) % 3, v = (a + 2) % 3; for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = [0, 0, 0], n = [0, 0, 0]; q[a] = s / 2; q[u] = i / 2; q[v] = j / 2; n[a] = s; pos.push(...q, ...n); } idx.push(...(s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]).map((k) => k + b)); }
    this.vao = g.createVertexArray(); g.bindVertexArray(this.vao);
    const vb = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, vb); g.bufferData(g.ARRAY_BUFFER, new Float32Array(pos), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 24, 0); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 3, g.FLOAT, false, 24, 12);
    this.data = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, this.data); g.bufferData(g.ARRAY_BUFFER, MAX * 32, g.DYNAMIC_DRAW);
    for (const l of [2, 3]) { g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 4, g.FLOAT, false, 32, (l - 2) * 16); g.vertexAttribDivisor(l, 1); }
    const ib = g.createBuffer(); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, ib); g.bufferData(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), g.STATIC_DRAW); g.bindVertexArray(null); this.none = g.createVertexArray();
    this.skyT = g.createTexture(); g.bindTexture(g.TEXTURE_2D, this.skyT); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, sky); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); this.skyA = sky.width / sky.height;
  }
  // A block: for each transaction, the number of the stack it goes to.
  add(cols, at) {
    const n = Math.min(cols.length, MAX - this.n); if (n <= 0) return false;
    const wide = Math.ceil(Math.sqrt(n * 2.6)), high = Math.ceil(n / wide), d = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) { const c = cols[i], k = i * 8; d[k] = ((i % wide) + 0.5) / wide * 2 - 1; d[k + 1] = 1 - (Math.floor(i / wide) + 0.5) / high * 2; d[k + 2] = c; d[k + 3] = this.count[c]++; d[k + 4] = high / wide; d[k + 5] = 2 / wide; d[k + 6] = at; d[k + 7] = Math.random(); }
    const { g } = this; g.bindBuffer(g.ARRAY_BUFFER, this.data); g.bufferSubData(g.ARRAY_BUFFER, this.n * 32, d); this.n += n; return true;
  }
  size(w, h) {
    const { g, canvas } = this; if (canvas.width === w && canvas.height === h && this.main) return; canvas.width = w; canvas.height = h;
    for (const f of this.fb ?? []) { g.deleteFramebuffer(f.f); f.t ? g.deleteTexture(f.t) : g.deleteRenderbuffer(f.r); f.d && g.deleteRenderbuffer(f.d); }
    const tex = (w, h) => { const t = g.createTexture(), f = g.createFramebuffer(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, w, h); for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); return { t, f, w, h }; };
    const s = Math.min(4, g.getParameter(g.MAX_SAMPLES)), r = g.createRenderbuffer(), d = g.createRenderbuffer(), f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f);
    g.bindRenderbuffer(g.RENDERBUFFER, r); g.renderbufferStorageMultisample(g.RENDERBUFFER, s, g.RGBA8, w, h); g.framebufferRenderbuffer(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.RENDERBUFFER, r); g.bindRenderbuffer(g.RENDERBUFFER, d); g.renderbufferStorageMultisample(g.RENDERBUFFER, s, g.DEPTH_COMPONENT24, w, h); g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.RENDERBUFFER, d);
    const q = [w >> 2, h >> 2], e = [w >> 4, h >> 4]; this.ms = { f, r, d }; this.main = tex(w, h); this.b = [tex(...q), tex(...q), tex(...e), tex(...e)]; this.fb = [this.ms, this.main, ...this.b];
  }
  draw(time, vp, eye, skyAmt = 0.75) {
    const { g } = this, w = this.canvas.width, h = this.canvas.height, use = (p) => { g.useProgram(p.p); return p.u; }, bind = (i, t) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t); }, full = (to, W = w, H = h) => { g.bindFramebuffer(g.FRAMEBUFFER, to); g.viewport(0, 0, W, H); g.drawArrays(g.TRIANGLES, 0, 3); };
    g.bindVertexArray(this.none); g.disable(g.DEPTH_TEST); g.disable(g.BLEND); let u = use(this.skyP); bind(0, this.skyT); g.uniform1i(u.t, 0); const a = w / h / this.skyA; g.uniform2f(u.fit, a > 1 ? 1 : a, a > 1 ? 1 / a : 1); g.uniform1f(u.amt, skyAmt); full(this.ms.f);
    g.clear(g.DEPTH_BUFFER_BIT); g.bindVertexArray(this.vao); u = use(this.tile); g.uniformMatrix4fv(u.vp, false, vp); g.uniform1f(u.time, time); g.uniform1fv(u.cx, this.x); g.uniform3fv(u.from, this.from); g.uniform4fv(u.slab, this.slab); g.uniform1f(u.layer, this.layer); g.uniform1f(u.gap, 0.86); g.uniform1f(u.still, this.still); g.uniform3fv(u.eye, eye); g.uniform1f(u.span, this.span); g.uniform1f(u.focus, this.focus);
    g.enable(g.DEPTH_TEST); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.uniform1f(u.mir, 1); g.drawElementsInstanced(g.TRIANGLES, 36, g.UNSIGNED_SHORT, 0, this.n);
    g.clear(g.DEPTH_BUFFER_BIT); g.disable(g.BLEND); g.uniform1f(u.mir, 0); g.drawElementsInstanced(g.TRIANGLES, 36, g.UNSIGNED_SHORT, 0, this.n);
    g.bindFramebuffer(g.READ_FRAMEBUFFER, this.ms.f); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, this.main.f); g.blitFramebuffer(0, 0, w, h, 0, 0, w, h, g.COLOR_BUFFER_BIT, g.NEAREST);
    g.bindVertexArray(this.none); g.disable(g.DEPTH_TEST); u = use(this.blurP); g.uniform1i(u.t, 0); const [p, q, r, s] = this.b, pass = (from, to, x, y, cut) => { bind(0, from); g.uniform2f(u.d, x, y); g.uniform1f(u.cut, cut); full(to.f, to.w, to.h); };
    pass(this.main.t, p, 1 / p.w, 0, 0.55); pass(p.t, q, 0, 1 / p.h, 0); pass(q.t, r, 1 / r.w, 0, 0); pass(r.t, s, 0, 1 / r.h, 0);
    u = use(this.outP); bind(0, this.main.t); bind(1, q.t); bind(2, s.t); g.uniform1i(u.t, 0); g.uniform1i(u.b, 1); g.uniform1i(u.b2, 2); g.uniform1f(u.seed, (time * 7) % 10); full(null);
  }
  free() { this.g.getExtension('WEBGL_lose_context')?.loseContext(); }
}
