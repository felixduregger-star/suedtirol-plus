
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Methode nicht erlaubt."
    });
  }

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "OPENAI_API_KEY fehlt. Bitte in Vercel unter Environment Variables eintragen."
    });
  }

  const { title, source, link, description } = req.body || {};

  if (!title || !link || !/^https?:\/\//i.test(link)) {
    return res.status(400).json({
      error: "Die Nachricht enthält ungültige Daten."
    });
  }

  const prompt = `
Du bist die professionelle Nachrichtenredaktion von SÜDTIROL+.

Erstelle einen sehr ausführlichen, gut recherchierten Nachrichtenbericht
über folgende Nachricht:

TITEL: ${title}
QUELLE: ${source || "Unbekannt"}
ORIGINAL-LINK: ${link}
BISHERIGE BESCHREIBUNG: ${description || "Keine Beschreibung vorhanden."}

RECHERCHE:
- Recherchiere im Internet nach möglichst vielen zuverlässigen Informationen.
- Nutze mehrere seriöse Nachrichtenquellen, wenn verfügbar.
- Suche nach Hintergründen, Zusammenhängen und Entwicklungen.
- Berücksichtige besonders Südtirol, Italien und Europa, sofern relevant.
- Vergleiche Informationen aus unterschiedlichen Quellen.
- Verwende aktuelle Informationen.
- Erfinde keine Fakten, Zahlen, Zitate oder Aussagen.
- Kennzeichne klar, wenn etwas noch unbestätigt ist.
- Bleibe sachlich und neutral.

AUFBAU:
1. Eine passende, informative Überschrift.
2. Eine ausführliche Einleitung.
3. Was genau passiert ist.
4. Wichtige Hintergründe und Vorgeschichte.
5. Weitere relevante Informationen und Zusammenhänge.
6. Reaktionen und Einschätzungen, sofern zuverlässig belegt.
7. Was als Nächstes passieren könnte oder bereits geplant ist.
8. Ein kurzes abschließendes Fazit.

SCHREIBSTIL:
- Schreibe auf verständlichem Deutsch.
- Schreibe in mehreren ausführlichen Absätzen.
- Erkläre schwierige Zusammenhänge verständlich.
- Vermeide unnötige Wiederholungen.
- Ziel: ungefähr 700 bis 1.200 Wörter, wenn genügend Informationen verfügbar sind.
- Schreibe keinen Bericht, der länger wirkt, indem er Fakten wiederholt.
- Gib ausschließlich den fertigen Bericht aus.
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
      signal: AbortSignal.timeout(120000)
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const apiError = data?.error?.message || "Keine genauere Fehlermeldung verfügbar.";

      console.error("OpenAI-Fehler:", response.status, apiError);

      return res.status(502).json({
        error: `OpenAI-Fehler (${response.status}): ${apiError}`
      });
    }

    const report = (data?.output || [])
      .filter(item => item.type === "message")
      .flatMap(item => item.content || [])
      .filter(item => item.type === "output_text")
      .map(item => item.text || "")
      .join("\n\n")
      .trim();

    if (!report) {
      console.error("Keine Berichtsausgabe erhalten:", data);

      return res.status(502).json({
        error: "Die KI hat keinen Bericht zurückgegeben. Bitte erneut versuchen."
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
    console.error("Fehler bei der Berichtserstellung:", error);

    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return res.status(504).json({
        error: "Zeitüberschreitung: Die Recherche hat zu lange gedauert. Bitte versuche es erneut."
      });
    }

    return res.status(500).json({
      error: `Technischer Fehler: ${error.message || "Unbekannter Fehler"}`
    });
  }
}
