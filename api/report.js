
function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Methode nicht erlaubt." });
  }

  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    return res.status(503).json({
      error: "Der E-Mail-Versand wurde noch nicht eingerichtet."
    });
  }

  let body = req.body;

  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Ungültige Meldung." });
    }
  }

  if (!body || typeof body !== "object") {
    return res.status(400).json({ error: "Ungültige Meldung." });
  }

  const category = String(body.category || body.type || "Sonstiges").slice(0, 80);
  const description = String(body.description || "").trim().slice(0, 2500);
  const name = String(body.name || "Nicht angegeben").slice(0, 60);
  const page = String(body.page || "").slice(0, 500);
  const browser = String(body.browser || "").slice(0, 500);
  const timestamp = String(body.timestamp || "").slice(0, 80);
  const screen = String(body.screen || "").slice(0, 40);

  if (description.length < 8) {
    return res.status(400).json({
      error: "Bitte beschreibe das Problem genauer."
    });
  }

  const emailHtml = `
    <h2>Neue Problemmeldung – SÜDTIROL+</h2>
    <p><b>Kategorie:</b> ${escapeHtml(category)}</p>
    <p><b>Beschreibung:</b><br>${escapeHtml(description).replace(/\n/g, "<br>")}</p>
    <p><b>Name:</b> ${escapeHtml(name)}</p>
    <hr>
    <p><b>Seite:</b> ${escapeHtml(page)}</p>
    <p><b>Zeitpunkt:</b> ${escapeHtml(timestamp)}</p>
    <p><b>Bildschirm:</b> ${escapeHtml(screen)}</p>
    <p><b>Browser:</b> ${escapeHtml(browser)}</p>
  `;

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: "SÜDTIROL+ Fehler-Monster <onboarding@resend.dev>",
        to: ["felix.duregger@gmail.com"],
        subject: "[SÜDTIROL+] Neue Problemmeldung: " + category,
        html: emailHtml
      })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Resend-Fehler:", result);
      return res.status(502).json({
        error: "Der E-Mail-Dienst konnte die Meldung nicht versenden."
      });
    }

    return res.status(200).json({ ok: true, success: true });

  } catch (error) {
    console.error("Report-Mail:", error);
    return res.status(502).json({
      error: "E-Mail-Versand derzeit nicht erreichbar."
    });
  }
}
