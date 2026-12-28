
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=7200");

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Methode nicht erlaubt" });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "OPENAI_API_KEY fehlt in den Vercel-Umgebungsvariablen."
    });
  }

  const { title, source, link, description } = req.body || {};

  if (!title || !link || !/^https?:\/\//i.test(link)) {
    return res.status(400).json({ error: "Ungültige Nachricht." });
  }

  const prompt = `
Du bist die Nachrichtenredaktion von SÜDTIROL+.

Erstelle einen sehr ausführlichen, gut recherchierten Nachrichtenbericht
auf Deutsch über folgende Meldung:

TITEL: ${String(title).slice(0, 500)}
URSPRÜNGLICHE QUELLE: ${String(source || "Unbekannt").slice(0, 100)}
ORIGINAL-LINK: ${String(link).slice(0, 1500)}

BISHERIGE INFORMATIONEN:
${String(description || "").slice(0, 5000)}

RECHERCHIERE SELBSTSTÄNDIG IM INTERNET.

Suche nach mehreren seriösen und möglichst unabhängigen Quellen.
Nutze Nachrichtenagenturen, öffentlich-rechtliche Medien, regionale
Nachrichtenportale und offizielle Stellen, sofern passend.

SCHREIBE EINEN AUSFÜHRLICHEN BERICHT MIT:

1. Einer aussagekräftigen Überschrift.
2. Einer kurzen Einleitung mit den wichtigsten Fakten.
3. Einer ausführlichen Darstellung dessen, was passiert ist.
4. Hintergrundinformationen und Vorgeschichte.
5. Erklärungen zu beteiligten Personen, Institutionen und Orten.
6. Den möglichen Auswirkungen auf Südtirol, Italien oder die Welt,
   wenn diese tatsächlich relevant sind.
7. Dem aktuellen Stand und noch offenen Fragen.
8. Einer Quellenliste mit anklickbaren Internetadressen.

LÄNGE:
Ziel sind ungefähr 700 bis 1.200 Wörter.
Schreibe so ausführlich wie die verlässlichen Informationen es erlauben.
Erfinde keine zusätzlichen Informationen, nur um den Text länger zu machen.

WICHTIGE REGELN:
- Keine Fakten erfinden.
- Keine Vermutungen als Tatsachen darstellen.
- Widersprüchliche Angaben offen kennzeichnen.
- Aktuelle Informationen mit Datum versehen.
- Informationen aus mehreren Quellen vergleichen.
- Keine vollständigen fremden Artikel kopieren.
- Formuliere eigenständig und verständlich.
- Schreibe in gut lesbaren Absätzen mit Zwischenüberschriften.
- Wenn Informationen fehlen, sage das offen.
- Trenne bestätigte Fakten von Einschätzungen.

Gib ausschließlich den fertigen Bericht aus.
`;

  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-6.3-astra",
        tools: [{ type: "web_search" }],
        input: prompt,
        max_output_tokens: 5000
      }),
      signal: AbortSignal.timeout(55000)
    });

    const data = await response.json();

    if (!response.ok) {
      console.error("OpenAI-Fehler:", data);
      return res.status(502).json({
        error: "Die Recherche konnte momentan nicht abgeschlossen werden."
      });
    }

    const report = (data.output || [])
      .filter(item => item.type === "message")
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text || "")
      .join("\n\n")
      .trim();

    if (!report) {
      return res.status(502).json({
        error: "Es konnte kein ausführlicher Bericht erstellt werden."
      });
    }

    const citations = [];

    for (const item of data.output || []) {
      for (const content of item.content || []) {
        for (const annotation of content.annotations || []) {
          if (
            annotation.type === "url_citation" &&
            annotation.url &&
            !citations.some(source => source.url === annotation.url)
          ) {
            citations.push({
              title: annotation.title || annotation.url,
              url: annotation.url
            });
          }
        }
      }
    }

    return res.status(200).json({
      report,
      sources: citations
    });

  } catch (error) {
    console.error("Berichtserstellung:", error);

    return res.status(500).json({
      error: "Bei der Erstellung des Berichts ist ein Fehler aufgetreten."
    });
  }
}
