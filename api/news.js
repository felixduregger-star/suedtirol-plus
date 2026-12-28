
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

// HTML-Zeichen und deutsche Umlaute umwandeln
function decodeEntities(value = "") {
  const entities = {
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
    deg: "°",
    trade: "™",
    middot: "·",
    bull: "•",
    laquo: "«",
    raquo: "»",
    acute: "´"
  };

  let result = String(value);

  // Mehrfach kodierte Zeichen ebenfalls umwandeln
  for (let i = 0; i < 5; i++) {
    const previous = result;

    result = result.replace(
      /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,
      (match, entity) => {
        if (/^#x/i.test(entity)) {
          const number = parseInt(entity.slice(2), 16);

          return Number.isInteger(number) &&
            number > 0 &&
            number <= 0x10ffff
            ? String.fromCodePoint(number)
            : match;
        }

        if (entity.startsWith("#")) {
          const number = parseInt(entity.slice(1), 10);

          return Number.isInteger(number) &&
            number > 0 &&
            number <= 0x10ffff
            ? String.fromCodePoint(number)
            : match;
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

// Text bereinigen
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

// XML-Tags auslesen
function extractTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const regex = new RegExp(
    `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}\\s*>`,
    "i"
  );

  const match = xml.match(regex);
  return match ? match[1] : "";
}

// Bildadresse auslesen
function extractImage(item) {
  const patterns = [
    /<media:content[^>]+url=["']([^"']+)["']/i,
    /<media:thumbnail[^>]+url=["']([^"']+)["']/i,
    /<enclosure[^>]+url=["']([^"']+)["']/i,
    /<img[^>]+src=["']([^"']+)["']/i
  ];

  for (const pattern of patterns) {
    const match = item.match(pattern);

    if (match) {
      return decodeEntities(match[1]);
    }
  }

  return "";
}

// RSS-Nachrichten auslesen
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
      link: decodeEntities(link),
      date,
      image: extractImage(item),
      source: feed.source,
      category: feed.category
    };
  }).filter(item => item.title && item.link);
}

// RSS-Feed laden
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

    return parseFeed(xml, feed);
  } catch (error) {
    console.error(`Fehler bei ${feed.source}:`, error);
    return [];
  }
}

// LETZTE SICHERHEITSPRÜFUNG:
// Alle Textfelder vor der Ausgabe nochmals umwandeln
function finalizeItem(item) {
  return {
    ...item,
    title: cleanText(item.title),
    description: cleanText(item.description),
    link: decodeEntities(item.link),
    date: cleanText(item.date),
    image: decodeEntities(item.image),
    source: cleanText(item.source),
    category: cleanText(item.category)
  };
}

// API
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

    // Doppelte Nachrichten entfernen
    const uniqueItems = Array.from(
      new Map(
        allItems.map(item => [item.link, item])
      ).values()
    );

    // Neueste Nachrichten zuerst
    uniqueItems.sort((a, b) => {
      return new Date(b.date).getTime() -
        new Date(a.date).getTime();
    });

    // Alle Nachrichten vor der Ausgabe bereinigen
    const finalItems = uniqueItems.map(finalizeItem);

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
