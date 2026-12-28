
const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "Südtirol",
    translate: false
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    source: "Rai News",
    category: "Italien",
    translate: true
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    source: "Tagesschau",
    category: "Welt",
    translate: false
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews",
    category: "Sport",
    translate: true
  }
];

function decodeEntities(value = "") {
  const entities = {
    amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
    nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü",
    Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
    bdquo: "„", ldquo: "“", rdquo: "”",
    lsquo: "‘", rsquo: "’", ndash: "–", mdash: "—",
    hellip: "…", euro: "€", copy: "©", reg: "®",
    laquo: "«", raquo: "»", bull: "•", middot: "·"
  };

  let result = String(value);

  for (let i = 0; i < 5; i++) {
    const previous = result;

    result = result.replace(
      /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
      (match, entity) => {
        if (/^#x/i.test(entity)) {
          const n = parseInt(entity.slice(2), 16);
          return n > 0 && n <= 0x10ffff
            ? String.fromCodePoint(n) : match;
        }

        if (entity.startsWith("#")) {
          const n = parseInt(entity.slice(1), 10);
          return n > 0 && n <= 0x10ffff
            ? String.fromCodePoint(n) : match;
        }

        return Object.prototype.hasOwnProperty.call(entities, entity)
          ? entities[entity]
          : match;
      }
    );

    if (result === previous) break;
  }

  return result;
}

function cleanText(value = "") {
  return decodeEntities(
    String(value)
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]*>/g, " ")
  )
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function limitText(value, max = 1200) {
  const text = cleanText(value);
  return text.length > max
    ? text.slice(0, max).trim() + "…"
    : text;
}

function extractTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}\\s*>`,
    "i"
  );

  const match = xml.match(regex);
  return match ? match[1] : "";
}

function extractImage(item) {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<enclosure[^>]+url=["']([^"']+)["']/i,
    /<img[^>]+src=["']([^"']+)["']/i
  ];

  for (const pattern of patterns) {
    const match = item.match(pattern);
    if (match) return decodeEntities(match[1]);
  }

  return "";
}

// Kurze Beschreibung aus den Metadaten einer Artikelseite holen
function extractMetaDescription(html) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const name =
      tag.match(/\b(?:name|property)=["']([^"']+)["']/i)?.[1] || "";

    const content =
      tag.match(/\bcontent=["']([^"']*)["']/i)?.[1] || "";

    if (
      ["description", "og:description", "twitter:description"]
        .includes(name.toLowerCase()) &&
      content
    ) {
      return limitText(content, 700);
    }
  }

  return "";
}

async function fetchArticleDescription(link) {
  if (!link || !/^https?:\/\//i.test(link)) return "";

  try {
    const response = await fetch(link, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/1.0)",
        "Accept": "text/html"
      },
      signal: AbortSignal.timeout(9000)
    });

    if (!response.ok) return "";

    const html = await response.text();
    return extractMetaDescription(html);
  } catch (error) {
    console.error("Artikelbeschreibung nicht verfügbar:", error);
    return "";
  }
}

// Übersetzung in kleinere Textabschnitte aufteilen
function splitText(text, maxLength = 450) {
  const words = text.split(/\s+/);
  const chunks = [];
  let current = "";

  for (const word of words) {
    if ((current + " " + word).trim().length > maxLength && current) {
      chunks.push(current);
      current = word;
    } else {
      current = (current + " " + word).trim();
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

// Übersetzung über MyMemory
async function translateToGerman(text) {
  const original = cleanText(text);
  if (!original) return "";

  try {
    const chunks = splitText(original);
    const translated = [];

    for (const chunk of chunks) {
      const url =
        "https://api.mymemory.translated.net/get?q=" +
        encodeURIComponent(chunk) +
        "&langpair=auto|de";

      const response = await fetch(url, {
        signal: AbortSignal.timeout(10000)
      });

      if (!response.ok) {
        throw new Error("Übersetzungsdienst nicht erreichbar");
      }

      const data = await response.json();
      const result = data?.responseData?.translatedText;

      if (!result || data.responseStatus !== 200) {
        throw new Error("Übersetzung nicht verfügbar");
      }

      translated.push(cleanText(result));
    }

    return translated.join(" ");
  } catch (error) {
    console.error("Übersetzung fehlgeschlagen:", error);
    return original;
  }
}

function parseFeed(xml, feed) {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return items.map(item => {
    const title = limitText(extractTag(item, "title"), 250);

    const description =
      extractTag(item, "content:encoded") ||
      extractTag(item, "description") ||
      extractTag(item, "summary");

    const link =
      cleanText(extractTag(item, "link")) ||
      cleanText(extractTag(item, "guid"));

    const date =
      cleanText(extractTag(item, "pubDate")) ||
      cleanText(extractTag(item, "dc:date"));

    return {
      title,
      description: limitText(description),
      link,
      date,
      image: extractImage(item),
      source: feed.source,
      category: feed.category,
      translate: feed.translate
    };
  }).filter(item => item.title && item.link);
}

async function fetchFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/1.0",
        "Accept": "application/rss+xml, application/xml, text/xml, */*"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(`Feed-Fehler: ${response.status}`);
    }

    const xml = await response.text();
    const items = parseFeed(xml, feed);

    // Bei STOL fehlende Beschreibungen ergänzen
    if (feed.source === "STOL") {
      return Promise.all(items.map(async item => {
        const missing =
          !item.description ||
          item.description === "-" ||
          item.description.length < 25;

        if (missing) {
          const fallback = await fetchArticleDescription(item.link);
          if (fallback) item.description = fallback;
        }

        return item;
      }));
    }

    return items;
  } catch (error) {
    console.error(`Fehler bei ${feed.source}:`, error);
    return [];
  }
}

async function finalizeItem(item) {
  let title = cleanText(item.title);
  let description = cleanText(item.description);

  // Italienische und englische Quellen übersetzen
  if (item.translate) {
    title = await translateToGerman(title);

    if (description && description !== "-") {
      description = await translateToGerman(description);
    }
  }

  return {
    title,
    description,
    link: decodeEntities(item.link),
    date: cleanText(item.date),
    image: decodeEntities(item.image),
    source: cleanText(item.source),
    category: cleanText(item.category)
  };
}

export default async function handler(req, res) {
  res.setHeader(
    "Cache-Control",
    "s-maxage=900, stale-while-revalidate=1800"
  );

  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Methode nicht erlaubt"
    });
  }

  try {
    const results = await Promise.all(FEEDS.map(fetchFeed));
    const allItems = results.flat();

    const uniqueItems = Array.from(
      new Map(allItems.map(item => [item.link, item])).values()
    );

    uniqueItems.sort((a, b) => {
      return new Date(b.date).getTime() -
        new Date(a.date).getTime();
    });

    // Übersetzungen parallel ausführen
    const finalItems = await Promise.all(
      uniqueItems.map(finalizeItem)
    );

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: finalItems
    });

  } catch (error) {
    console.error("API-Fehler:", error);

    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden"
    });
  }
}
