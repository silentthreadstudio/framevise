// morph.js: turns one filled path into another. No dependency. Everything is a pure function of p, 0 to 1.
//   const f = ownMorph(pathA, pathB, { fat, lag, turn, hole });   element.setAttribute('d', f(p))   fill-rule: evenodd
// A straight-line morph moves points. This one moves lengths and bends: every small edge keeps its length, every bend
// opens or closes on its own, and the outline is put back together from them. Arms swing in arcs and do not shrink.
((root) => {
  const { hypot, atan2, cos, sin, PI, max, min, abs, sqrt, exp, floor, ceil, round } = Math,
    TAU = 2 * PI;
  const mix = (a, b, p) => a + (b - a) * p,
    wrap = (a) => a - TAU * round(a / TAU),
    clamp = (p) => min(1, max(0, p));

  // ---- reading a path into closed outlines of cubic pieces
  function parse(d) {
    const tok = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g),
      out = [];
    let i = 0,
      c,
      x = 0,
      y = 0,
      sx = 0,
      sy = 0,
      cur;
    const n = () => +tok[i++],
      line = (X, Y) => {
        if (hypot(X - x, Y - y) > 1e-6)
          cur.push([
            x,
            y,
            mix(x, X, 1 / 3),
            mix(y, Y, 1 / 3),
            mix(x, X, 2 / 3),
            mix(y, Y, 2 / 3),
            X,
            Y,
          ]);
        x = X;
        y = Y;
      };
    while (i < tok.length) {
      if (/[a-zA-Z]/.test(tok[i])) c = tok[i++];
      const r = c === c.toLowerCase(),
        ox = r ? x : 0,
        oy = r ? y : 0;
      switch (c.toUpperCase()) {
        case "M":
          x = sx = ox + n();
          y = sy = oy + n();
          cur = [];
          out.push(cur);
          c = r ? "l" : "L";
          break;
        case "L":
          line(ox + n(), oy + n());
          break;
        case "H":
          line(ox + n(), y);
          break;
        case "V":
          line(x, oy + n());
          break;
        case "C": {
          const q = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()];
          cur.push([x, y, ...q]);
          x = q[4];
          y = q[5];
          break;
        }
        case "Q": {
          const a = ox + n(),
            b = oy + n(),
            X = ox + n(),
            Y = oy + n();
          cur.push([
            x,
            y,
            mix(x, a, 2 / 3),
            mix(y, b, 2 / 3),
            mix(X, a, 2 / 3),
            mix(Y, b, 2 / 3),
            X,
            Y,
          ]);
          x = X;
          y = Y;
          break;
        }
        case "Z":
          line(sx, sy);
          break;
        default:
          throw Error("path command not supported: " + c);
      }
    }
    return out.filter((k) => k.length).map(outline);
  }
  const at = (s, t) => {
    const u = 1 - t,
      a = u * u * u,
      b = 3 * u * u * t,
      c = 3 * u * t * t,
      e = t * t * t;
    return [a * s[0] + b * s[2] + c * s[4] + e * s[6], a * s[1] + b * s[3] + c * s[5] + e * s[7]];
  };
  const area = (P) => {
    let a = 0;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++)
      a += P[j][0] * P[i][1] - P[i][0] * P[j][1];
    return a / 2;
  };
  function centre(P) {
    let a = 0,
      x = 0,
      y = 0;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const k = P[j][0] * P[i][1] - P[i][0] * P[j][1];
      a += k;
      x += (P[j][0] + P[i][0]) * k;
      y += (P[j][1] + P[i][1]) * k;
    }
    return abs(a) < 1e-9 ? P[0] : [x / (3 * a), y / (3 * a)];
  }
  // an outline knows its length, the point at any distance along it, and where its corners are
  function outline(seg) {
    const STEPS = 24;
    let pts = seg.flatMap((s) => Array.from({ length: STEPS }, (_, k) => at(s, k / STEPS)));
    if (area(pts) < 0) {
      seg = seg
        .slice()
        .reverse()
        .map((s) => [s[6], s[7], s[4], s[5], s[2], s[3], s[0], s[1]]);
      pts = seg.flatMap((s) => Array.from({ length: STEPS }, (_, k) => at(s, k / STEPS)));
    }
    const cum = [0];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      cum.push(cum[i] + hypot(b[0] - a[0], b[1] - a[1]));
    }
    const len = cum[pts.length],
      c = centre(pts),
      corners = [];
    seg.forEach((s, k) => {
      const q = seg[(k + seg.length - 1) % seg.length],
        a = at(q, 0.98),
        b = at(s, 0.02),
        t = wrap(atan2(b[1] - s[1], b[0] - s[0]) - atan2(s[1] - a[1], s[0] - a[0]));
      if (abs(t) > 0.35)
        corners.push({ s: cum[k * STEPS] / len, turn: t, x: s[0] - c[0], y: s[1] - c[1] });
    });
    const point = (u) => {
      u = (u - floor(u)) * len;
      let lo = 0,
        hi = pts.length;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cum[m] <= u) lo = m;
        else hi = m;
      }
      const f = (u - cum[lo]) / (cum[lo + 1] - cum[lo] || 1);
      return at(seg[floor(lo / STEPS)], ((lo % STEPS) + f) / STEPS);
    };
    return { len, area: area(pts), c, corners, point, size: sqrt(area(pts)) };
  }

  // ---- which place on A becomes which place on B: corners look for corners with the same bend, then distances along the edge
  function match(A, B, turn) {
    const a = A.corners,
      b = B.corners,
      ct = cos(turn),
      st = sin(turn),
      gap = (p, q) => {
        const d = q - p;
        return d - floor(d - 1e-9);
      };
    const cost = (i, j) => {
      const p = a[i],
        q = b[j];
      return (
        1.2 * abs(p.turn - q.turn) +
        1.1 *
          hypot(
            (p.x * ct - p.y * st) / A.size - q.x / B.size,
            (p.x * st + p.y * ct) / A.size - q.y / B.size,
          )
      );
    };
    const skip = (k, i, j) => {
      let c = 0;
      for (let m = i + 1; m < j; m++) c += 0.35 + 0.5 * abs(k[m % k.length].turn);
      return c;
    };
    let best = { c: 1 / 0 };
    for (let i0 = 0; i0 < a.length; i0++)
      for (let j0 = 0; j0 < b.length; j0++) {
        // the ring is cut open at each possible pair
        const D = {},
          from = {};
        D["0,0"] = cost(i0, j0);
        for (let i = 1; i <= a.length; i++)
          for (let j = 1; j <= b.length; j++) {
            if ((i === a.length) !== (j === b.length)) continue;
            let m = 1 / 0,
              w;
            for (let k = 0; k < i; k++)
              for (let l = 0; l < j; l++) {
                const o = D[k + "," + l];
                if (o === undefined) continue;
                const ga = gap(a[(i0 + k) % a.length].s, a[(i0 + i) % a.length].s),
                  gb = gap(b[(j0 + l) % b.length].s, b[(j0 + j) % b.length].s),
                  v = o + skip(a, i0 + k, i0 + i) + skip(b, j0 + l, j0 + j) + 0.8 * abs(ga - gb);
                if (v < m) {
                  m = v;
                  w = [k, l];
                }
              }
            D[i + "," + j] =
              m + (i === a.length ? 0 : cost((i0 + i) % a.length, (j0 + j) % b.length));
            from[i + "," + j] = w;
          }
        const c = D[a.length + "," + b.length];
        if (c < best.c) {
          const pairs = [];
          let w = from[a.length + "," + b.length];
          while (w) {
            pairs.unshift([a[(i0 + w[0]) % a.length].s, b[(j0 + w[1]) % b.length].s]);
            w = from[w + ""];
          }
          best = { c, pairs };
        }
      }
    if (best.pairs) return best.pairs;
    const N = 96,
      P = [],
      Q = [];
    for (let i = 0; i < N; i++) {
      const p = A.point(i / N),
        q = B.point(i / N),
        x = p[0] - A.c[0],
        y = p[1] - A.c[1];
      P.push([(x * ct - y * st) / A.size, (x * st + y * ct) / A.size]);
      Q.push([(q[0] - B.c[0]) / B.size, (q[1] - B.c[1]) / B.size]);
    }
    let bs = 0,
      bc = 1 / 0;
    for (let s = 0; s < N; s++) {
      let c = 0;
      for (let i = 0; i < N; i++) {
        const q = Q[(i + s) % N];
        c += (P[i][0] - q[0]) ** 2 + (P[i][1] - q[1]) ** 2;
      }
      if (c < bc) {
        bc = c;
        bs = s;
      }
    }
    return [[0, bs / N]];
  }

  // ---- one outline into one outline
  function ring(A, B, o) {
    const pairs = match(A, B, o.turn || 0),
      P = [],
      Q = [],
      step = max(A.len, B.len) / (o.points || 260);
    pairs.forEach(([a0, b0], k) => {
      const [a1, b1] = pairs[(k + 1) % pairs.length],
        one = pairs.length === 1,
        ga = one ? 1 : a1 - a0 - floor(a1 - a0),
        gb = one ? 1 : b1 - b0 - floor(b1 - b0);
      const cut = [0, 1];
      for (const [K, s0, g] of [
        [A.corners, a0, ga],
        [B.corners, b0, gb],
      ])
        for (const c of K) {
          const f = (c.s - s0 - floor(c.s - s0)) / g;
          if (f > 1e-4 && f < 1 - 1e-4) cut.push(f);
        }
      cut.sort((x, y) => x - y);
      for (let i = 0; i + 1 < cut.length; i++) {
        const n = max(1, ceil(((cut[i + 1] - cut[i]) * max(ga * A.len, gb * B.len)) / step));
        for (let j = 0; j < n; j++) {
          const f = mix(cut[i], cut[i + 1], j / n);
          P.push(A.point(a0 + f * ga));
          Q.push(B.point(b0 + f * gb));
        }
      }
    });
    const n = P.length,
      edge = (R) => {
        const l = [],
          h = [];
        for (let i = 0; i < n; i++) {
          const a = R[i],
            b = R[(i + 1) % n];
          l.push(hypot(b[0] - a[0], b[1] - a[1]));
          h.push(atan2(b[1] - a[1], b[0] - a[0]));
        }
        return { l, h, t: h.map((v, i) => wrap(v - h[(i + n - 1) % n])) };
      };
    const a = edge(P),
      b = edge(Q),
      cP = centre(P),
      cQ = centre(Q),
      aP = area(P),
      aQ = area(Q);
    const angle = (R, cr, S, cs) => {
      let x = 0,
        y = 0;
      for (let i = 0; i < n; i++) {
        const p = R[i][0] - cr[0],
          q = R[i][1] - cr[1],
          u = S[i][0] - cs[0],
          v = S[i][1] - cs[1];
        x += p * u + q * v;
        y += p * v - q * u;
      }
      return atan2(y, x);
    };
    let spin = angle(P, cP, Q, cQ);
    if (o.turn) spin += TAU * round((o.turn - spin) / TAU);
    // gravity: what sits lower on B starts later
    let lo = 1 / 0,
      hi = -1 / 0;
    for (const q of Q) {
      lo = min(lo, q[1]);
      hi = max(hi, q[1]);
    }
    const late = Q.map((q) => (o.lag || 0) * ((q[1] - lo) / (hi - lo || 1)) ** 2);
    const raw = (p) => {
      const T = new Array(n),
        L = new Array(n);
      let sum = 0,
        len = 0;
      for (let i = 0; i < n; i++) {
        let q = p;
        if (o.lag) {
          q = clamp((p - late[i]) / (1 - late[i]));
          q = mix(q, q * q * (3 - 2 * q), 0.5);
        }
        T[i] = mix(a.t[i], b.t[i], q);
        L[i] = mix(a.l[i], b.l[i], q);
        sum += T[i];
        len += L[i];
      }
      const fat = (o.fat || 0) * len * 4 * p * (1 - p);
      let t = T;
      if (fat > 1e-6) {
        t = new Array(n).fill(0); // bends are spread along the edge: corners turn round, the big shape stays
        const s = [0];
        for (let i = 0; i < n; i++) s.push(s[i] + L[i]);
        for (let i = 0; i < n; i++) {
          if (!T[i]) continue;
          const w = [];
          let W = 0;
          for (const dir of [0, 1])
            for (let k = dir ? 1 : 0; k < n / 2; k++) {
              const j = dir ? (i - k + n) % n : (i + k) % n,
                D = abs(s[j] - s[i]),
                g = min(D, len - D);
              if (g > 3 * fat) break;
              const v = exp((-g * g) / (2 * fat * fat)) * (L[j] + L[(j + n - 1) % n]);
              w.push(j, v);
              W += v;
            }
          for (let k = 0; k < w.length; k += 2) t[w[k]] += (T[i] * w[k + 1]) / (W || 1);
        }
      }
      const fix = (TAU - sum) / n,
        C = [],
        S = [];
      let h = 0;
      for (let i = 0; i < n; i++) {
        h += t[i] + fix;
        C.push(cos(h));
        S.push(sin(h));
      }
      let E = 0,
        F = 0,
        G = 0,
        U = 0,
        V = 0;
      const w = L.map((l, i) => abs(a.l[i] - b.l[i]) + 0.02 * l + 1e-9); // close the ring: spread the error over the edges that change most
      for (let i = 0; i < n; i++) {
        E += w[i] * C[i] * C[i];
        F += w[i] * C[i] * S[i];
        G += w[i] * S[i] * S[i];
        U += L[i] * C[i];
        V += L[i] * S[i];
      }
      const det = E * G - F * F || 1e-9,
        x = (-U * G + V * F) / det,
        y = (-V * E + U * F) / det,
        R = [];
      let X = 0,
        Y = 0;
      for (let i = 0; i < n; i++) {
        R.push([X, Y]);
        const l = L[i] + w[i] * (x * C[i] + y * S[i]);
        X += l * C[i];
        Y += l * S[i];
      }
      return R;
    };
    return (p) => {
      if (p <= 0) return P;
      if (p >= 1) return Q;
      const R = raw(p),
        c = centre(R),
        ar = area(R),
        s = o.volume === false || ar < 1 ? 1 : min(1.35, max(0.75, sqrt(mix(aP, aQ, p) / ar))); // the filled area goes evenly from A to B
      const r0 = angle(P, cP, R, c),
        r1 = angle(Q, cQ, R, c),
        rot = p * spin - r0 - p * wrap(r1 + spin - r0),
        k = s * cos(rot),
        m = s * sin(rot),
        bow = (o.arc || 0) * sin(PI * p);
      const tx = mix(cP[0], cQ[0], p) + bow * (cQ[1] - cP[1]),
        ty = mix(cP[1], cQ[1], p) - bow * (cQ[0] - cP[0]);
      return R.map((q) => {
        const x = q[0] - c[0],
          y = q[1] - c[1];
        return [tx + x * k - y * m, ty + x * m + y * k];
      });
    };
  }

  // ---- soft fields: signed distance to outlines on a grid, and the line where the distance is `level`
  function distance(polys, g) {
    const F = new Float64Array(g.w * g.h).fill(1e9),
      D = new Float64Array(g.w * g.h);
    for (const P of polys) {
      D.fill(1e18);
      const inside = new Uint8Array(g.w * g.h);
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const ax = P[j][0],
          ay = P[j][1],
          ex = P[i][0] - ax,
          ey = P[i][1] - ay,
          ee = ex * ex + ey * ey || 1e-12;
        for (let v = 0, k = 0; v < g.h; v++) {
          const y = g.y + v * g.s - ay,
            cross = ay > ay + y !== P[i][1] > ay + y,
            xc = cross ? ax + (ex * y) / ey : 0;
          for (let u = 0; u < g.w; u++, k++) {
            const x = g.x + u * g.s - ax,
              t = min(1, max(0, (x * ex + y * ey) / ee)),
              q = x - t * ex,
              r = y - t * ey,
              d = q * q + r * r;
            if (d < D[k]) D[k] = d;
            if (cross && x + ax < xc) inside[k] ^= 1;
          }
        }
      }
      for (let k = 0; k < F.length; k++) {
        const d = inside[k] ? -sqrt(D[k]) : sqrt(D[k]);
        if (d < F[k]) F[k] = d;
      }
    }
    return F;
  }
  function level(F, g, z) {
    const next = new Map(),
      at = new Map(),
      cut = (i, j) => {
        const key = i * 4 + (j - i === 1 ? 0 : 1);
        if (!at.has(key)) {
          const a = F[i] - z,
            b = F[j] - z,
            t = a / (a - b),
            x = i % g.w,
            y = floor(i / g.w);
          at.set(
            key,
            j - i === 1
              ? [g.x + (x + t) * g.s, g.y + y * g.s]
              : [g.x + x * g.s, g.y + (y + t) * g.s],
          );
        }
        return key;
      };
    for (let v = 0; v + 1 < g.h; v++)
      for (let u = 0; u + 1 < g.w; u++) {
        const i = v * g.w + u,
          c = [F[i] < z, F[i + 1] < z, F[i + g.w + 1] < z, F[i + g.w] < z],
          e = [
            () => cut(i, i + 1),
            () => cut(i + 1, i + g.w + 1),
            () => cut(i + g.w, i + g.w + 1),
            () => cut(i, i + g.w),
          ],
          In = [],
          Out = [];
        for (let k = 0; k < 4; k++) {
          const n = (k + 1) % 4;
          if (c[k] && !c[n]) Out.push(k);
          if (!c[k] && c[n]) In.push(k);
        }
        if (In.length === 1) next.set(e[Out[0]](), e[In[0]]());
        else if (In.length === 2) {
          const mid = (F[i] + F[i + 1] + F[i + g.w] + F[i + g.w + 1]) / 4 < z;
          for (const o of Out) next.set(e[o](), e[mid ? (o + 1) % 4 : (o + 3) % 4]());
        }
      }
    const rings = [];
    while (next.size) {
      let k = next.keys().next().value;
      const R = [];
      while (next.has(k)) {
        R.push(at.get(k));
        const n = next.get(k);
        next.delete(k);
        k = n;
      }
      if (R.length > 5) rings.push(R);
    }
    return rings;
  }

  // ---- one outline into many (or many into one, played backwards): cut into fair shares, pull apart, skin between them until it snaps
  function shares(P, seeds, want) {
    const w = seeds.map(() => 0),
      clip = (i) =>
        seeds.reduce((R, s, j) => {
          if (j === i || !R.length) return R;
          const q = seeds[i],
            nx = s[0] - q[0],
            ny = s[1] - q[1],
            k = (s[0] ** 2 + s[1] ** 2 - q[0] ** 2 - q[1] ** 2 + w[i] - w[j]) / 2,
            f = (p) => p[0] * nx + p[1] * ny - k,
            O = [];
          for (let a = 0; a < R.length; a++) {
            const p = R[a],
              r = R[(a + 1) % R.length],
              u = f(p),
              v = f(r);
            if (u <= 0) O.push(p);
            if (u < 0 !== v < 0 && u !== v)
              O.push([mix(p[0], r[0], u / (u - v)), mix(p[1], r[1], u / (u - v))]);
          }
          return O;
        }, P);
    const tot = area(P),
      sum = want.reduce((x, y) => x + y);
    let R;
    for (let k = 0; k < 200; k++) {
      R = seeds.map((_, i) => clip(i));
      R.forEach((r, i) => {
        w[i] += 0.6 * ((want[i] / sum) * tot - (r.length ? area(r) : 0));
      });
    }
    return R;
  }
  const poly = (P) =>
    outline(
      P.map((p, i) => {
        const q = P[(i + 1) % P.length];
        return [...p, ...p, ...q, ...q];
      }).filter((s) => hypot(s[6] - s[0], s[7] - s[1]) > 1e-3),
    );
  function split(A, Bs, o) {
    const P = Array.from({ length: 200 }, (_, i) => A.point(i / 200)),
      tot = Bs.reduce((s, b) => s + b.area, 0),
      cb = [0, 1].map((k) => Bs.reduce((s, b) => s + b.c[k] * b.area, 0) / tot),
      r = (b) => hypot(b.c[0] - cb[0], b.c[1] - cb[1]) + b.size / 2,
      k = (0.8 * A.size) / max(...Bs.map(r));
    const parts = shares(
        P,
        Bs.map((b) => [A.c[0] + (b.c[0] - cb[0]) * k, A.c[1] + (b.c[1] - cb[1]) * k]),
        Bs.map((b) => b.area),
      ).map((R, i) => ring(poly(R), Bs[i], { fat: o.fat ?? 0.09, points: 90 })),
      skin = o.skin ?? 0.16 * A.size;
    return (p) => {
      const R = parts.map((f) => f(p)),
        r = skin * (1 - clamp((p - 0.45) / 0.4)) + 0.01,
        all = R.flat(),
        m = r + 8,
        g = { s: o.grid || 1.5 },
        xs = all.map((q) => q[0]),
        ys = all.map((q) => q[1]);
      g.x = min(...xs) - m;
      g.y = min(...ys) - m;
      g.w = ceil((max(...xs) + m - g.x) / g.s);
      g.h = ceil((max(...ys) + m - g.y) / g.s);
      const F = distance(level(distance(R, g), g, r), g),
        want = mix(A.area, tot, p);
      let a = -r - 5,
        b = -r + 5;
      const size = (z) => level(F, g, z).reduce((s, q) => s + abs(area(q)), 0);
      for (let i = 0; i < 9; i++) {
        const c = (a + b) / 2;
        if (size(c) < want) a = c;
        else b = c;
      }
      const out = level(F, g, (a + b) / 2);
      // holes: those of the single shape close early, those of the parts open late and travel with their part
      const pin = (h, q, dx, dy) => {
        if (q < 1) {
          const s = sqrt(1 - q * q);
          out.push(
            Array.from({ length: 90 }, (_, i) => h.point(i / 90)).map((r) => [
              h.c[0] + (r[0] - h.c[0]) * s + dx,
              h.c[1] + (r[1] - h.c[1]) * s + dy,
            ]),
          );
        }
      };
      for (const h of o.holesA) pin(h, p / 0.4, 0, 0);
      for (const [h, i] of o.holesB) {
        const c = centre(R[i]);
        pin(h, (1 - p) / 0.3, c[0] - Bs[i].c[0], c[1] - Bs[i].c[1]);
      }
      return out;
    };
  }

  const write = (rings) =>
    rings
      .map((R) => "M" + R.map((p) => p[0].toFixed(2) + " " + p[1].toFixed(2)).join("L") + "Z")
      .join("");
  function ownMorph(da, db, o = {}) {
    const A = parse(da).sort((x, y) => y.area - x.area),
      B = parse(db).sort((x, y) => y.area - x.area),
      inside = (h, k) => {
        const [x, y] = h.point(0);
        let c = false;
        for (let i = 0; i < 200; i++) {
          const a = k.point(i / 200),
            b = k.point((i + 1) / 200);
          if (a[1] > y !== b[1] > y && x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]))
            c = !c;
        }
        return c;
      };
    const sort = (K) => {
        const out = [],
          hole = [];
        for (const k of K) (out.some((u) => inside(k, u)) ? hole : out).push(k);
        return [out, hole];
      },
      [oa, ha] = sort(A),
      [ob, hb] = sort(B);
    const ends = (f) => (p) => (p <= 0 ? da : p >= 1 ? db : write(f(p)));
    const many = (one, h1, all, h2) =>
      split(one, all, {
        ...o,
        holesA: h1,
        holesB: h2.map((h) => [h, all.findIndex((k) => inside(h, k))]),
      });
    if (oa.length === 1 && ob.length > 1) return ends(many(oa[0], ha, ob, hb));
    if (ob.length === 1 && oa.length > 1) {
      const f = many(ob[0], hb, oa, ha);
      return ends((p) => f(1 - p));
    }
    const outer = oa.map((k, i) => ring(k, ob[i], o)),
      n = max(ha.length, hb.length),
      close = o.hole ?? 0.7;
    // a hole without a partner turns into a small oval, as wide or as tall as the other outline, while it closes to a point (or opens from one)
    const small = (h, k, K) => {
      let w = 0,
        t = 0;
      for (let i = 0; i < 90; i++) {
        const q = k.point(i / 90);
        w = max(w, abs(q[0] - k.c[0]));
        t = max(t, abs(q[1] - k.c[1]));
      }
      const r = sqrt(min(1.8, max(0.55, w / t))),
        s = 0.32 * h.size,
        c = [k.c[0] + h.c[0] - K.c[0], k.c[1] + h.c[1] - K.c[1]],
        v = (4 / 3) * (sqrt(2) - 1),
        X = s * r,
        Y = s / r;
      return parse(
        `M${c[0] - X} ${c[1]}C${c[0] - X} ${c[1] - v * Y} ${c[0] - v * X} ${c[1] - Y} ${c[0]} ${c[1] - Y}C${c[0] + v * X} ${c[1] - Y} ${c[0] + X} ${c[1] - v * Y} ${c[0] + X} ${c[1]}C${c[0] + X} ${c[1] + v * Y} ${c[0] + v * X} ${c[1] + Y} ${c[0]} ${c[1] + Y}C${c[0] - v * X} ${c[1] + Y} ${c[0] - X} ${c[1] + v * Y} ${c[0] - X} ${c[1]}Z`,
      )[0];
    };
    const holes = Array.from({ length: n }, (_, i) => {
      if (ha[i] && hb[i]) return ring(ha[i], hb[i], o);
      const back = !ha[i],
        h = ha[i] || hb[i],
        f = ring(h, small(h, back ? oa[0] : ob[0], back ? ob[0] : oa[0]), { ...o, volume: false });
      return (p) => {
        const q = (back ? 1 - p : p) / close;
        if (q >= 1) return null;
        const R = f(q),
          c = centre(R),
          s = sqrt(1 - q * q);
        return R.map((r) => [mix(c[0], r[0], s), mix(c[1], r[1], s)]);
      };
    });
    return ends((p) => [...outer, ...holes].map((f) => f(p)).filter(Boolean));
  }
  root.ownMorph = ownMorph;
})(typeof window === "undefined" ? globalThis : window);
