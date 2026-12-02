(function (global) {
  const MAX_SIDE = 1600;
  const MIN_WORK = 1200;
  const EPS = [1.5, 1, 0.7, 0.45, 0.28];
  const MIN_AREA = [30, 16, 8, 4, 2];
  const THRESHOLD = 0.45;
  const CORNER_COS = 0.7;
  const NONE = 255;
  const MIN_SHARE = 0.004;
  const MERGE_DIST = 36;
  const EDGE_DIFF = 60;
  const EDGE_FRAC = 0.7;
  const BLEND_DIST = 22;

  const tick = () => new Promise((r) => setTimeout(r, 0));

  function hex2(v) {
    return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  }

  function medianCut(samples, k) {
    let boxes = [samples];
    while (boxes.length < k) {
      let bi = -1;
      let best = 0;
      let axis = 0;
      boxes.forEach((b, i) => {
        if (b.length < 2) return;
        let lo = [255, 255, 255];
        let hi = [0, 0, 0];
        b.forEach((p) => {
          for (let c = 0; c < 3; c++) {
            if (p[c] < lo[c]) lo[c] = p[c];
            if (p[c] > hi[c]) hi[c] = p[c];
          }
        });
        for (let c = 0; c < 3; c++) {
          const score = (hi[c] - lo[c]) * Math.sqrt(b.length);
          if (score > best) {
            best = score;
            bi = i;
            axis = c;
          }
        }
      });
      if (bi < 0) break;
      const b = boxes[bi].slice().sort((p, q) => p[axis] - q[axis]);
      const mid = b.length >> 1;
      boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
    }
    return boxes.map((b) => {
      const s = [0, 0, 0];
      b.forEach((p) => {
        s[0] += p[0];
        s[1] += p[1];
        s[2] += p[2];
      });
      return s.map((v) => v / b.length);
    });
  }

  function nearest(centers, r, g, b) {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < centers.length; i++) {
      const c = centers[i];
      const d = (c[0] - r) * (c[0] - r) + (c[1] - g) * (c[1] - g) + (c[2] - b) * (c[2] - b);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  function segDist(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dz = b[2] - a[2];
    const l2 = dx * dx + dy * dy + dz * dz;
    let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy, p[2] - a[2] - t * dz);
  }

  function isBlend(list, i) {
    for (let a = 0; a < list.length; a++) {
      if (a === i) continue;
      for (let b = a + 1; b < list.length; b++) {
        if (b === i) continue;
        if (segDist(list[i], list[a], list[b]) < BLEND_DIST) return true;
      }
    }
    return false;
  }

  function quantize(data, w, h, k) {
    const n = w * h;
    const step = Math.max(1, Math.floor(n / 40000));
    const samples = [];
    for (let i = 0; i < n; i += step) {
      if (data[i * 4 + 3] >= 128) samples.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
    }
    const labels = new Uint8Array(n).fill(NONE);
    if (!samples.length) return { labels, palette: [] };

    let centers = medianCut(samples, k);
    for (let it = 0; it < 4; it++) {
      const sum = centers.map(() => [0, 0, 0, 0]);
      samples.forEach((p) => {
        const j = nearest(centers, p[0], p[1], p[2]);
        sum[j][0] += p[0];
        sum[j][1] += p[1];
        sum[j][2] += p[2];
        sum[j][3]++;
      });
      centers = centers.map((c, j) => (sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c));
    }

    let total = 0;
    for (let i = 0; i < n; i++) if (data[i * 4 + 3] >= 128) total++;
    const cache = new Int16Array(32768).fill(-1);
    const nearestKey = (r, g, b, list) => nearest(list, (r >> 3 << 3) | (r >> 5), (g >> 3 << 3) | (g >> 5), (b >> 3 << 3) | (b >> 5));

    const edgeMask = new Uint8Array(n);
    const diff = (a, b) => Math.abs(data[a * 4] - data[b * 4]) + Math.abs(data[a * 4 + 1] - data[b * 4 + 1]) + Math.abs(data[a * 4 + 2] - data[b * 4 + 2]);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (diff(i, i - 1) > EDGE_DIFF || diff(i, i + 1) > EDGE_DIFF || diff(i, i - w) > EDGE_DIFF || diff(i, i + w) > EDGE_DIFF) edgeMask[i] = 1;
      }
    }

    const countAll = (list) => {
      cache.fill(-1);
      const counts = new Array(list.length).fill(0);
      const edges = new Array(list.length).fill(0);
      for (let i = 0; i < n; i++) {
        if (data[i * 4 + 3] < 128) continue;
        const r = data[i * 4];
        const g = data[i * 4 + 1];
        const b = data[i * 4 + 2];
        const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        let j = cache[key];
        if (j < 0) {
          j = nearestKey(r, g, b, list);
          cache[key] = j;
        }
        counts[j]++;
        edges[j] += edgeMask[i];
      }
      return { counts, edges };
    };

    let stat = countAll(centers);
    let counts = stat.counts;
    let entries = centers.map((c, i) => ({ c, n: counts[i] })).filter((e) => e.n > 0);
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const absorb = (keep, drop) => {
      const t = keep.n + drop.n;
      keep.c = [
        (keep.c[0] * keep.n + drop.c[0] * drop.n) / t,
        (keep.c[1] * keep.n + drop.c[1] * drop.n) / t,
        (keep.c[2] * keep.n + drop.c[2] * drop.n) / t
      ];
      keep.n = t;
    };
    while (entries.length > 1) {
      let small = 0;
      for (let i = 1; i < entries.length; i++) if (entries[i].n < entries[small].n) small = i;
      let pa = -1;
      let pb = -1;
      let pd = Infinity;
      for (let i = 0; i < entries.length; i++) {
        for (let j = i + 1; j < entries.length; j++) {
          const d = dist(entries[i].c, entries[j].c);
          if (d < pd) {
            pd = d;
            pa = i;
            pb = j;
          }
        }
      }
      if (entries[small].n < total * MIN_SHARE) {
        let best = -1;
        let bd = Infinity;
        for (let j = 0; j < entries.length; j++) {
          if (j === small) continue;
          const d = dist(entries[small].c, entries[j].c);
          if (d < bd) {
            bd = d;
            best = j;
          }
        }
        absorb(entries[best], entries[small]);
        entries.splice(small, 1);
      } else if (pd < MERGE_DIST) {
        const keep = entries[pa].n >= entries[pb].n ? pa : pb;
        const drop = keep === pa ? pb : pa;
        absorb(entries[keep], entries[drop]);
        entries.splice(drop, 1);
      } else {
        break;
      }
    }
    centers = entries.map((e) => e.c);

    stat = countAll(centers);
    while (centers.length > 1) {
      let worst = -1;
      let wf = EDGE_FRAC;
      for (let i = 0; i < centers.length; i++) {
        const f = stat.counts[i] ? stat.edges[i] / stat.counts[i] : 1;
        if (f > wf && isBlend(centers, i)) {
          wf = f;
          worst = i;
        }
      }
      if (worst < 0) break;
      centers.splice(worst, 1);
      stat = countAll(centers);
    }

    counts = stat.counts;
    cache.fill(-1);
    const edge = new Float64Array(centers.length);
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 128) continue;
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let j = cache[key];
      if (j < 0) {
        j = nearestKey(r, g, b, centers);
        cache[key] = j;
      }
      labels[i] = j;
      const x = i % w;
      const y = (i / w) | 0;
      edge[j] += Math.min(x, w - 1 - x, y, h - 1 - y);
    }

    const ids = counts.map((c, i) => i).filter((i) => counts[i] > 0);
    const first = ids.reduce((a, b) => (counts[b] > counts[a] ? b : a), ids[0]);
    const rest = ids.filter((i) => i !== first).sort((a, b) => edge[a] / counts[a] - edge[b] / counts[b]);
    const order = [first].concat(rest);
    const rank = new Uint8Array(centers.length);
    order.forEach((old, r) => {
      rank[old] = r;
    });
    for (let i = 0; i < n; i++) {
      if (labels[i] !== NONE) labels[i] = rank[labels[i]];
    }
    const palette = order.map((o) => "#" + hex2(centers[o][0]) + hex2(centers[o][1]) + hex2(centers[o][2]));
    return { labels, palette };
  }

  function modeFilter(labels, w, h) {
    const out = labels.slice();
    const l = new Uint8Array(9);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const c0 = labels[i];
        l[0] = labels[i - w - 1];
        l[1] = labels[i - w];
        l[2] = labels[i - w + 1];
        l[3] = labels[i - 1];
        l[4] = c0;
        l[5] = labels[i + 1];
        l[6] = labels[i + w - 1];
        l[7] = labels[i + w];
        l[8] = labels[i + w + 1];
        let best = c0;
        let bc = 0;
        for (let j = 0; j < 9; j++) {
          let c = 0;
          for (let m = 0; m < 9; m++) if (l[m] === l[j]) c++;
          if (c > bc || (c === bc && l[j] === c0)) {
            bc = c;
            best = l[j];
          }
        }
        out[i] = best;
      }
    }
    return out;
  }

  function blur(f, t, W, H) {
    for (let y = 0; y < H; y++) {
      const row = y * W;
      for (let x = 1; x < W - 1; x++) {
        t[row + x] = (f[row + x - 1] + 2 * f[row + x] + f[row + x + 1]) * 0.25;
      }
    }
    for (let y = 1; y < H - 1; y++) {
      const row = y * W;
      for (let x = 1; x < W - 1; x++) {
        f[row + x] = (t[row + x - W] + 2 * t[row + x] + t[row + x + W]) * 0.25;
      }
    }
  }

  function marching(f, W, H, next, T) {
    const E = W * H;
    next.fill(-1);
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        const a = f[i];
        const b = f[i + 1];
        const c = f[i + W + 1];
        const d = f[i + W];
        const code = (a >= T ? 1 : 0) | (b >= T ? 2 : 0) | (c >= T ? 4 : 0) | (d >= T ? 8 : 0);
        if (code === 0 || code === 15) continue;
        const Te = i;
        const Be = i + W;
        const Le = E + i;
        const Re = E + i + 1;
        switch (code) {
          case 1: next[Le] = Te; break;
          case 2: next[Te] = Re; break;
          case 3: next[Le] = Re; break;
          case 4: next[Re] = Be; break;
          case 5:
            if ((a + b + c + d) / 4 >= T) {
              next[Re] = Te;
              next[Le] = Be;
            } else {
              next[Le] = Te;
              next[Re] = Be;
            }
            break;
          case 6: next[Te] = Be; break;
          case 7: next[Le] = Be; break;
          case 8: next[Be] = Le; break;
          case 9: next[Be] = Te; break;
          case 10:
            if ((a + b + c + d) / 4 >= T) {
              next[Te] = Le;
              next[Be] = Re;
            } else {
              next[Te] = Re;
              next[Be] = Le;
            }
            break;
          case 11: next[Be] = Re; break;
          case 12: next[Re] = Le; break;
          case 13: next[Re] = Te; break;
          case 14: next[Te] = Le; break;
        }
      }
    }
    const point = (id) => {
      if (id < E) {
        const x = id % W;
        const y = (id / W) | 0;
        const t = (T - f[id]) / (f[id + 1] - f[id]);
        return [x + t - 0.5, y - 0.5];
      }
      const j = id - E;
      const x = j % W;
      const y = (j / W) | 0;
      const t = (T - f[j]) / (f[j + W] - f[j]);
      return [x - 0.5, y + t - 0.5];
    };
    const loops = [];
    for (let s = 0; s < 2 * E; s++) {
      if (next[s] < 0) continue;
      const pts = [];
      let cur = s;
      while (cur >= 0 && next[cur] >= 0) {
        pts.push(point(cur));
        const nx = next[cur];
        next[cur] = -1;
        cur = nx;
        if (cur === s) break;
      }
      if (pts.length >= 3) loops.push(pts);
    }
    return loops;
  }

  function areaOf(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[(i + 1) % pts.length];
      a += pts[i][0] * q[1] - q[0] * pts[i][1];
    }
    return a / 2;
  }

  function rdp(pts, eps) {
    const n = pts.length;
    const keep = new Uint8Array(n);
    keep[0] = 1;
    keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [s, e] = stack.pop();
      const ax = pts[s][0];
      const ay = pts[s][1];
      const dx = pts[e][0] - ax;
      const dy = pts[e][1] - ay;
      const len2 = dx * dx + dy * dy;
      let md = 0;
      let mi = -1;
      for (let i = s + 1; i < e; i++) {
        let d;
        if (len2 === 0) {
          d = Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        } else {
          const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2));
          d = Math.hypot(pts[i][0] - (ax + t * dx), pts[i][1] - (ay + t * dy));
        }
        if (d > md) {
          md = d;
          mi = i;
        }
      }
      if (md > eps && mi > 0) {
        keep[mi] = 1;
        stack.push([s, mi], [mi, e]);
      }
    }
    return pts.filter((p, i) => keep[i]);
  }

  function simplifyClosed(pts, eps) {
    if (pts.length < 4) return pts;
    let far = 0;
    let fd = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    const a = rdp(pts.slice(0, far + 1), eps);
    const b = rdp(pts.slice(far).concat([pts[0]]), eps);
    return a.slice(0, -1).concat(b.slice(0, -1));
  }

  function inside(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  function groupLoops(loops) {
    const info = loops.map((pts) => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      pts.forEach((q) => {
        if (q[0] < x0) x0 = q[0];
        if (q[0] > x1) x1 = q[0];
        if (q[1] < y0) y0 = q[1];
        if (q[1] > y1) y1 = q[1];
      });
      return { pts, box: [x0, y0, x1, y1], area: Math.abs(areaOf(pts)), parents: [] };
    });
    info.forEach((a, i) => {
      info.forEach((b, j) => {
        if (i === j || b.area <= a.area) return;
        const bx = b.box;
        const q = a.pts[0];
        if (q[0] < bx[0] || q[0] > bx[2] || q[1] < bx[1] || q[1] > bx[3]) return;
        if (inside(q, b.pts)) a.parents.push(j);
      });
    });
    const groups = new Map();
    info.forEach((a, i) => {
      if (a.parents.length % 2 === 0) {
        groups.set(i, [a.pts]);
      }
    });
    info.forEach((a) => {
      if (a.parents.length % 2 === 1) {
        let best = -1;
        a.parents.forEach((j) => {
          if (info[j].parents.length % 2 === 0 && (best < 0 || info[j].area < info[best].area)) best = j;
        });
        if (best >= 0) groups.get(best).push(a.pts);
      }
    });
    return Array.from(groups.values());
  }

  function snap(v, max) {
    if (v < 0.75) return 0;
    if (v > max - 0.75) return max;
    return v;
  }

  function loopToPath(pts, w, h, sx, sy, p) {
    const V = pts.map((q) => [snap(q[0], w), snap(q[1], h)]);
    const m = V.length;
    const tan = [];
    const corner = [];
    for (let i = 0; i < m; i++) {
      const a = V[(i + m - 1) % m];
      const b = V[i];
      const c = V[(i + 1) % m];
      const ux = b[0] - a[0];
      const uy = b[1] - a[1];
      const vx = c[0] - b[0];
      const vy = c[1] - b[1];
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      const cos = lu && lv ? (ux * vx + uy * vy) / (lu * lv) : 1;
      corner.push(cos < CORNER_COS);
      const tx = c[0] - a[0];
      const ty = c[1] - a[1];
      const tl = Math.hypot(tx, ty) || 1;
      tan.push([tx / tl, ty / tl]);
    }
    const f = (v) => String(+v.toFixed(p));
    const X = (v) => f(v * sx);
    const Y = (v) => f(v * sy);
    let d = "M" + X(V[0][0]) + " " + Y(V[0][1]);
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      const a = V[i];
      const b = V[j];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (corner[i] && corner[j]) {
        d += "L" + X(b[0]) + " " + Y(b[1]);
        continue;
      }
      const k = len / 3;
      const c1 = corner[i] ? a : [a[0] + tan[i][0] * k, a[1] + tan[i][1] * k];
      const c2 = corner[j] ? b : [b[0] - tan[j][0] * k, b[1] - tan[j][1] * k];
      d += "C" + X(c1[0]) + " " + Y(c1[1]) + " " + X(c2[0]) + " " + Y(c2[1]) + " " + X(b[0]) + " " + Y(b[1]);
    }
    return d + "Z";
  }

  async function trace(img, opts, progress) {
    const ow = img.width;
    const oh = img.height;
    const longest = Math.max(ow, oh);
    let f = 1;
    if (longest > MAX_SIDE) f = MAX_SIDE / longest;
    else if (longest < MIN_WORK) f = Math.min(4, MIN_WORK / longest);
    const w = Math.max(1, Math.round(ow * f));
    const h = Math.max(1, Math.round(oh * f));
    const sx = ow / w;
    const sy = oh / h;
    const k = Math.max(2, Math.min(32, Math.round(opts.colors) || 8));
    const detail = Math.max(1, Math.min(5, Math.round(opts.detail) || 3));
    const eps = EPS[detail - 1];
    const minArea = MIN_AREA[detail - 1];

    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(img, 0, 0, w, h);
    const data = cx.getImageData(0, 0, w, h).data;

    let { labels, palette } = quantize(data, w, h, k);
    if (!palette.length) throw new Error("Gambar kosong atau transparan penuh");
    if (detail <= 2) labels = modeFilter(labels, w, h);

    const W = w + 2;
    const H = h + 2;
    const field = new Float32Array(W * H);
    const tmp = new Float32Array(W * H);
    const next = new Int32Array(2 * W * H);
    const parts = [];
    let anchors = 0;
    const p = 2;

    for (let layer = 0; layer < palette.length; layer++) {
      field.fill(0);
      let any = false;
      for (let y = 0; y < h; y++) {
        const row = (y + 1) * W + 1;
        const src = y * w;
        for (let x = 0; x < w; x++) {
          const lab = labels[src + x];
          if (lab !== NONE && lab >= layer) {
            field[row + x] = 1;
            any = true;
          }
        }
      }
      if (any) {
        blur(field, tmp, W, H);
        const loops = marching(field, W, H, next, THRESHOLD);
        const kept = [];
        loops.forEach((pts) => {
          if (Math.abs(areaOf(pts)) < minArea) return;
          const simple = simplifyClosed(pts, eps);
          if (simple.length < 3) return;
          kept.push(simple);
        });
        groupLoops(kept).forEach((group) => {
          let d = "";
          group.forEach((simple) => {
            anchors += simple.length;
            d += loopToPath(simple, w, h, sx, sy, p);
          });
          parts.push('<path fill="' + palette[layer] + '" fill-rule="evenodd" d="' + d + '"/>');
        });
      }
      if (progress) progress(layer + 1, palette.length);
      await tick();
    }

    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + ow + " " + oh + '" width="' + ow +
      '" height="' + oh + '">\n' + parts.join("\n") + "\n</svg>";
    return { svg, layers: parts.length, colors: palette.length, anchors, width: ow, height: oh };
  }

  global.Tracer = { trace };
})(window);
