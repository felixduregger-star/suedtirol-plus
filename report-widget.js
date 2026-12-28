
(() => {
  const style = document.createElement("style");
  style.textContent = `
    .card {
      border-radius: 23px !important;
      transition: transform .22s, box-shadow .22s !important;
    }
    .card:hover {
      transform: translateY(-5px) !important;
      box-shadow: 0 16px 38px #183d2b20 !important;
    }
    .card-content { padding: 22px !important; }
    .toolbar { backdrop-filter: blur(14px); }
    .section-icon { box-shadow: inset 0 0 0 1px #ffffff70; }

    #monsterButton {
      position: fixed; right: 18px; bottom: 20px; z-index: 9998;
      width: 65px; height: 65px; border: 0; border-radius: 22px;
      background: linear-gradient(145deg,#d5f1b8,#83b77c);
      color: #173b29; font-size: 34px; cursor: pointer;
      box-shadow: 0 9px 28px #173e2c40;
      transition: transform .2s;
    }
    #monsterButton:hover { transform: translateY(-5px) rotate(-5deg); }

    #monsterOverlay {
      display: none; position: fixed; inset: 0; z-index: 9999;
      background: #07140dcc; backdrop-filter: blur(7px);
      align-items: center; justify-content: center; padding: 16px;
    }
    #monsterOverlay.open { display: flex; }
    .monster-box {
      width: min(470px,100%); max-height: 92vh; overflow: auto;
      background: var(--surface,#fff); color: var(--text,#18251d);
      border: 1px solid var(--line,#e4e9e1);
      border-radius: 24px; padding: 25px;
      box-shadow: 0 20px 55px #0004;
    }
    .monster-box h2 { margin: 0 0 8px; font-size: 23px; }
    .monster-box p { color: var(--muted,#78847b); font-size: 13px; line-height: 1.6; }
    .monster-box label {
      display: block; margin: 15px 0 7px;
      font-size: 12px; font-weight: 800;
    }
    .monster-box input,.monster-box select,.monster-box textarea {
      width: 100%; padding: 12px; border-radius: 12px;
      border: 1px solid var(--line,#e4e9e1);
      background: var(--surface2,#f0f3ed); color: var(--text,#18251d);
      font: inherit;
    }
    .monster-box textarea { min-height: 120px; resize: vertical; }
    .monster-actions { display: flex; gap: 10px; margin-top: 17px; }
    .monster-actions button {
      flex: 1; padding: 13px; border-radius: 12px;
      border: 1px solid var(--line,#e4e9e1); font-weight: 800;
      cursor: pointer;
    }
    #monsterCancel { background: var(--surface2,#f0f3ed); color: var(--text,#18251d); }
    #monsterSubmit { background: var(--green,#183d2b); color: white; }
    #monsterSubmit:disabled { opacity: .6; cursor: wait; }

    .share-news-button {
      display: inline-block; margin: 12px 0;
      padding: 12px 17px; border-radius: 12px;
      border: 1px solid var(--line,#e4e9e1);
      background: var(--surface2,#f0f3ed);
      color: var(--green2,#397451); font-weight: 800;
      cursor: pointer;
    }
    @media(max-width:650px) {
      #monsterButton { width: 57px; height: 57px; right: 13px; bottom: 14px; }
    }
  `;
  document.head.appendChild(style);

  const button = document.createElement("button");
  button.id = "monsterButton";
  button.type = "button";
  button.title = "Problem melden";
  button.setAttribute("aria-label", "Problem melden");
  button.textContent = "👾";
  document.body.appendChild(button);

  const overlay = document.createElement("div");
  overlay.id = "monsterOverlay";
  overlay.innerHTML = `
    <section class="monster-box" role="dialog" aria-modal="true">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <h2>👾 Das Fehler-Monster</h2>
        <button id="monsterClose" type="button" aria-label="Schließen"
          style="border:0;background:transparent;font-size:26px;cursor:pointer;color:inherit">×</button>
      </div>
      <p>Ist etwas kaputt oder funktioniert etwas nicht? Erzähl uns davon. Deine Meldung hilft dabei, SÜDTIROL+ zu verbessern.</p>
      <form id="monsterForm">
        <label for="monsterCategory">Was funktioniert nicht?</label>
        <select id="monsterCategory" required>
          <option>Darstellung / Design</option>
          <option>Nachrichten werden nicht geladen</option>
          <option>Bilder fehlen oder sind falsch</option>
          <option>Einstellungen funktionieren nicht</option>
          <option>Sonstiges</option>
        </select>
        <label for="monsterDescription">Beschreibe das Problem</label>
        <textarea id="monsterDescription" maxlength="2500" required
          placeholder="Was ist passiert? Was funktioniert nicht?"></textarea>
        <label for="monsterName">Name (optional)</label>
        <input id="monsterName" maxlength="60" placeholder="Dein Name">
        <div class="monster-actions">
          <button id="monsterCancel" type="button">Abbrechen</button>
          <button id="monsterSubmit" type="submit">Meldung senden ↗</button>
        </div>
      </form>
    </section>
  `;
  document.body.appendChild(overlay);

  function close() {
    overlay.classList.remove("open");
  }

  button.addEventListener("click", () => {
    overlay.classList.add("open");
    document.getElementById("monsterDescription").focus();
  });
  document.getElementById("monsterClose").addEventListener("click", close);
  document.getElementById("monsterCancel").addEventListener("click", close);
  overlay.addEventListener("click", event => {
    if (event.target === overlay) close();
  });

  document.getElementById("monsterForm").addEventListener("submit", async event => {
    event.preventDefault();

    const sendButton = document.getElementById("monsterSubmit");
    const description = document.getElementById("monsterDescription").value.trim();

    if (description.length < 8) {
      alert("Bitte beschreibe das Problem etwas genauer.");
      return;
    }

    sendButton.disabled = true;
    sendButton.textContent = "Wird gesendet …";

    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: document.getElementById("monsterCategory").value,
          description,
          name: document.getElementById("monsterName").value.trim(),
          page: location.href,
          browser: navigator.userAgent,
          timestamp: new Date().toISOString(),
          screen: `${innerWidth} × ${innerHeight}`
        })
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Senden fehlgeschlagen.");

      document.getElementById("monsterForm").reset();
      close();
      alert("Danke! Deine Problemmeldung wurde gesendet.");
    } catch (error) {
      alert(error.message || "Die Meldung konnte nicht gesendet werden.");
    } finally {
      sendButton.disabled = false;
      sendButton.textContent = "Meldung senden ↗";
    }
  });

  // Teilen-Schaltfläche in der Artikelansicht ergänzen.
  const detail = document.getElementById("detail");
  const sourceLink = document.getElementById("detailLink");

  if (detail && sourceLink) {
    const share = document.createElement("button");
    share.className = "share-news-button";
    share.type = "button";
    share.textContent = "↗ Nachricht teilen";

    share.addEventListener("click", async () => {
      const title = document.getElementById("detailTitle")?.textContent || "SÜDTIROL+";
      const url = sourceLink.href;

      try {
        if (navigator.share) {
          await navigator.share({ title, text: title, url });
        } else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          alert("Link wurde kopiert!");
        } else {
          alert("Teilen wird von diesem Browser nicht unterstützt.");
        }
      } catch (error) {
        if (error.name !== "AbortError") alert("Teilen gerade nicht möglich.");
      }
    });

    sourceLink.insertAdjacentElement("beforebegin", share);
  }
})();
