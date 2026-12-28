
const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "Südtirol"
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    source: "Rai News",
    category: "Italien"
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    source: "Tagesschau",
    category: "Welt"
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews",
    category: "Sport"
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
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) return "";

    return extractMetaDescription(await response.text());
  } catch {
    return "";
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
      category: feed.category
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

    // Fehlende Südtirol-Texte ergänzen
    if (feed.category === "Südtirol") {
      return Promise.all(items.map(async item => {
        if (
          !item.description ||
          item.description === "-" ||
          item.description.length < 25
        ) {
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

// Text in überschaubare Abschnitte teilen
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

// Übersetzung immer in Richtung Deutsch
async function translateToGerman(value) {
  const original = cleanText(value);
  if (!original) return "";

  const chunks = splitText(original);
  const translated = [];

  for (const chunk of chunks) {
    let success = false;

    // Zwei Versuche bei vorübergehenden Fehlern
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const url =
          "https://api.mymemory.translated.net/get?q=" +
          encodeURIComponent(chunk) +
          "&langpair=auto|de";

        const response = await fetch(url, {
          signal: AbortSignal.timeout(12000)
        });

        if (!response.ok) {
          throw new Error("Übersetzungsdienst nicht erreichbar");
        }

        const data = await response.json();
        const result = data?.responseData?.translatedText;

        if (
          data?.responseStatus !== 200 ||
          !result ||
          result === chunk
        ) {
          throw new Error("Keine gültige Übersetzung erhalten");
        }

        translated.push(cleanText(result));
        success = true;
        break;
      } catch (error) {
        console.error("Übersetzungsversuch fehlgeschlagen:", error);
      }
    }

    // Original behalten, falls beide Versuche fehlschlagen
    if (!success) {
      translated.push(chunk);
    }
  }

  return translated.join(" ");
}

async function finalizeItem(item) {
  const title = await translateToGerman(item.title);
  const description = await translateToGerman(item.description);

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
