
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

// HTML-Zeichen vollständig dekodieren
function decodeEntities(value = "") {
  const named = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
    auml: "ä",
    ouml: "ö",
    uuml: "ü",
    Auml: "Ä",
    Ouml: "Ö",
    Uuml: "Ü",
    szlig: "ß",
    bdquo: "„",
    ldquo: "“",
    rdquo: "”",
    lsquo: "‘",
    rsquo: "’",
    ndash: "–",
    mdash: "—",
    hellip: "…",
    euro: "€",
    copy: "©",
    reg: "®",
    deg: "°"
  };

  let result = String(value);

  // Mehrfach kodierte Zeichen behandeln
  for (let i = 0; i < 3; i++) {
    const previous = result;

    result = result.replace(
      /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
      (match, entity) => {
        if (entity.startsWith("#x") || entity.startsWith("#X")) {
          const code = parseInt(entity.slice(2), 16);
          return Number.isFinite(code) && code > 0 && code <= 0x10FFFF
            ? String.fromCodePoint(code)
            : match;
        }

        if (entity.startsWith("#")) {
          const code = parseInt(entity.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code <= 0x10FFFF
            ? String.fromCodePoint(code)
            : match;
        }

        return Object.prototype.hasOwnProperty.call(named, entity)
          ? named[entity]
          : match;
      }
    );

    if (result === previous) break;
  }

  return result;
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

function cleanText(value = "") {
  return decodeEntities(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, " ")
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

function parseFeed(xml, feed) {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return items.map(item => {
    const title = limitText(
      extractTag(item, "title"),
      250
    );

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

    // RSS-Antwort als Text lesen
    const xml = await response.text();

    return parseFeed(xml, feed);
  } catch (error) {
    console.error(`Fehler bei ${feed.source}:`, error);
    return [];
  }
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
    const results = await Promise.all(
      FEEDS.map(fetchFeed)
    );

    const allItems = results.flat();

    const uniqueItems = Array.from(
      new Map(
        allItems.map(item => [item.link, item])
      ).values()
    );

    uniqueItems.sort((a, b) => {
      return new Date(b.date).getTime() -
        new Date(a.date).getTime();
    });

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: uniqueItems
    });

  } catch (error) {
    console.error(error);

    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden"
    });
  }
}
