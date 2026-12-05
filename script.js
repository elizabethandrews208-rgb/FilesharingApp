(function () {
  var $ = function (id) { return document.getElementById(id); };
  var QUOTA = 1024 * 1024 * 1024, MAXFILE = 50 * 1024 * 1024;
  $("quota").textContent = "1 GB";

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function toast(t) { var n = $("toast"); n.textContent = t; n.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { n.classList.remove("show"); }, 2200); }
  function say(t, err) { var m = $("msg"); m.textContent = t || ""; m.className = "msg" + (err ? " err" : ""); }
  function fmtSize(n) { if (n < 1024) return n + " B"; if (n < 1048576) return (n / 1024).toFixed(1) + " KB"; if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB"; return (n / 1073741824).toFixed(2) + " GB"; }
  function ago(t) { var s = Math.floor((Date.now() - t) / 1000); if (s < 10) return "just now"; if (s < 60) return s + "s ago"; var m = Math.floor(s / 60); if (m < 60) return m + " min ago"; var h = Math.floor(m / 60); if (h < 24) return h + "h ago"; var d = Math.floor(h / 24); return d + (d === 1 ? " day ago" : " days ago"); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function openDlg(d) { if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  function closeDlg(d) { if (d.close) d.close(); else d.removeAttribute("open"); }

  // ---------- Storage: IndexedDB with an in-memory fallback ----------
  var db = null, mem = [];
  function openDB(cb) {
    try {
      var req = indexedDB.open("dropwave", 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("files", { keyPath: "id" }); };
      req.onsuccess = function () { db = req.result; cb(); };
      req.onerror = req.onblocked = function () { cb(); };
    } catch (e) { cb(); }
  }
  function dbAll(cb) {
    if (!db) return cb(mem.slice());
    try { var r = db.transaction("files").objectStore("files").getAll(); r.onsuccess = function () { cb(r.result || []); }; r.onerror = function () { cb(mem.slice()); }; }
    catch (e) { cb(mem.slice()); }
  }
  function dbPut(rec, cb) {
    if (!db) { mem = mem.filter(function (x) { return x.id !== rec.id; }); mem.push(rec); return cb && cb(true); }
    try { var tx = db.transaction("files", "readwrite"); tx.objectStore("files").put(rec); tx.oncomplete = function () { cb && cb(true); }; tx.onerror = tx.onabort = function () { cb && cb(false); }; }
    catch (e) { cb && cb(false); }
  }
  function dbDel(id) {
    if (!db) { mem = mem.filter(function (x) { return x.id !== id; }); return; }
    try { db.transaction("files", "readwrite").objectStore("files").delete(id); } catch (e) {}
  }

  // ---------- State ----------
  var files = [], recv = [], pending = [], filter = "all", query = "", sort = "new", urls = {};
  var KINDS = { image: ["Images", "🖼️"], video: ["Videos", "🎬"], audio: ["Audio", "🎵"], doc: ["Documents", "📄"], other: ["Other", "📦"] };
  function kind(r) {
    var t = (r.type || "").toLowerCase(), n = (r.name || "").toLowerCase();
    if (t.indexOf("image/") === 0) return "image"; if (t.indexOf("video/") === 0) return "video"; if (t.indexOf("audio/") === 0) return "audio";
    if (t === "application/pdf" || t.indexOf("text/") === 0 || /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf|odt|json)$/.test(n)) return "doc";
    return "other";
  }
  function urlFor(r) { return urls[r.id] || (urls[r.id] = URL.createObjectURL(r.blob)); }
  function isShared(r) { return r.shared && (r.shared.exp === null || r.shared.exp > Date.now()); }

  // ---------- Meter ----------
  function renderMeter() {
    var used = files.reduce(function (s, r) { return s + r.size; }, 0), pct = Math.min(100, used / QUOTA * 100);
    $("used").textContent = fmtSize(used); $("barFill").style.width = Math.max(used ? 2 : 0, pct) + "%"; $("bar").setAttribute("aria-valuenow", Math.round(pct));
    $("nFiles").textContent = files.length; $("nShared").textContent = files.filter(isShared).length; $("nRecv").textContent = recv.length;
  }

  // ---------- File rows ----------
  function thumb(r) {
    var k = kind(r), th = el("div", "th t-" + k);
    if (k === "image") { var im = document.createElement("img"); im.alt = ""; im.src = urlFor(r); im.loading = "lazy"; th.appendChild(im); th.className = "th"; }
    else th.textContent = KINDS[k][1];
    th.setAttribute("aria-hidden", "true"); return th;
  }
  function btn(label, cls, fn) { var b = el("button", "ib " + (cls || ""), label); b.type = "button"; b.onclick = fn; return b; }
  function row(r, isRecv) {
    var li = el("li", "fl"), info = el("div", "fi"), name = el("b", "", r.name), meta = el("small", "", KINDS[kind(r)][0].replace(/s$/, "") + " · " + fmtSize(r.size) + " · " + (isRecv ? "from another tab · " : "") + ago(r.t));
    name.title = r.name; info.appendChild(name); info.appendChild(meta);
    if (!isRecv && isShared(r)) info.appendChild(el("span", "tag", "Shared"));
    var acts = el("div", "acts");
    acts.appendChild(btn("Preview", "", function () { preview(r); }));
    if (isRecv) {
      acts.appendChild(btn("Save", "", function () { var rec = { id: uid(), name: r.name, type: r.type, size: r.size, t: Date.now(), blob: r.blob, shared: null }; addRecord(rec, true); recv = recv.filter(function (x) { return x !== r; }); renderRecv(); }));
      acts.appendChild(btn("Download", "", function () { download(r); }));
      acts.appendChild(btn("Dismiss", "del", function () { recv = recv.filter(function (x) { return x !== r; }); renderRecv(); renderMeter(); }));
    } else {
      acts.appendChild(btn("Share", "", function () { openShare(r); }));
      acts.appendChild(btn("Send", "", function () { sendToTabs(r); }));
      acts.appendChild(btn("Download", "", function () { download(r); }));
      acts.appendChild(btn("Delete", "del", function () { if (window.confirm("Delete “" + r.name + "”?")) { files = files.filter(function (x) { return x.id !== r.id; }); dbDel(r.id); if (urls[r.id]) { URL.revokeObjectURL(urls[r.id]); delete urls[r.id]; } render(); toast("Deleted"); } }));
    }
    li.appendChild(thumb(r)); li.appendChild(info); li.appendChild(acts); return li;
  }
  function renderChips() {
    var box = $("chips"); box.innerHTML = "";
    ["all", "image", "video", "audio", "doc", "other"].forEach(function (k) {
      var n = k === "all" ? files.length : files.filter(function (r) { return kind(r) === k; }).length;
      var b = el("button", "", k === "all" ? "All" : KINDS[k][0]); b.type = "button"; b.setAttribute("aria-pressed", k === filter);
      var s = el("small", "", String(n)); b.appendChild(s); b.onclick = function () { filter = k; render(); }; box.appendChild(b);
    });
  }
  function render() {
    var q = query.toLowerCase(), list = files.filter(function (r) { return (filter === "all" || kind(r) === filter) && r.name.toLowerCase().indexOf(q) > -1; });
    if (sort === "new") list.sort(function (a, b) { return b.t - a.t; }); if (sort === "old") list.sort(function (a, b) { return a.t - b.t; });
    if (sort === "name") list.sort(function (a, b) { return a.name.localeCompare(b.name); }); if (sort === "size") list.sort(function (a, b) { return b.size - a.size; });
    var ul = $("list"); Array.prototype.slice.call(ul.children).forEach(function (c) { if (!c.classList.contains("pending")) ul.removeChild(c); });
    list.forEach(function (r) { ul.appendChild(row(r)); });
    $("empty").hidden = list.length > 0 || pending.length > 0;
    $("emptyTxt").textContent = files.length ? "No files match your search or filter." : "No files yet. Drop something above or try the sample files.";
    renderChips(); renderMeter();
  }
  function renderRecv() {
    var ul = $("recv"); ul.innerHTML = ""; recv.forEach(function (r) { ul.appendChild(row(r, true)); });
    $("recvEmpty").hidden = recv.length > 0; renderMeter();
  }

  // ---------- Adding files (with a progress animation) ----------
  function addRecord(rec, silent) {
    dbPut(rec, function (ok) {
      files.push(rec); render();
      if (!ok) toast("Couldn’t save to browser storage. “" + rec.name + "” will be lost when you leave."); else if (!silent) toast("Saved “" + rec.name + "”"); else toast("Saved to your files");
    });
  }
  function addFiles(list) {
    var arr = Array.prototype.slice.call(list), used = files.reduce(function (s, r) { return s + r.size; }, 0), added = 0; say("");
    arr.forEach(function (f) {
      if (f.size > MAXFILE) { say("“" + f.name + "” is larger than 50 MB.", true); return; }
      if (used + f.size > QUOTA) { say("Not enough storage left for “" + f.name + "”.", true); return; }
      used += f.size; added++;
      var li = el("li", "fl pending"), th = el("div", "th t-" + kind(f), KINDS[kind(f)][1]), info = el("div", "fi"), bar = el("div", "upbar"), fill = document.createElement("i");
      bar.appendChild(fill); info.appendChild(el("b", "", f.name)); info.appendChild(el("small", "", "Saving · " + fmtSize(f.size))); info.appendChild(bar);
      li.appendChild(th); li.appendChild(info); li.setAttribute("role", "progressbar"); li.setAttribute("aria-label", "Saving " + f.name); $("list").insertBefore(li, $("list").firstChild);
      pending.push(li); $("empty").hidden = true;
      var dur = Math.min(2600, 450 + f.size / 1e6 * 110), t0 = Date.now(), timer = setInterval(function () {
        var p = Math.min(1, (Date.now() - t0) / dur); fill.style.width = (p * 100) + "%";
        if (p >= 1) {
          clearInterval(timer); pending = pending.filter(function (x) { return x !== li; }); if (li.parentNode) li.parentNode.removeChild(li);
          if (!pending.length && $("msg").className.indexOf("err") < 0) say("");
          addRecord({ id: uid(), name: f.name, type: f.type || "", size: f.size, t: Date.now(), blob: f, shared: null });
        }
      }, 60);
    });
    if (added > 1) say(added + " files are being saved…");
  }

  // ---------- Sample files ----------
  function makeWav() {
    var sr = 22050, n = Math.floor(sr * 1.2), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    function w(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) { var t = i / sr, f = t < .6 ? 523.25 : 659.25, env = Math.exp(-3 * (t % .6)); v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * f * t) * env * .5 * 32767, true); }
    return new Blob([buf], { type: "audio/wav" });
  }
  $("sample").onclick = function () {
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2a8f"/><stop offset=".6" stop-color="#ff6b8b"/><stop offset="1" stop-color="#ffd166"/></linearGradient></defs><rect width="640" height="420" fill="url(#a)"/><circle cx="320" cy="280" r="96" fill="#fff3b0"/><path d="M0 300q160-60 320-10t320-20v150H0z" fill="#1d2a6b"/><path d="M0 340q200-50 380-6t260-10v96H0z" fill="#101a4d"/></svg>';
    addFiles([new File([svg], "sunrise-photo.svg", { type: "image/svg+xml" }),
      new File(["Meeting notes\n=============\n\n- Share the project files with the team\n- Review the new design on Friday\n- Back up everything to Dropwave\n"], "meeting-notes.txt", { type: "text/plain" }),
      new File([makeWav()], "chime.wav", { type: "audio/wav" })]);
  };

  // ---------- Download, preview ----------
  function download(r) { var a = document.createElement("a"); a.href = urlFor(r); a.download = r.name; document.body.appendChild(a); a.click(); document.body.removeChild(a); }
  function preview(r) {
    var body = $("pvBody"), k = kind(r), u = urlFor(r), t = (r.type || "").toLowerCase(); body.innerHTML = ""; $("pvT").textContent = r.name;
    if (k === "image") { var im = document.createElement("img"); im.alt = r.name; im.src = u; body.appendChild(im); }
    else if (k === "video") { var v = document.createElement("video"); v.controls = true; v.playsInline = true; v.src = u; body.appendChild(v); }
    else if (k === "audio") { var a = document.createElement("audio"); a.controls = true; a.src = u; body.appendChild(a); }
    else if (t === "application/pdf") { var f = document.createElement("iframe"); f.title = r.name; f.src = u; body.appendChild(f); }
    else if ((t.indexOf("text/") === 0 || /\.(txt|md|csv|json|log)$/i.test(r.name)) && r.size < 1048576) { var pre = el("pre", "", "Loading…"); body.appendChild(pre); r.blob.text().then(function (x) { pre.textContent = x; }, function () { pre.textContent = "Couldn’t read this file."; }); }
    else { var d = el("div", "pv-none"); d.appendChild(el("p", "", "No preview is available for this file type.")); d.appendChild(btn("Download instead", "", function () { download(r); })); body.appendChild(d); }
    openDlg($("prevDlg"));
  }
  function closePreview() { closeDlg($("prevDlg")); $("pvBody").innerHTML = ""; }
  $("pvClose").onclick = closePreview; $("prevDlg").addEventListener("close", function () { $("pvBody").innerHTML = ""; });
  [$("prevDlg"), $("shareDlg"), $("privDlg")].forEach(function (d) { d.addEventListener("click", function (e) { if (e.target === d) closeDlg(d); }); });

  // ---------- Share link (demo) ----------
  var sharing = null;
  function expText(r) { return r.shared.exp === null ? "never expires" : "expires " + new Date(r.shared.exp).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); }
  function openShare(r) {
    sharing = r; $("shName").textContent = r.name; $("shPwOn").checked = false; $("shPwWrap").hidden = true; $("shPw").value = "";
    var on = isShared(r); $("linkBox").hidden = !on; $("shStop").hidden = !on; $("shMake").textContent = on ? "Update link" : "Create link";
    if (on) { $("shLink").value = r.shared.link; $("shNote").textContent = "This link " + expText(r) + (r.shared.pw ? " and is marked password-protected." : ".") + " Demo link: it needs a server to open for other people."; }
    else $("shNote").textContent = "Demo link: it shows how sharing looks, but needs a server to open for other people. Use Download, or Send to another tab, to share for real.";
    openDlg($("shareDlg"));
  }
  $("shPwOn").onchange = function () { $("shPwWrap").hidden = !this.checked; if (this.checked) $("shPw").focus(); };
  $("shMake").onclick = function () {
    var r = sharing; if (!r) return; var pw = $("shPwOn").checked && $("shPw").value.trim();
    if ($("shPwOn").checked && !pw) { toast("Type a password or untick the option"); return; }
    var ms = { "1h": 3600000, "1d": 86400000, "7d": 604800000, "never": null }[$("shExp").value];
    var link = r.shared && r.shared.link ? r.shared.link : "https://dropwave.example/s/" + uid().slice(-8);
    r.shared = { link: link, exp: ms === null ? null : Date.now() + ms, pw: !!pw };
    dbPut(r); $("shLink").value = link; $("linkBox").hidden = false; $("shStop").hidden = false; $("shMake").textContent = "Update link";
    $("shNote").textContent = "Link created. It " + expText(r) + (r.shared.pw ? " and is marked password-protected" : "") + ". Demo link: it needs a server to open for other people."; render(); toast("Share link created");
  };
  $("shStop").onclick = function () { if (sharing) { sharing.shared = null; dbPut(sharing); render(); } closeDlg($("shareDlg")); toast("Sharing stopped"); };
  $("shCopy").onclick = function () {
    var inp = $("shLink");
    function ok() { toast("Link copied"); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(ok, function () { inp.select(); try { document.execCommand("copy") ? ok() : toast("Press Ctrl+C to copy"); } catch (e) { toast("Press Ctrl+C to copy"); } });
    else { inp.select(); try { document.execCommand("copy") ? ok() : toast("Press Ctrl+C to copy"); } catch (e) { toast("Press Ctrl+C to copy"); } }
  };
  $("shClose").onclick = function () { closeDlg($("shareDlg")); };

  // ---------- Send to another tab (real, same browser) ----------
  var chan = null;
  try { if ("BroadcastChannel" in window) chan = new BroadcastChannel("dropwave-files"); } catch (e) { chan = null; }
  function sendToTabs(r) {
    if (!chan) { toast("Your browser can’t send between tabs."); return; }
    try { chan.postMessage({ kind: "file", name: r.name, type: r.type, size: r.size, blob: r.blob }); toast("Sent “" + r.name + "” to your other open tabs"); }
    catch (e) { toast("Couldn’t send this file."); }
  }
  if (chan) chan.onmessage = function (e) {
    var d = e.data; if (!d || d.kind !== "file" || !d.blob) return;
    recv.unshift({ id: uid(), name: String(d.name || "file"), type: d.type || "", size: d.size || d.blob.size, blob: d.blob, t: Date.now() });
    renderRecv(); toast("Received “" + d.name + "” from another tab");
  };

  // ---------- Controls ----------
  $("file").addEventListener("change", function (e) { addFiles(e.target.files); e.target.value = ""; });
  var drop = $("drop");
  drop.addEventListener("click", function (e) { if (e.target.closest("label,button")) return; $("file").click(); });
  drop.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && e.target === drop) { e.preventDefault(); $("file").click(); } });
  ["dragenter", "dragover"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (e) { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  ["dragover", "drop"].forEach(function (ev) { window.addEventListener(ev, function (e) { if (!drop.contains(e.target)) e.preventDefault(); }); });
  $("q").addEventListener("input", function (e) { query = e.target.value.trim(); render(); });
  $("sort").addEventListener("change", function (e) { sort = e.target.value; render(); });
  $("privBtn").onclick = function () { openDlg($("privDlg")); }; $("prClose").onclick = $("prOk").onclick = function () { closeDlg($("privDlg")); };
  setInterval(function () { if (!document.hidden && files.some(isShared)) renderMeter(); }, 30000);

  // ---------- Start ----------
  openDB(function () { dbAll(function (list) { files = list; render(); renderRecv(); }); });
})();