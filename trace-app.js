(function (global) {
  const $ = (id) => document.getElementById(id);
  const el = {
    file: $("t-file"),
    drop: $("t-drop"),
    dropTitle: $("t-drop-title"),
    dropMeta: $("t-drop-meta"),
    colors: $("t-colors"),
    colorsOut: $("t-colors-out"),
    detail: $("t-detail"),
    detailOut: $("t-detail-out"),
    run: $("t-run"),
    clear: $("t-clear"),
    status: $("t-status"),
    viewOrig: $("t-view-orig"),
    viewRes: $("t-view-res"),
    preview: $("t-preview"),
    previewEmpty: $("t-preview-empty"),
    stats: $("t-stats"),
    box: $("t-box"),
    out: $("t-out"),
    next: $("t-next"),
    download: $("t-download"),
    copy: $("t-copy"),
    copyLabel: $("t-copy-label")
  };

  const LIMIT = 15 * 1024 * 1024;
  const SHOW_LIMIT = 200000;
  const DEFAULT_TITLE = "Pilih file PNG";
  const DEFAULT_META = "atau seret ke sini";
  const EMPTY_CODE = "Hasil SVG muncul di sini";

  const state = {
    name: "gambar",
    image: null,
    imageUrl: null,
    svg: "",
    view: "orig",
    url: null,
    busy: false,
    copyTimer: 0
  };

  function setStatus(msg, bad) {
    el.status.textContent = msg || "";
    el.status.classList.toggle("is-error", !!bad);
  }

  function formatSize(b) {
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
    return (b / 1024 / 1024).toFixed(1) + " MB";
  }

  function setRange(input, out) {
    out.textContent = input.value;
    const span = Number(input.max) - Number(input.min);
    input.style.setProperty("--p", ((Number(input.value) - Number(input.min)) / span) * 100 + "%");
  }

  function showPreview(src, isBlob) {
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = null;
    if (!src) {
      el.preview.removeAttribute("src");
      el.preview.hidden = true;
      el.previewEmpty.hidden = false;
      return;
    }
    if (isBlob) {
      state.url = URL.createObjectURL(new Blob([src], { type: "image/svg+xml" }));
      el.preview.src = state.url;
    } else {
      el.preview.src = src;
    }
    el.preview.hidden = false;
    el.previewEmpty.hidden = true;
  }

  function refreshPreview() {
    if (state.view === "res" && state.svg) {
      showPreview(state.svg, true);
    } else {
      showPreview(state.imageUrl, false);
    }
  }

  function setView(v) {
    state.view = v;
    el.viewOrig.setAttribute("aria-pressed", String(v === "orig"));
    el.viewRes.setAttribute("aria-pressed", String(v === "res"));
    refreshPreview();
  }

  function setReady(ready) {
    el.run.classList.toggle("btn-fill", !ready);
    el.run.classList.toggle("btn-tonal", ready);
    el.next.classList.toggle("btn-fill", ready);
    el.next.classList.toggle("btn-tonal", !ready);
    el.next.disabled = !ready;
    el.download.disabled = !ready;
    el.copy.disabled = !ready;
    el.viewRes.disabled = !ready;
  }

  function resetOutput() {
    state.svg = "";
    el.out.textContent = EMPTY_CODE;
    el.box.classList.add("is-empty");
    el.stats.textContent = "";
    setReady(false);
    setView("orig");
  }

  function decode(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("Gambar tidak bisa dibaca"));
      im.src = url;
    });
  }

  async function takeFile(file) {
    if (!file || state.busy) return;
    if (file.size > LIMIT) {
      setStatus("File lebih dari 15 MB", true);
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const im = await decode(url);
      if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
      state.image = im;
      state.imageUrl = url;
      state.name = file.name.replace(/\.[^.]+$/, "") || "gambar";
      el.dropTitle.textContent = file.name;
      el.dropMeta.textContent = im.naturalWidth + " × " + im.naturalHeight + " · " + formatSize(file.size);
      el.run.disabled = false;
      setStatus("");
      resetOutput();
    } catch (e) {
      URL.revokeObjectURL(url);
      setStatus(e.message || "Gambar tidak bisa dibaca", true);
    }
  }

  function legacyCopy(text) {
    const a = document.createElement("textarea");
    a.value = text;
    a.setAttribute("readonly", "");
    a.style.position = "fixed";
    a.style.opacity = "0";
    document.body.appendChild(a);
    a.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {
      ok = false;
    }
    a.remove();
    return ok;
  }

  el.file.addEventListener("change", () => {
    takeFile(el.file.files[0]);
    el.file.value = "";
  });

  ["dragenter", "dragover"].forEach((t) =>
    el.drop.addEventListener(t, (e) => {
      e.preventDefault();
      el.drop.classList.add("is-over");
    })
  );

  ["dragleave", "drop"].forEach((t) =>
    el.drop.addEventListener(t, (e) => {
      e.preventDefault();
      el.drop.classList.remove("is-over");
    })
  );

  el.drop.addEventListener("drop", (e) => {
    takeFile(e.dataTransfer && e.dataTransfer.files[0]);
  });

  el.colors.addEventListener("input", () => setRange(el.colors, el.colorsOut));
  el.detail.addEventListener("input", () => setRange(el.detail, el.detailOut));
  el.viewOrig.addEventListener("click", () => setView("orig"));
  el.viewRes.addEventListener("click", () => setView("res"));

  el.run.addEventListener("click", async () => {
    if (!state.image || state.busy) return;
    state.busy = true;
    el.run.disabled = true;
    el.clear.disabled = true;
    setStatus("Memproses");
    await new Promise((r) => setTimeout(r, 30));
    try {
      const res = await Tracer.trace(
        state.image,
        { colors: Number(el.colors.value), detail: Number(el.detail.value) },
        (i, n) => setStatus("Memproses warna " + i + " dari " + n)
      );
      state.svg = res.svg;
      const cut = res.svg.length > SHOW_LIMIT;
      el.out.textContent = cut ? res.svg.slice(0, SHOW_LIMIT) + "\n..." : res.svg;
      el.box.classList.remove("is-empty");
      el.box.scrollTop = 0;
      el.box.scrollLeft = 0;
      el.box.classList.remove("rise");
      void el.box.offsetWidth;
      el.box.classList.add("rise");
      el.stats.textContent =
        res.layers + " lapisan · " + res.anchors + " anchor · " + res.width + " × " + res.height +
        " · " + formatSize(new Blob([res.svg]).size);
      setStatus("");
      setReady(true);
      setView("res");
    } catch (e) {
      setStatus(e.message || "Proses gagal", true);
    }
    state.busy = false;
    el.run.disabled = false;
    el.clear.disabled = false;
  });

  el.clear.addEventListener("click", () => {
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.image = null;
    state.imageUrl = null;
    state.name = "gambar";
    el.dropTitle.textContent = DEFAULT_TITLE;
    el.dropMeta.textContent = DEFAULT_META;
    el.run.disabled = true;
    setStatus("");
    resetOutput();
  });

  el.next.addEventListener("click", () => {
    if (!state.svg) return;
    global.SvgToXmlApp.useSvg(state.svg, state.name);
  });

  el.copy.addEventListener("click", async () => {
    if (!state.svg) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(state.svg);
      ok = true;
    } catch (e) {
      ok = legacyCopy(state.svg);
    }
    el.copyLabel.textContent = ok ? "Tersalin" : "Gagal menyalin";
    clearTimeout(state.copyTimer);
    state.copyTimer = setTimeout(() => {
      el.copyLabel.textContent = "Salin";
    }, 1600);
  });

  el.download.addEventListener("click", () => {
    if (!state.svg) return;
    const url = URL.createObjectURL(new Blob([state.svg], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = state.name + ".svg";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  setRange(el.colors, el.colorsOut);
  setRange(el.detail, el.detailOut);
  resetOutput();
})(window);
