
const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "suedtirol"
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    source: "Rai News",
    category: "italien"
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    source: "Tagesschau",
    category: "welt"
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews Sport",
    category: "sport"
  }
];

function decodeEntities(value = "") {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    );
}

function extractTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
    "i"
  );

  const match = xml.match(regex);
  return match ? match[1].trim() : "";
}

function cleanText(value = "") {
  return decodeEntities(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function limitText(value, max = 900) {
  const text = cleanText(value);
  if (text.length <= max) return text;

  const cut = text.lastIndexOf(" ", max);
  return text.slice(0, cut > 0 ? cut : max) + " …";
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

    const content =
      extractTag(item, "content:encoded") ||
      extractTag(item, "description") ||
      extractTag(item, "summary");

    const description = limitText(content, 900);

    const link =
      cleanText(extractTag(item, "link")) ||
      cleanText(extractTag(item, "guid"));

    const date =
      cleanText(extractTag(item, "pubDate")) ||
      cleanText(extractTag(item, "dc:date"));

    const image = extractImage(item);

    return {
      title,
      description,
      link,
      date,
      image,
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
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    // RSS-Antwort als Text einlesen
    const xml = await response.text();

    return parseFeed(xml, feed);
  } catch (error) {
    console.error(`Feed-Fehler (${feed.source}):`, error.message);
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

    const uniqueItems = Array.from(
      new Map(
        allItems.map(item => [item.link, item])
      ).values()
    );

    uniqueItems.sort((a, b) => {
      const dateA = Date.parse(a.date) || 0;
      const dateB = Date.parse(b.date) || 0;
      return dateB - dateA;
    });

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: uniqueItems
    });

  } catch (error) {
    console.error("News API Fehler:", error);

    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden."
    });
  }
}
