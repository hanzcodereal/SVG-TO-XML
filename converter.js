(function (global) {
  const SKIP = new Set([
    "defs", "clippath", "mask", "symbol", "metadata", "title", "desc", "style", "script",
    "marker", "pattern", "lineargradient", "radialgradient", "filter", "foreignobject",
    "namedview", "image", "text"
  ]);
  const PRES = [
    "fill", "fill-opacity", "opacity", "fill-rule", "stroke", "display", "visibility",
    "color", "stop-color", "stop-opacity", "clip-path", "mask"
  ];
  const XLINK = "http://www.w3.org/1999/xlink";
  const MAX_DEPTH = 32;

  let colorCtx = null;

  function mul(m, n) {
    return [
      m[0] * n[0] + m[2] * n[1],
      m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3],
      m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4],
      m[1] * n[4] + m[3] * n[5] + m[5]
    ];
  }

  function parseTransform(str) {
    let m = [1, 0, 0, 1, 0, 0];
    if (!str) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let hit;
    while ((hit = re.exec(str))) {
      const a = hit[2].split(/[\s,]+/).filter(Boolean).map(Number);
      let t = null;
      switch (hit[1]) {
        case "matrix":
          if (a.length === 6) t = a;
          break;
        case "translate":
          t = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
          break;
        case "scale": {
          const sx = a.length ? a[0] : 1;
          const sy = a.length > 1 ? a[1] : sx;
          t = [sx, 0, 0, sy, 0, 0];
          break;
        }
        case "rotate": {
          const r = ((a[0] || 0) * Math.PI) / 180;
          const c = Math.cos(r);
          const s = Math.sin(r);
          t = [c, s, -s, c, 0, 0];
          if (a.length >= 3) {
            t = mul(mul([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
          }
          break;
        }
        case "skewX":
          t = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0];
          break;
        case "skewY":
          t = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
          break;
      }
      if (t && t.every(Number.isFinite)) m = mul(m, t);
    }
    return m;
  }

  function parseColor(str) {
    if (!colorCtx) colorCtx = document.createElement("canvas").getContext("2d");
    colorCtx.fillStyle = "#010203";
    colorCtx.fillStyle = str;
    const v = colorCtx.fillStyle;
    if (v === "#010203" && str.trim().toLowerCase() !== "#010203") return null;
    if (v[0] === "#") return { hex: v, alpha: 1 };
    const m = v.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(",").map(Number);
    const hex = "#" + p.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
    return { hex, alpha: p.length > 3 ? p[3] : 1 };
  }

  function ratio(v, fallback) {
    if (v === undefined) return fallback;
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return fallback;
    const r = String(v).trim().endsWith("%") ? n / 100 : n;
    return Math.min(1, Math.max(0, r));
  }

  function pick(v, parent) {
    return v === undefined || v === "inherit" ? parent : v;
  }

  function parseDecl(s) {
    const o = {};
    s.split(";").forEach((part) => {
      const i = part.indexOf(":");
      if (i < 0) return;
      const k = part.slice(0, i).trim().toLowerCase();
      const v = part.slice(i + 1).replace(/\s*!important\s*$/i, "").trim();
      if (k) o[k] = v;
    });
    return o;
  }

  function attrNum(el, name, fallback) {
    const n = parseFloat(el.getAttribute(name));
    return Number.isFinite(n) ? n : fallback;
  }

  function hrefOf(el) {
    const h = el.getAttribute("href") || el.getAttributeNS(XLINK, "href") || el.getAttribute("xlink:href") || "";
    return h.charAt(0) === "#" ? h.slice(1) : null;
  }

  function arcToCubics(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
    if (rx === 0 || ry === 0) return [["L", x2, y2]];
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    const rad = (phi * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = (x1 - x2) / 2;
    const dy = (y1 - y2) / 2;
    const x1p = cos * dx + sin * dy;
    const y1p = -sin * dx + cos * dy;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) {
      const s = Math.sqrt(lam);
      rx *= s;
      ry *= s;
    }
    const rx2 = rx * rx;
    const ry2 = ry * ry;
    const num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
    const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
    let co = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
    if (fa === fs) co = -co;
    const cxp = (co * rx * y1p) / ry;
    const cyp = (-co * ry * x1p) / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
    const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const th1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dth = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dth > 0) dth -= 2 * Math.PI;
    else if (fs && dth < 0) dth += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9));
    const d = dth / n;
    const t = (4 / 3) * Math.tan(d / 4);
    const pt = (x, y) => [cos * rx * x - sin * ry * y + cx, sin * rx * x + cos * ry * y + cy];
    const out = [];
    let th = th1;
    for (let i = 0; i < n; i++) {
      const c1 = Math.cos(th);
      const s1 = Math.sin(th);
      const c2 = Math.cos(th + d);
      const s2 = Math.sin(th + d);
      const p1 = pt(c1 - t * s1, s1 + t * c1);
      const p2 = pt(c2 + t * s2, s2 - t * c2);
      const p3 = i === n - 1 ? [x2, y2] : pt(c2, s2);
      out.push(["C", p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]]);
      th += d;
    }
    return out;
  }

  function parsePath(d) {
    const out = [];
    const len = d.length;
    const numRe = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y;
    let i = 0;
    const skip = () => {
      while (i < len && /[\s,]/.test(d[i])) i++;
    };
    const num = () => {
      skip();
      numRe.lastIndex = i;
      const m = numRe.exec(d);
      if (!m) return null;
      i = numRe.lastIndex;
      return parseFloat(m[0]);
    };
    const flag = () => {
      skip();
      const c = d[i];
      if (c === "0" || c === "1") {
        i++;
        return Number(c);
      }
      return null;
    };
    const counts = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
    let cmd = "";
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    let px = 0;
    let py = 0;
    let prev = "";

    while (true) {
      skip();
      if (i >= len) break;
      if (/[A-Za-z]/.test(d[i])) {
        cmd = d[i];
        i++;
      } else if (cmd === "" || cmd === "Z" || cmd === "z") {
        break;
      }
      const rel = cmd === cmd.toLowerCase();
      const C = cmd.toUpperCase();
      if (C === "Z") {
        if (out.length) out.push(["Z"]);
        cx = sx;
        cy = sy;
        prev = "Z";
        continue;
      }
      const need = counts[C];
      if (!need) break;
      const a = [];
      for (let k = 0; k < need; k++) {
        const v = C === "A" && (k === 3 || k === 4) ? flag() : num();
        if (v === null) break;
        a.push(v);
      }
      if (a.length !== need) break;
      if (!out.length && C !== "M") break;
      if (prev === "Z" && C !== "M") out.push(["M", sx, sy]);

      const ox = rel ? cx : 0;
      const oy = rel ? cy : 0;

      if (C === "M") {
        const x = a[0] + ox;
        const y = a[1] + oy;
        out.push(["M", x, y]);
        cx = x;
        cy = y;
        sx = x;
        sy = y;
        cmd = rel ? "l" : "L";
      } else if (C === "L") {
        const x = a[0] + ox;
        const y = a[1] + oy;
        out.push(["L", x, y]);
        cx = x;
        cy = y;
      } else if (C === "H") {
        const x = a[0] + ox;
        out.push(["L", x, cy]);
        cx = x;
      } else if (C === "V") {
        const y = a[0] + oy;
        out.push(["L", cx, y]);
        cy = y;
      } else if (C === "C") {
        const x1 = a[0] + ox;
        const y1 = a[1] + oy;
        const x2 = a[2] + ox;
        const y2 = a[3] + oy;
        const x = a[4] + ox;
        const y = a[5] + oy;
        out.push(["C", x1, y1, x2, y2, x, y]);
        px = x2;
        py = y2;
        cx = x;
        cy = y;
      } else if (C === "S") {
        const smooth = prev === "C" || prev === "S";
        const x1 = smooth ? 2 * cx - px : cx;
        const y1 = smooth ? 2 * cy - py : cy;
        const x2 = a[0] + ox;
        const y2 = a[1] + oy;
        const x = a[2] + ox;
        const y = a[3] + oy;
        out.push(["C", x1, y1, x2, y2, x, y]);
        px = x2;
        py = y2;
        cx = x;
        cy = y;
      } else if (C === "Q") {
        const qx = a[0] + ox;
        const qy = a[1] + oy;
        const x = a[2] + ox;
        const y = a[3] + oy;
        out.push([
          "C",
          cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy),
          x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y),
          x, y
        ]);
        px = qx;
        py = qy;
        cx = x;
        cy = y;
      } else if (C === "T") {
        const smooth = prev === "Q" || prev === "T";
        const qx = smooth ? 2 * cx - px : cx;
        const qy = smooth ? 2 * cy - py : cy;
        const x = a[0] + ox;
        const y = a[1] + oy;
        out.push([
          "C",
          cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy),
          x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y),
          x, y
        ]);
        px = qx;
        py = qy;
        cx = x;
        cy = y;
      } else if (C === "A") {
        const x = a[5] + ox;
        const y = a[6] + oy;
        arcToCubics(cx, cy, a[0], a[1], a[2], a[3], a[4], x, y).forEach((s) => out.push(s));
        cx = x;
        cy = y;
      }
      prev = C;
    }
    return out;
  }

  function shapeSegs(el, tag) {
    if (tag === "path") return parsePath(el.getAttribute("d") || "");
    if (tag === "rect") {
      const x = attrNum(el, "x", 0);
      const y = attrNum(el, "y", 0);
      const w = attrNum(el, "width", 0);
      const h = attrNum(el, "height", 0);
      if (w <= 0 || h <= 0) return null;
      let rx = attrNum(el, "rx", NaN);
      let ry = attrNum(el, "ry", NaN);
      if (!Number.isFinite(rx) && !Number.isFinite(ry)) {
        rx = 0;
        ry = 0;
      } else if (!Number.isFinite(rx)) {
        rx = ry;
      } else if (!Number.isFinite(ry)) {
        ry = rx;
      }
      rx = Math.min(Math.max(rx, 0), w / 2);
      ry = Math.min(Math.max(ry, 0), h / 2);
      if (rx === 0 || ry === 0) {
        return parsePath("M" + x + " " + y + "H" + (x + w) + "V" + (y + h) + "H" + x + "Z");
      }
      const arc = (ex, ey) => "A" + rx + " " + ry + " 0 0 1 " + ex + " " + ey;
      return parsePath(
        "M" + (x + rx) + " " + y +
        "H" + (x + w - rx) + arc(x + w, y + ry) +
        "V" + (y + h - ry) + arc(x + w - rx, y + h) +
        "H" + (x + rx) + arc(x, y + h - ry) +
        "V" + (y + ry) + arc(x + rx, y) + "Z"
      );
    }
    if (tag === "circle" || tag === "ellipse") {
      const cx = attrNum(el, "cx", 0);
      const cy = attrNum(el, "cy", 0);
      const rx = tag === "circle" ? attrNum(el, "r", 0) : attrNum(el, "rx", 0);
      const ry = tag === "circle" ? rx : attrNum(el, "ry", 0);
      if (rx <= 0 || ry <= 0) return null;
      return parsePath(
        "M" + (cx + rx) + " " + cy +
        "A" + rx + " " + ry + " 0 1 1 " + (cx - rx) + " " + cy +
        "A" + rx + " " + ry + " 0 1 1 " + (cx + rx) + " " + cy + "Z"
      );
    }
    if (tag === "polygon" || tag === "polyline") {
      const nums = (el.getAttribute("points") || "").match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
      if (!nums || nums.length < 6) return null;
      const out = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        out.push([i === 0 ? "M" : "L", parseFloat(nums[i]), parseFloat(nums[i + 1])]);
      }
      out.push(["Z"]);
      return out;
    }
    return null;
  }

  function transformSegs(segs, m) {
    return segs.map((s) => {
      if (s[0] === "Z") return s;
      const o = [s[0]];
      for (let i = 1; i < s.length; i += 2) {
        const x = s[i];
        const y = s[i + 1];
        o.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      }
      return o;
    });
  }

  function splitSubpaths(segs) {
    const subs = [];
    let cur = null;
    segs.forEach((s) => {
      if (s[0] === "M") {
        cur = [s];
        subs.push(cur);
      } else if (cur) {
        cur.push(s);
      }
    });
    subs.forEach((sp) => {
      if (sp.length > 1 && sp[sp.length - 1][0] !== "Z") sp.push(["Z"]);
    });
    return subs;
  }

  function pointInPoly(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }

  function holeFlags(subs) {
    const polys = subs.map((sp) =>
      sp.filter((s) => s[0] !== "Z").map((s) => [s[s.length - 2], s[s.length - 1]])
    );
    const boxes = polys.map((poly) => {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      poly.forEach((p) => {
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[1] > y1) y1 = p[1];
      });
      return [x0, y0, x1, y1];
    });
    return polys.map((poly, i) => {
      if (!poly.length) return false;
      const pt = poly[0];
      let depth = 0;
      for (let j = 0; j < polys.length; j++) {
        if (j === i || polys[j].length < 3) continue;
        const b = boxes[j];
        if (pt[0] < b[0] || pt[0] > b[2] || pt[1] < b[1] || pt[1] > b[3]) continue;
        if (pointInPoly(pt, polys[j])) depth++;
      }
      return depth % 2 === 1;
    });
  }

  function fmt(v, p) {
    const t = String(+v.toFixed(p));
    return t.indexOf(".") < 0 && t.indexOf("e") < 0 ? t + ".0" : t;
  }

  function toD(sp, p, dx, dy) {
    return sp
      .map((s) => {
        if (s[0] === "Z") return "Z";
        const out = [];
        for (let i = 1; i < s.length; i += 2) {
          out.push(fmt(s[i] - dx, p), fmt(s[i + 1] - dy, p));
        }
        return s[0] + out.join(" ");
      })
      .join("");
  }

  function signedArea(sp) {
    const pts = sp.filter((s) => s[0] !== "Z").map((s) => [s[s.length - 2], s[s.length - 1]]);
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const q = pts[(i + 1) % pts.length];
      a += pts[i][0] * q[1] - q[0] * pts[i][1];
    }
    return a / 2;
  }

  function reverseSub(sp) {
    const start = [sp[0][1], sp[0][2]];
    const segs = sp.slice(1).filter((s) => s[0] !== "Z");
    const nodes = [start];
    segs.forEach((s) => nodes.push([s[s.length - 2], s[s.length - 1]]));
    const last = nodes[nodes.length - 1];
    if (Math.hypot(last[0] - start[0], last[1] - start[1]) > 1e-9) {
      segs.push(["L", start[0], start[1]]);
      nodes.push(start);
    }
    const out = [["M", nodes[nodes.length - 1][0], nodes[nodes.length - 1][1]]];
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i];
      const to = nodes[i];
      out.push(s[0] === "C" ? ["C", s[3], s[4], s[1], s[2], to[0], to[1]] : ["L", to[0], to[1]]);
    }
    out.push(["Z"]);
    return out;
  }

  function closeSub(sp) {
    const segs = sp.filter((s) => s[0] !== "Z");
    const start = [segs[0][1], segs[0][2]];
    const last = segs[segs.length - 1];
    const lx = last[last.length - 2];
    const ly = last[last.length - 1];
    if (segs.length > 1 && Math.hypot(lx - start[0], ly - start[1]) > 1e-9) segs.push(["L", start[0], start[1]]);
    return segs;
  }

  function nodesOf(segs) {
    return segs.map((s) => [s[s.length - 2], s[s.length - 1]]);
  }

  function boxArea(sp) {
    const pts = nodesOf(closeSub(sp));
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
    return (x1 - x0) * (y1 - y0);
  }

  function joinSubs(subs) {
    const list = subs.slice().sort((a, b) => boxArea(b) - boxArea(a));
    let res = closeSub(list[0]);
    for (let k = 1; k < list.length; k++) {
      const sub = closeSub(list[k]);
      const rn = nodesOf(res);
      const sn = nodesOf(sub);
      const m = sub.length - 1;
      let ba = 0;
      let bq = 0;
      let bd = Infinity;
      for (let a = 0; a < rn.length - 1; a++) {
        for (let q = 0; q < m; q++) {
          const dx = rn[a][0] - sn[q][0];
          const dy = rn[a][1] - sn[q][1];
          const d = dx * dx + dy * dy;
          if (d < bd) {
            bd = d;
            ba = a;
            bq = q;
          }
        }
      }
      const P = rn[ba];
      const Q = sn[bq];
      const turn = sub.slice(bq + 1).concat(sub.slice(1, bq + 1));
      const mid = [["L", Q[0], Q[1]]].concat(turn, [["L", P[0], P[1]]]);
      res = res.slice(0, ba + 1).concat(mid, res.slice(ba + 1));
    }
    return [res[0]].concat(res.slice(1), [["Z"]]);
  }

  function parseDoc(text) {
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("Kode SVG tidak valid");
    const root = doc.documentElement;
    if (!root || root.localName.toLowerCase() !== "svg") throw new Error("Elemen akar bukan svg");
    return { doc, root };
  }

  function viewport(root) {
    const vb = (root.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) {
      return { x: vb[0], y: vb[1], w: vb[2], h: vb[3] };
    }
    const w = parseFloat(root.getAttribute("width"));
    const h = parseFloat(root.getAttribute("height"));
    return { x: 0, y: 0, w: w > 0 ? w : 100, h: h > 0 ? h : 100 };
  }

  function measure(text) {
    try {
      const v = viewport(parseDoc(text).root);
      return { width: v.w, height: v.h };
    } catch (e) {
      return null;
    }
  }

  function convert(text, opts) {
    const { doc, root } = parseDoc(text);
    const vp = viewport(root);
    const p = Math.min(6, Math.max(0, Number.isFinite(opts.precision) ? Math.round(opts.precision) : 3));
    const target = Number(opts.width);
    const scale = target > 0 ? target / vp.w : 1;
    const stat = { strokeOnly: 0, strokeIgnored: 0, gradients: 0, patterns: 0, skipped: 0, clipped: 0 };

    const idMap = new Map();
    doc.querySelectorAll("[id]").forEach((n) => idMap.set(n.getAttribute("id"), n));

    const rules = [];
    doc.querySelectorAll("style").forEach((s) => {
      const css = s.textContent.replace(/[/][*][\s\S]*?[*][/]/g, "");
      const re = /([^{}]+)\{([^}]*)\}/g;
      let r;
      while ((r = re.exec(css))) {
        const sel = r[1].trim();
        if (!sel || sel.charAt(0) === "@") continue;
        const decl = parseDecl(r[2]);
        sel.split(",").forEach((x) => {
          const one = x.trim();
          if (one) rules.push({ sel: one, decl });
        });
      }
    });

    const declOf = (el) => {
      const out = {};
      PRES.forEach((k) => {
        if (el.hasAttribute(k)) out[k] = el.getAttribute(k).trim();
      });
      rules.forEach((r) => {
        try {
          if (el.matches(r.sel)) Object.assign(out, r.decl);
        } catch (e) {
          return;
        }
      });
      const inline = el.getAttribute("style");
      if (inline) Object.assign(out, parseDecl(inline));
      return out;
    };

    const firstStop = (g, depth) => {
      const stops = g.getElementsByTagName("stop");
      if (!stops.length) {
        const ref = hrefOf(g);
        const next = ref && depth < 8 ? idMap.get(ref) : null;
        return next ? firstStop(next, depth + 1) : parseColor("#000000");
      }
      const st = declOf(stops[0]);
      const c = parseColor(st["stop-color"] || "#000000") || parseColor("#000000");
      return { hex: c.hex, alpha: c.alpha * ratio(st["stop-opacity"], 1) };
    };

    const colorOf = (v, ctx) => parseColor(v.toLowerCase() === "currentcolor" ? ctx.color : v);

    const paintOf = (value, ctx) => {
      if (!value || value === "none") return null;
      const v = value.trim();
      const u = v.match(/^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/);
      if (u) {
        const g = idMap.get(u[1]);
        const rest = v.slice(u[0].length).trim();
        const fallback = rest && rest !== "none" ? colorOf(rest, ctx) : null;
        if (!g) return fallback;
        const tag = g.localName.toLowerCase();
        if (tag === "lineargradient" || tag === "radialgradient") {
          stat.gradients++;
          return firstStop(g, 0);
        }
        stat.patterns++;
        return null;
      }
      return colorOf(v, ctx);
    };

    const raw = [];

    const visit = (el, parent, depth) => {
      if (depth > MAX_DEPTH) return;
      const tag = el.localName.toLowerCase();
      if (SKIP.has(tag)) {
        if (tag === "text" || tag === "image") stat.skipped++;
        return;
      }
      const st = declOf(el);
      if (st.display === "none") return;
      const ctx = {
        m: mul(parent.m, parseTransform(el.getAttribute("transform"))),
        fill: pick(st.fill, parent.fill),
        fillOpacity: ratio(st["fill-opacity"], parent.fillOpacity),
        opacity: parent.opacity * ratio(st.opacity, 1),
        stroke: pick(st.stroke, parent.stroke),
        color: pick(st.color, parent.color)
      };
      if ((st["clip-path"] && st["clip-path"] !== "none") || (st.mask && st.mask !== "none")) {
        stat.clipped++;
      }

      if (tag === "g" || tag === "a" || tag === "svg" || tag === "switch") {
        Array.from(el.children).forEach((c) => visit(c, ctx, depth + 1));
        return;
      }
      if (tag === "use") {
        const ref = hrefOf(el);
        const target = ref ? idMap.get(ref) : null;
        if (!target) return;
        const moved = Object.assign({}, ctx, {
          m: mul(ctx.m, [1, 0, 0, 1, attrNum(el, "x", 0), attrNum(el, "y", 0)])
        });
        if (target.localName.toLowerCase() === "symbol") {
          Array.from(target.children).forEach((c) => visit(c, moved, depth + 1));
        } else {
          visit(target, moved, depth + 1);
        }
        return;
      }
      if (st.visibility === "hidden" || st.visibility === "collapse") return;

      const segs = shapeSegs(el, tag);
      const hasStroke = ctx.stroke && ctx.stroke !== "none";
      if (!segs || !segs.length) {
        if (tag === "line" && hasStroke) stat.strokeOnly++;
        return;
      }
      const paint = paintOf(ctx.fill, ctx);
      if (!paint) {
        if (hasStroke) stat.strokeOnly++;
        return;
      }
      if (hasStroke) stat.strokeIgnored++;
      raw.push({
        segs: transformSegs(segs, ctx.m),
        hex: paint.hex,
        alpha: paint.alpha * ctx.fillOpacity * ctx.opacity
      });
    };

    visit(
      root,
      {
        m: [scale, 0, 0, scale, -vp.x * scale, -vp.y * scale],
        fill: "#000000",
        fillOpacity: 1,
        opacity: 1,
        stroke: "none",
        color: "#000000"
      },
      0
    );

    const shapes = [];
    const colors = new Set();
    let anchors = 0;
    raw.forEach((r) => {
      const subs = splitSubpaths(r.segs);
      const holes = holeFlags(subs);
      const fixed = [];
      subs.forEach((sp, i) => {
        if (sp.length < 3) return;
        const area = signedArea(sp);
        const wantPositive = !holes[i];
        fixed.push(area === 0 || area > 0 === wantPositive ? sp : reverseSub(sp));
      });
      if (!fixed.length) return;
      if (fixed.length > 1) {
        const one = joinSubs(fixed);
        fixed.length = 0;
        fixed.push(one);
      }
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      fixed.forEach((sp) => {
        sp.forEach((s) => {
          if (s[0] === "Z") return;
          anchors++;
          for (let i = 1; i < s.length; i += 2) {
            if (s[i] < x0) x0 = s[i];
            if (s[i] > x1) x1 = s[i];
            if (s[i + 1] < y0) y0 = s[i + 1];
            if (s[i + 1] > y1) y1 = s[i + 1];
          }
        });
      });
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      colors.add(r.hex);
      shapes.push({
        name: "path " + (shapes.length + 1),
        fill: r.hex,
        opacity: +Math.min(1, Math.max(0, r.alpha)).toFixed(3),
        cx,
        cy,
        d: fixed.map((sp) => toD(sp, p, cx, cy)).join(""),
        abs: fixed.map((sp) => toD(sp, p, 0, 0)).join("")
      });
    });

    const warnings = [];
    if (stat.strokeOnly) warnings.push(stat.strokeOnly + " elemen hanya punya stroke dan dilewati, ubah stroke jadi path dulu");
    if (stat.strokeIgnored) warnings.push(stat.strokeIgnored + " elemen punya stroke yang tidak ikut dikonversi");
    if (stat.gradients) warnings.push(stat.gradients + " gradien disederhanakan jadi warna pertamanya");
    if (stat.patterns) warnings.push(stat.patterns + " elemen dengan pattern dilewati");
    if (stat.skipped) warnings.push(stat.skipped + " teks atau gambar dilewati, ubah teks jadi path dulu");
    if (stat.clipped) warnings.push("Clip path dan mask tidak diterapkan");

    return {
      width: +(vp.w * scale).toFixed(2),
      height: +(vp.h * scale).toFixed(2),
      shapes,
      stats: { paths: shapes.length, anchors, colors: colors.size },
      warnings
    };
  }

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  }

  function colorAm(shape) {
    const a = Math.round(shape.opacity * 255).toString(16).padStart(2, "0");
    return "#" + a + shape.fill.slice(1);
  }

  function toXml(result, title) {
    const base = Math.floor(Math.random() * 8e7) + 1e7;
    const w = Math.max(1, Math.round(result.width));
    const h = Math.max(1, Math.round(result.height));
    const lines = ["<?xml version='1.0' encoding='UTF-8' ?>"];
    lines.push(
      '<scene title="' + esc(title || "SVG to XML") + '" width="' + w + '" height="' + h +
      '" exportWidth="' + w + '" exportHeight="' + h +
      '" precompose="dynamicResolution" bgcolor="#00000000" totalTime="3000" fps="60" modifiedTime="' +
      Date.now() +
      '" amver="1028425" ffver="106" am="com.alightcreative.motion/5.0.273.1028425" amplatform="android" retime="off" retimeAdaptFPS="false">'
    );
    result.shapes.forEach((s, i) => {
      lines.push(
        '  <shape id="' + (base + i) + '" label="' + esc(s.name) +
        '" startTime="0" endTime="3000" fillType="color" mediaFillMode="fill">'
      );
      lines.push("    <transform>");
      lines.push('      <location value="' + s.cx.toFixed(6) + "," + s.cy.toFixed(6) + ',0.000000"/>');
      lines.push("    </transform>");
      lines.push('    <fillColor value="' + colorAm(s) + '"/>');
      lines.push('    <path d="' + s.d + '"/>');
      lines.push("  </shape>");
    });
    lines.push("</scene>");
    return lines.join("\n");
  }

  function toPreviewSvg(result) {
    const body = result.shapes
      .map(
        (s) =>
          '<path fill="' + s.fill + '" fill-opacity="' + s.opacity + '" fill-rule="evenodd" d="' + s.abs + '"/>'
      )
      .join("");
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + result.width + " " + result.height + '">' +
      body + "</svg>"
    );
  }

  global.SvgToXml = { measure, convert, toXml, toPreviewSvg };
})(window);
