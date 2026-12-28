
const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "southTyrol"
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    source: "Rai News",
    category: "italy"
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    source: "Tagesschau",
    category: "world"
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews Sport",
    category: "sport"
  }
];

function decodeEntities(value) {
  const entities = {
    "&auml;": "ä",
    "&ouml;": "ö",
    "&uuml;": "ü",
    "&Auml;": "Ä",
    "&Ouml;": "Ö",
    "&Uuml;": "Ü",
    "&szlig;": "ß",
    "&nbsp;": " ",
    "&ndash;": "–",
    "&mdash;": "—",
    "&bdquo;": "„",
    "&ldquo;": "“",
    "&quot;": '"',
    "&apos;": "'",
    "&#39;": "'"
  };

  let text = String(value || "");

  for (let i = 0; i < 3; i++) {
    text = text.replace(/&(?:[a-zA-Z]+|#\d+|#x[\da-fA-F]+);/g, entity => {
      if (entities[entity]) return entities[entity];

      const numeric = entity.match(/^&#(\d+);$/);
      if (numeric) return String.fromCodePoint(Number(numeric[1]));

      const hex = entity.match(/^&#x([\da-fA-F]+);$/i);
      if (hex) return String.fromCodePoint(parseInt(hex[1], 16));

      return entity;
    });
  }

  return text;
}

function extractTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
    "i"
  );

  const match = xml.match(regex);
  if (!match) return "";

  return match[1]
    .replace(/^<!\[CDATA\[/, "")
    .replace(/\]\]>$/, "")
    .trim();
}

function cleanText(value) {
  let text = decodeEntities(value);

  text = text
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return decodeEntities(text);
}

function limitText(value, max = 900) {
  const text = cleanText(value);

  if (text.length <= max) return text;

  const shortened = text.slice(0, max);
  const lastSpace = shortened.lastIndexOf(" ");

  return shortened.slice(0, lastSpace > 0 ? lastSpace : max) + "…";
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
  const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];

  return items.map(item => {
    const title = cleanText(extractTag(item, "title"));

    const encodedContent =
      extractTag(item, "content:encoded") ||
      extractTag(item, "description") ||
      extractTag(item, "summary");

    const description = limitText(encodedContent);

    const link =
      cleanText(extractTag(item, "link")) ||
      cleanText(extractTag(item, "guid"));

    const date =
      cleanText(extractTag(item, "pubDate")) ||
      cleanText(extractTag(item, "dc:date"));

    const image = extractImage(item);

    if (!title || !link || !/^https?:\/\//i.test(link)) {
      return null;
    }

    return {
      title,
      description,
      link,
      date,
      image,
      source: feed.source,
      category: feed.category
    };
  }).filter(Boolean);
}

async function fetchFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/1.0",
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error("RSS-Feed antwortet mit " + response.status);
    }

    const xml = await response.text();

    return parseFeed(xml, feed);

  } catch (error) {
    console.error("Fehler bei " + feed.source + ":", error.message);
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
      error: "Method not allowed"
    });
  }

  try {
    const results = await Promise.all(
      FEEDS.map(feed => fetchFeed(feed))
    );

    const allItems = results.flat();

    const seen = new Set();

    const uniqueItems = allItems.filter(item => {
      const key = item.link;

      if (seen.has(key)) return false;

      seen.add(key);
      return true;
    });

    uniqueItems.sort((a, b) => {
      const dateA = new Date(a.date).getTime() || 0;
      const dateB = new Date(b.date).getTime() || 0;

      return dateB - dateA;
    });

    if (uniqueItems.length === 0) {
      return res.status(502).json({
        error: "Keine Nachrichten konnten geladen werden.",
        updated: new Date().toISOString(),
        items: []
      });
    }

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: uniqueItems
    });

  } catch (error) {
    console.error("API-Fehler:", error);

    return res.status(500).json({
      error: "Fehler beim Laden der Nachrichten.",
      updated: new Date().toISOString(),
      items: []
    });
  }
}
