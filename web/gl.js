// A small WebGL kit made for this site: rounded slabs of black glass, metal and light. It draws only when
// something changes, so a page at rest costs nothing.
const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
export const M = {
  mul,
  // place, turn (x, y, z in radians, applied z then x then y), size
  at: (x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => {
    const [a, b, c, d, e, f] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
    return new Float32Array([s * (c * e + d * b * f), s * a * f, s * (-d * e + c * b * f), 0, s * (-c * f + d * b * e), s * a * e, s * (d * f + c * b * e), 0, s * d * a, -s * b, s * c * a, 0, x, y, z, 1]);
  },
};
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const step = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;

// A convex shape with round corners: points with the direction they face.
export function rounded(v, r, seg = 6) {
  const out = [], n = v.length, area = v.reduce((s, p, i) => { const q = v[(i + 1) % n]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  if (area < 0) v = [...v].reverse();
  const face = (a, b) => { const x = b[1] - a[1], y = a[0] - b[0], l = Math.hypot(x, y); return [x / l, y / l]; };
  for (let i = 0; i < n; i++) {
    const a = face(v[(i + n - 1) % n], v[i]), b = face(v[i], v[(i + 1) % n]), k = r / (1 + a[0] * b[0] + a[1] * b[1]);
    const cx = v[i][0] - (a[0] + b[0]) * k, cy = v[i][1] - (a[1] + b[1]) * k, t0 = Math.atan2(a[1], a[0]);
    let dt = Math.atan2(b[1], b[0]) - t0; if (dt < 0) dt += Math.PI * 2;
    for (let j = 0; j <= seg; j++) { const t = t0 + (dt * j) / seg, x = Math.cos(t), y = Math.sin(t); out.push([cx + x * r, cy + y * r, x, y]); }
  }
  return out;
}
export const rect = (w, h, r, seg) => rounded([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], r, seg);
export const lean = (w, h, s, r, seg = 4) => rounded([[-w / 2 - s / 2, -h / 2], [w / 2 - s / 2, -h / 2], [w / 2 + s / 2, h / 2], [-w / 2 + s / 2, h / 2]], r, seg);
export const circle = (r, n = 56) => Array.from({ length: n }, (_, i) => { const t = (i / n) * Math.PI * 2; return [r * Math.cos(t), r * Math.sin(t), Math.cos(t), Math.sin(t)]; });

const VS = `attribute vec3 p;attribute vec3 n;uniform mat4 m,vp;varying vec3 w,nn,l,ln;void main(){vec4 q=m*vec4(p,1.);w=q.xyz;nn=mat3(m[0].xyz,m[1].xyz,m[2].xyz)*n;l=p;ln=n;gl_Position=vp*q;}`;
const FS = `precision highp float;varying vec3 w,nn,l,ln;uniform vec3 eye,base,tint;uniform vec4 grad;uniform float metal,glow,alpha,tinted,floorY,mirror,sheen;
vec3 ramp(float t){t=clamp(t,0.,1.);return t<.5?mix(vec3(.545,.302,1.),vec3(.361,.553,1.),t*2.):mix(vec3(.361,.553,1.),vec3(.122,.941,.643),t*2.-1.);}
float strip(vec3 d,vec2 at,float a,float b){return smoothstep(a,b,dot(normalize(d.xz+vec2(1e-4)),at));}
vec3 env(vec3 d){float up=smoothstep(-.55,.25,d.y);
return (strip(d,vec2(-.86,-.51),.80,.97)*vec3(.62,.26,1.)*1.5+strip(d,vec2(.90,-.44),.82,.97)*vec3(.10,1.,.62)*1.35+strip(d,vec2(-.28,.96),.90,1.)*vec3(.30,.33,.46)*.55)*up+vec3(.22,.26,.42)*smoothstep(.55,1.,d.y)*.9+vec3(.012,.012,.02);}
void main(){vec3 n=normalize(nn),v=normalize(eye-w);float nv=max(dot(n,v),0.),f=pow(1.-nv,4.);vec3 r=reflect(-v,n);
vec3 g=ramp(dot(l.xy*grad.z+grad.xy,vec2(.72,.95))+.5);g=mix(g,tint,tinted);
vec3 c=base+env(r)*mix(.05+.9*f,.62+.38*f,metal);
c+=sheen*g*(.05+.5*f);
vec3 lit=g*(.42+.58*clamp(ln.z,0.,1.))+env(r)*.10+vec3(1.)*f*.12;
c=mix(c,lit,clamp(glow,0.,1.))+g*max(glow-1.,0.);
float a=alpha;if(mirror>.5){a*=.30*pow(clamp(1.-(floorY-w.y)*.62,0.,1.),2.);}
gl_FragColor=vec4(c*a,a);}`;
const GV = `attribute vec2 p;uniform mat4 vp;uniform vec3 at,rx,ry;uniform vec2 size;varying vec2 u;void main(){u=p;gl_Position=vp*vec4(at+rx*p.x*size.x+ry*p.y*size.y,1.);}`;
const GF = `precision highp float;varying vec2 u;uniform vec3 a,b;uniform float k;float h(vec2 q){return fract(52.98*fract(dot(q,vec2(.0671,.00584))));}void main(){float d=max(0.,1.-length(u));d=d*d*d;vec3 c=mix(a,b,clamp(dot(u,vec2(.6,.6))*.6+.5,0.,1.))*d*k;gl_FragColor=vec4(c+(h(gl_FragCoord.xy)-.5)/255.*step(.002,d),0.);}`;

export function kit(canvas) {
  const opt = { alpha: true, antialias: true, premultipliedAlpha: true };
  let gl; try { gl = canvas.getContext('webgl', opt); } catch {}
  if (!gl) return null;
  const prog = (vs, fs, names) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); }
    gl.bindAttribLocation(p, 0, 'p'); gl.bindAttribLocation(p, 1, 'n'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return { p, ...Object.fromEntries(names.split(' ').map((n) => [n, gl.getUniformLocation(p, n)])) };
  };
  const A = prog(VS, FS, 'm vp eye base tint grad metal glow alpha tinted floorY mirror sheen'), B = prog(GV, GF, 'vp at rx ry size a b k');
  if (!A || !B) return null;
  const buf = (t, d) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); return b; };
  const quad = buf(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  // Turns a shape into a slab with soft edges.
  const slab = (pts, depth, bevel, steps = 4) => {
    const v = [], ix = [], N = pts.length, rings = [];
    for (const [side, dir] of [[1, 1], [-1, -1]]) for (let k = 0; k <= steps; k++) { const j = dir > 0 ? k : steps - k, a = (j / steps) * Math.PI / 2; rings.push([bevel * (1 - Math.sin(a)), side * (depth / 2 - bevel * (1 - Math.cos(a))), Math.sin(a), side * Math.cos(a)]); }
    for (const [inset, z, s, c] of rings) for (const [x, y, nx, ny] of pts) v.push(x - nx * inset, y - ny * inset, z, nx * s, ny * s, c);
    for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < N; i++) { const a = r * N + i, b = r * N + (i + 1) % N; ix.push(a, a + N, b, b, a + N, b + N); }
    for (const [r, s] of [[0, 1], [rings.length - 1, -1]]) { const o = v.length / 6; v.push(0, 0, rings[r][1], 0, 0, s); for (const [x, y, nx, ny] of pts) v.push(x - nx * bevel, y - ny * bevel, rings[r][1], 0, 0, s); for (let i = 0; i < N; i++) { const a = o + 1 + i, b = o + 1 + (i + 1) % N; s > 0 ? ix.push(o, a, b) : ix.push(o, b, a); } }
    return { v: buf(gl.ARRAY_BUFFER, new Float32Array(v)), i: buf(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix)), n: ix.length };
  };
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.enable(gl.CULL_FACE); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0);

  let scale = 1, cam;
  const kitOut = {
    gl, slab,
    size() {
      const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.2e6 / Math.max(1, w * h))) * scale, W = Math.max(1, Math.round(w * d)), H = Math.max(1, Math.round(h * d));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      return [w, h];
    },
    coarser() { if (scale > 0.75) { scale *= 0.85; return true; } return false; },
    // shift moves the middle of the picture, in halves of the screen
    begin({ from, fov = 32, shift = [0, 0], look = [0, 0, 0] }) {
      const W = canvas.width, H = canvas.height, f = 1 / Math.tan((fov * Math.PI) / 360), near = 0.5, far = 80;
      const P = new Float32Array([f * H / W, 0, 0, 0, 0, f, 0, 0, -shift[0], -shift[1], (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
      const sub = (a, b) => a.map((x, i) => x - b[i]), nm = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); }, cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const z = nm(sub(from, look)), x = nm(cr([0, 1, 0], z)), y = cr(z, x);
      const V = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dt(x, from), -dt(y, from), -dt(z, from), 1]);
      cam = { vp: mul(P, V), from, x, y }; gl.viewport(0, 0, W, H); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); this.list = []; this.lights = [];
    },
    put(mesh, m, o = {}) { if ((o.alpha ?? 1) > 0.004) this.list.push([mesh, m, o]); },
    light(at, size, k, a = [0.545, 0.302, 1], b = [0.122, 0.941, 0.643]) { if (k > 0.004) this.lights.push([at, size, k, a, b]); },
    end({ floor } = {}) {
      gl.useProgram(A.p); gl.uniformMatrix4fv(A.vp, false, cam.vp); gl.uniform3fv(A.eye, cam.from); gl.uniform1f(A.floorY, floor ?? 0); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
      const draw = (flip) => {
        gl.uniform1f(A.mirror, flip ? 1 : 0); gl.frontFace(flip ? gl.CW : gl.CCW); let last;
        for (const [mesh, m, o] of this.list) {
          if (last !== mesh) { gl.bindBuffer(gl.ARRAY_BUFFER, mesh.v); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.i); last = mesh; }
          gl.uniformMatrix4fv(A.m, false, flip ? mul(new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 2 * floor, 0, 1]), m) : m);
          gl.uniform3fv(A.base, o.base ?? [0.008, 0.008, 0.012]); gl.uniform1f(A.metal, o.metal ?? 0); gl.uniform1f(A.glow, o.glow ?? 0); gl.uniform1f(A.alpha, o.alpha ?? 1); gl.uniform1f(A.sheen, o.sheen ?? 0);
          gl.uniform4fv(A.grad, o.grad ?? [0, 0, 1, 0]); gl.uniform1f(A.tinted, o.tint ? o.tinted ?? 1 : 0); gl.uniform3fv(A.tint, o.tint ?? [1, 1, 1]);
          gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0);
        }
      };
      if (floor !== undefined) { draw(true); gl.clear(gl.DEPTH_BUFFER_BIT); }
      draw(false);
      gl.disableVertexAttribArray(1); gl.frontFace(gl.CCW);
      if (this.lights.length) {
        gl.useProgram(B.p); gl.uniformMatrix4fv(B.vp, false, cam.vp); gl.uniform3fv(B.rx, cam.x); gl.uniform3fv(B.ry, cam.y); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.depthMask(false); gl.blendFunc(gl.ONE, gl.ONE);
        for (const [at, s, k, a, b] of this.lights) { gl.uniform3fv(B.at, at); gl.uniform2fv(B.size, Array.isArray(s) ? s : [s, s]); gl.uniform1f(B.k, k); gl.uniform3fv(B.a, a); gl.uniform3fv(B.b, b); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
        gl.depthMask(true); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
    },
  };
  return kitOut;
}

// Runs a scene inside `box`. `draw(k, w, h, now)` returns true while something still moves.
// If the phone has no WebGL, or it goes away, the box keeps its still picture.
export function show(box, draw) {
  const canvas = document.createElement('canvas'); canvas.setAttribute('aria-hidden', 'true');
  const k = kit(canvas); if (!k) return null;
  box.append(canvas); box.classList.add('live');
  let raf = 0, seen = true, dead = false, was = 0, slow = 0, count = 0, spent = 0;
  const run = (now) => {
    raf = 0; if (dead || !seen || document.hidden) { was = 0; return; }
    const [w, h] = k.size(); if (!w || !h) return;
    if (was) { count++; spent += now - was; if (now - was > 34) slow++; if (count >= 24 || spent > 4000) { if (slow > count / 2 && !k.coarser() && spent / count > 110) { canvas.dispatchEvent(new Event('webglcontextlost')); return; } count = slow = spent = 0; } } // a phone that cannot keep up gets the still picture
    was = now;
    if (draw(k, w, h, now)) raf = requestAnimationFrame(run); else was = 0;
  };
  const wake = () => { if (!raf && !dead) raf = requestAnimationFrame(run); };
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; wake(); }, { rootMargin: '10%' }) : null; io?.observe(box);
  const ro = 'ResizeObserver' in window ? new ResizeObserver(wake) : null; ro?.observe(box);
  const vis = () => wake(); document.addEventListener('visibilitychange', vis);
  const off = () => { if (dead) return; dead = true; cancelAnimationFrame(raf); io?.disconnect(); ro?.disconnect(); document.removeEventListener('visibilitychange', vis); box.classList.remove('live'); canvas.remove(); };
  canvas.addEventListener('webglcontextlost', off);
  wake();
  return { wake, stop() { off(); k.gl.getExtension('WEBGL_lose_context')?.loseContext(); }, canvas };
}
