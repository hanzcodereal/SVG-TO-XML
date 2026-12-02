(function (global) {
  const $ = (id) => document.getElementById(id);
  const el = {
    file: $("file"),
    drop: $("drop"),
    dropTitle: $("drop-title"),
    dropMeta: $("drop-meta"),
    src: $("src"),
    width: $("width"),
    prec: $("prec"),
    precOut: $("prec-out"),
    convert: $("convert"),
    clear: $("clear"),
    status: $("status"),
    viewOrig: $("view-orig"),
    viewRes: $("view-res"),
    preview: $("preview"),
    previewEmpty: $("preview-empty"),
    stats: $("stats"),
    notes: $("notes"),
    box: $("box"),
    out: $("out"),
    download: $("download"),
    copy: $("copy"),
    copyLabel: $("copy-label")
  };

  const LIMIT = 5 * 1024 * 1024;
  const SHOW_LIMIT = 200000;
  const DEFAULT_TITLE = "Pilih file SVG";
  const DEFAULT_META = "atau seret ke sini";
  const EMPTY_CODE = "Hasil XML muncul di sini";

  const state = {
    name: "svg-to-xml",
    result: null,
    xml: "",
    view: "orig",
    url: null,
    widthTouched: false,
    timer: 0,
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

  function showPreview(svg) {
    if (state.url) URL.revokeObjectURL(state.url);
    state.url = null;
    if (!svg) {
      el.preview.removeAttribute("src");
      el.preview.hidden = true;
      el.previewEmpty.hidden = false;
      return;
    }
    state.url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    el.preview.src = state.url;
    el.preview.hidden = false;
    el.previewEmpty.hidden = true;
  }

  function refreshPreview() {
    if (state.view === "res" && state.result) {
      showPreview(SvgToXml.toPreviewSvg(state.result));
      return;
    }
    const t = el.src.value.trim();
    showPreview(t && SvgToXml.measure(t) ? t : "");
  }

  function setView(v) {
    state.view = v;
    el.viewOrig.setAttribute("aria-pressed", String(v === "orig"));
    el.viewRes.setAttribute("aria-pressed", String(v === "res"));
    refreshPreview();
  }

  function setStage(ready) {
    el.convert.classList.toggle("btn-fill", !ready);
    el.convert.classList.toggle("btn-tonal", ready);
    el.download.classList.toggle("btn-fill", ready);
    el.download.classList.toggle("btn-tonal", !ready);
    el.download.disabled = !ready;
    el.copy.disabled = !ready;
    el.viewRes.disabled = !ready;
  }

  function renderNotes(list) {
    el.notes.textContent = "";
    list.forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      el.notes.appendChild(li);
    });
  }

  function resetOutput() {
    state.result = null;
    state.xml = "";
    el.out.textContent = EMPTY_CODE;
    el.box.classList.add("is-empty");
    el.stats.textContent = "";
    renderNotes([]);
    setStage(false);
    setView("orig");
  }

  function applyMeasure() {
    const m = SvgToXml.measure(el.src.value.trim());
    if (m && !state.widthTouched) el.width.value = Math.round(m.width);
    if (!m && !state.widthTouched) el.width.value = "";
  }

  function loadText(text, name) {
    el.src.value = text;
    if (name) state.name = name;
    state.widthTouched = false;
    applyMeasure();
    resetOutput();
  }

  function setPrec() {
    el.precOut.textContent = el.prec.value;
    el.prec.style.setProperty("--p", (Number(el.prec.value) / Number(el.prec.max)) * 100 + "%");
  }

  async function takeFile(file) {
    if (!file) return;
    if (file.size > LIMIT) {
      setStatus("File lebih dari 5 MB", true);
      return;
    }
    try {
      const text = await file.text();
      loadText(text, file.name.replace(/\.[^.]+$/, "") || "svg-to-xml");
      el.dropTitle.textContent = file.name;
      el.dropMeta.textContent = formatSize(file.size);
      setStatus("");
    } catch (e) {
      setStatus("File tidak bisa dibaca", true);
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

  el.src.addEventListener("input", () => {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.widthTouched = false;
      applyMeasure();
      resetOutput();
    }, 200);
  });

  el.width.addEventListener("input", () => {
    state.widthTouched = true;
  });

  el.prec.addEventListener("input", setPrec);

  el.viewOrig.addEventListener("click", () => setView("orig"));
  el.viewRes.addEventListener("click", () => setView("res"));

  el.convert.addEventListener("click", () => {
    const text = el.src.value.trim();
    if (!text) {
      setStatus("Belum ada SVG", true);
      return;
    }
    let result;
    try {
      result = SvgToXml.convert(text, {
        width: el.width.value,
        precision: Number(el.prec.value)
      });
    } catch (e) {
      setStatus(e.message || "Konversi gagal", true);
      return;
    }
    if (!result.shapes.length) {
      setStatus("Tidak ada path berwarna yang bisa dikonversi", true);
      renderNotes(result.warnings);
      return;
    }
    state.result = result;
    state.xml = SvgToXml.toXml(result, state.name);
    const cut = state.xml.length > SHOW_LIMIT;
    el.out.textContent = cut ? state.xml.slice(0, SHOW_LIMIT) + "\n..." : state.xml;
    el.box.classList.remove("is-empty");
    el.box.scrollTop = 0;
    el.box.scrollLeft = 0;
    el.box.classList.remove("rise");
    void el.box.offsetWidth;
    el.box.classList.add("rise");
    const s = result.stats;
    el.stats.textContent =
      s.paths + " path · " + s.anchors + " anchor · " + s.colors + " warna · " +
      result.width + " × " + result.height;
    const notes = result.warnings.slice();
    if (cut) notes.push("Tampilan dipotong, Salin dan Unduh tetap memuat semuanya");
    renderNotes(notes);
    setStatus("");
    setStage(true);
    setView("res");
  });

  el.clear.addEventListener("click", () => {
    el.src.value = "";
    el.width.value = "";
    el.file.value = "";
    state.widthTouched = false;
    state.name = "svg-to-xml";
    el.dropTitle.textContent = DEFAULT_TITLE;
    el.dropMeta.textContent = DEFAULT_META;
    setStatus("");
    resetOutput();
  });

  el.copy.addEventListener("click", async () => {
    if (!state.xml) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(state.xml);
      ok = true;
    } catch (e) {
      ok = legacyCopy(state.xml);
    }
    el.copyLabel.textContent = ok ? "Tersalin" : "Gagal menyalin";
    clearTimeout(state.copyTimer);
    state.copyTimer = setTimeout(() => {
      el.copyLabel.textContent = "Salin";
    }, 1600);
  });

  el.download.addEventListener("click", () => {
    if (!state.xml) return;
    const url = URL.createObjectURL(new Blob([state.xml], { type: "application/xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = state.name + ".xml";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  const tabs = [
    { btn: $("tab-a-btn"), panel: $("tab-a") },
    { btn: $("tab-b-btn"), panel: $("tab-b") }
  ];

  function showTab(index) {
    tabs.forEach((t, i) => {
      t.btn.setAttribute("aria-selected", String(i === index));
      t.panel.hidden = i !== index;
    });
  }

  tabs.forEach((t, i) => t.btn.addEventListener("click", () => showTab(i)));

  global.SvgToXmlApp = {
    useSvg(text, name) {
      loadText(text, name);
      el.dropTitle.textContent = name ? name + ".svg" : DEFAULT_TITLE;
      el.dropMeta.textContent = name ? formatSize(new Blob([text]).size) : DEFAULT_META;
      setStatus("");
      showTab(1);
    }
  };

  setPrec();
  resetOutput();
})(window);
