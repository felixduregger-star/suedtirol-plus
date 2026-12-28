
const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "suedtirol",
    language: null
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    source: "Rai News",
    category: "italien",
    language: "it"
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    source: "Tagesschau",
    category: "welt",
    language: null
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews",
    category: "sport",
    language: "en"
  }
];

const MAX_ITEMS_PER_FEED = 10;

function decodeEntities(value = "") {
  const entities = {
    "&auml;": "ä",
    "&ouml;": "ö",
    "&uuml;": "ü",
    "&Auml;": "Ä",
    "&Ouml;": "Ö",
    "&Uuml;": "Ü",
    "&szlig;": "ß",
    "&bdquo;": "„",
    "&ldquo;": "“",
    "&rdquo;": "”",
    "&lsquo;": "‘",
    "&rsquo;": "’",
    "&ndash;": "–",
    "&mdash;": "—",
    "&hellip;": "…",
    "&nbsp;": " ",
    "&amp;": "&",
    "&quot;": '"',
    "&apos;": "'",
    "&lt;": "<",
    "&gt;": ">"
  };

  let result = String(value);

  for (const [entity, character] of Object.entries(entities)) {
    result = result.replace(
      new RegExp(entity, "gi"),
      character
    );
  }

  result = result.replace(/&#(\d+);/g, (_, code) => {
    try {
      return String.fromCodePoint(Number(code));
    } catch {
      return "";
    }
  });

  result = result.replace(/&#x([0-9a-f]+);/gi, (_, code) => {
    try {
      return String.fromCodePoint(parseInt(code, 16));
    } catch {
      return "";
    }
  });

  return result;
}

function cleanText(value = "") {
  return decodeEntities(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function limitText(value, max = 900) {
  const text = cleanText(value);

  if (text.length <= max) return text;

  return text.slice(0, max).replace(/\s+\S*$/, "") + " …";
}

function extractTag(xml, tags) {
  for (const tag of tags) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const regex = new RegExp(
      `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
      "i"
    );

    const match = xml.match(regex);

    if (match?.[1]) return match[1].trim();
  }

  return "";
}

function extractAttribute(xml, tags, attribute) {
  for (const tag of tags) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const regex = new RegExp(
      `<${escaped}\\b[^>]*\\b${attribute}=["']([^"']+)["'][^>]*\\/?>`,
      "i"
    );

    const match = xml.match(regex);

    if (match?.[1]) return decodeEntities(match[1]);
  }

  return "";
}

function extractImage(xml) {
  const image =
    extractAttribute(xml, ["media:content", "media:thumbnail"], "url") ||
    extractAttribute(xml, ["enclosure"], "url");

  if (image) return image;

  const description = extractTag(xml, [
    "content:encoded",
    "description",
    "summary"
  ]);

  const match = description.match(
    /<img[^>]+src=["']([^"']+)["']/i
  );

  return match ? decodeEntities(match[1]) : "";
}

function parseFeed(xml, feed) {
  const entries = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return entries
    .slice(0, MAX_ITEMS_PER_FEED)
    .map(item => ({
      title: cleanText(extractTag(item, ["title"])),
      description: limitText(
        extractTag(item, [
          "content:encoded",
          "description",
          "summary"
        ])
      ),
      link:
        decodeEntities(extractTag(item, ["link"])) ||
        extractAttribute(item, ["link"], "href"),
      date: cleanText(
        extractTag(item, [
          "pubDate",
          "dc:date",
          "published",
          "updated"
        ])
      ),
      image: extractImage(item),
      source: feed.source,
      category: feed.category,
      language: feed.language
    }))
    .filter(item => item.title && item.link);
}

async function fetchFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/1.0",
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) {
      throw new Error(`Feed-Fehler ${response.status}`);
    }

    return parseFeed(await response.text(), feed);
  } catch (error) {
    console.error(
      `Fehler bei ${feed.source}:`,
      error.message
    );

    return [];
  }
}

async function fetchArticleDescription(link) {
  if (!link || !/^https?:\/\//i.test(link)) return "";

  try {
    const response = await fetch(link, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/1.0)",
        "Accept": "text/html"
      },
      signal: AbortSignal.timeout(4000)
    });

    if (!response.ok) return "";

    const html = await response.text();

    const patterns = [
      /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i,
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i,
      /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i
    ];

    for (const pattern of patterns) {
      const match = html.match(pattern);

      if (match?.[1]) {
        const description = limitText(match[1]);

        if (description.length > 25) return description;
      }
    }

    return "";
  } catch {
    return "";
  }
}

async function addMissingDescriptions(items) {
  const missing = items.filter(item =>
    item.source === "STOL" &&
    (!item.description ||
      item.description.length < 25 ||
      item.description === "-")
  );

  await Promise.all(
    missing.slice(0, 4).map(async item => {
      const description = await fetchArticleDescription(item.link);

      if (description) {
        item.description = description;
      }
    })
  );

  return items;
}

async function translateText(text, language) {
  const original = cleanText(text);

  if (!original || !language) return original;

  try {
    const url =
      "https://translate.googleapis.com/translate_a/single" +
      "?client=gtx&sl=" + language +
      "&tl=de&dt=t&q=" +
      encodeURIComponent(original.slice(0, 1200));

    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      throw new Error(`Übersetzungsfehler ${response.status}`);
    }

    const data = await response.json();

    const translated = Array.isArray(data?.[0])
      ? data[0]
          .map(part => part?.[0] || "")
          .join("")
      : "";

    if (!translated.trim()) {
      throw new Error("Leere Übersetzung");
    }

    return cleanText(translated);

  } catch (error) {
    console.error(
      "Google-Übersetzung fehlgeschlagen:",
      error.message
    );

    return original;
  }
}

async function finalizeItem(item) {
  const language = item.language;

  const title = await translateText(
    item.title,
    language
  );

  const description = await translateText(
    item.description,
    language
  );

  return {
    title,
    description: limitText(description),
    link: decodeEntities(item.link),
    date: cleanText(item.date),
    image: decodeEntities(item.image),
    source: cleanText(item.source),
    category: cleanText(item.category)
  };
}

async function processWithLimit(items, limit = 3) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;

      if (index >= items.length) return;

      results[index] = await finalizeItem(items[index]);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(limit, items.length) },
      () => worker()
    )
  );

  return results;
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
    const feedResults = await Promise.all(
      FEEDS.map(fetchFeed)
    );

    let allItems = feedResults.flat();

    const seenLinks = new Set();

    allItems = allItems.filter(item => {
      if (seenLinks.has(item.link)) return false;

      seenLinks.add(item.link);
      return true;
    });

    allItems.sort((a, b) => {
      const dateA = Date.parse(a.date) || 0;
      const dateB = Date.parse(b.date) || 0;

      return dateB - dateA;
    });

    await addMissingDescriptions(allItems);

    const finalItems = await processWithLimit(
      allItems,
      3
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
