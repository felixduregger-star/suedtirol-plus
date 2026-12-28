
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

const MAX_ITEMS_PER_FEED = 20;
const MAX_DESCRIPTION_LENGTH = 900;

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
    return String.fromCodePoint(Number(code));
  });

  result = result.replace(/&#x([0-9a-f]+);/gi, (_, code) => {
    return String.fromCodePoint(parseInt(code, 16));
  });

  return result;
}

function cleanText(value = "") {
  return decodeEntities(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function limitText(value, max = MAX_DESCRIPTION_LENGTH) {
  const text = cleanText(value);

  if (text.length <= max) return text;

  return text.slice(0, max).replace(/\s+\S*$/, "") + " …";
}

function extractTag(xml, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const regex = new RegExp(
      `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
      "i"
    );

    const match = xml.match(regex);

    if (match && match[1]) {
      return match[1].trim();
    }
  }

  return "";
}

function extractAttribute(xml, tagNames, attribute) {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const regex = new RegExp(
      `<${escaped}\\b[^>]*\\b${attribute}=["']([^"']+)["'][^>]*\\/?>`,
      "i"
    );

    const match = xml.match(regex);

    if (match) return decodeEntities(match[1]);
  }

  return "";
}

function extractImage(xml) {
  const image =
    extractAttribute(
      xml,
      ["media:content", "media:thumbnail"],
      "url"
    ) ||
    extractAttribute(xml, ["enclosure"], "url");

  if (image) return image;

  const description =
    extractTag(xml, [
      "content:encoded",
      "description",
      "summary"
    ]);

  const img = description.match(
    /<img[^>]+src=["']([^"']+)["']/i
  );

  return img ? decodeEntities(img[1]) : "";
}

function parseFeed(xml, feed) {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return items.slice(0, MAX_ITEMS_PER_FEED).map(item => {
    const title = cleanText(
      extractTag(item, ["title"])
    );

    const description = limitText(
      extractTag(item, [
        "content:encoded",
        "description",
        "summary"
      ])
    );

    const link =
      decodeEntities(extractTag(item, ["link"])) ||
      extractAttribute(item, ["link"], "href");

    const date = cleanText(
      extractTag(item, [
        "pubDate",
        "dc:date",
        "published",
        "updated"
      ])
    );

    return {
      title,
      description,
      link,
      date,
      image: extractImage(item),
      source: feed.source,
      category: feed.category,
      language: feed.language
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
      throw new Error(`Feed-Fehler ${response.status}`);
    }

    const xml = await response.text();

    return parseFeed(xml, feed);
  } catch (error) {
    console.error(
      `Fehler beim Laden von ${feed.source}:`,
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
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) return "";

    const html = await response.text();

    const candidates = [
      html.match(
        /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i
      ),
      html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i
      ),
      html.match(
        /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i
      )
    ];

    for (const match of candidates) {
      if (match && match[1]) {
        const description = limitText(match[1]);

        if (description.length > 25) return description;
      }
    }

    return "";
  } catch (error) {
    console.error("Artikelbeschreibung nicht verfügbar:", error.message);
    return "";
  }
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function splitText(text, maxLength = 450) {
  const words = text.split(/\s+/);
  const chunks = [];
  let current = "";

  for (const word of words) {
    if (
      (current + " " + word).trim().length > maxLength &&
      current
    ) {
      chunks.push(current);
      current = word;
    } else {
      current = (current + " " + word).trim();
    }
  }

  if (current) chunks.push(current);

  return chunks;
}

async function translateChunk(text, language) {
  if (!text || !language) return text;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url =
        "https://api.mymemory.translated.net/get?q=" +
        encodeURIComponent(text) +
        "&langpair=" +
        encodeURIComponent(`${language}|de`);

      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        throw new Error(`Übersetzungsfehler ${response.status}`);
      }

      const data = await response.json();

      const translated = data?.responseData?.translatedText;

      if (
        Number(data?.responseStatus) !== 200 ||
        !translated ||
        translated.trim() === text.trim()
      ) {
        throw new Error("Keine gültige Übersetzung erhalten");
      }

      return cleanText(translated);

    } catch (error) {
      console.error("Übersetzungsversuch fehlgeschlagen:", error.message);

      if (attempt < 2) {
        await wait(1200 * (attempt + 1));
      }
    }
  }

  return text;
}

async function translateToGerman(value, language) {
  const original = cleanText(value);

  if (!original || !language) return original;

  const chunks = splitText(original);
  const translated = [];

  for (const chunk of chunks) {
    translated.push(
      await translateChunk(chunk, language)
    );

    await wait(250);
  }

  return translated.join(" ");
}

async function finalizeItem(item) {
  let description = cleanText(item.description);

  if (
    item.source === "STOL" &&
    (!description || description.length < 25 || description === "-")
  ) {
    const fallback = await fetchArticleDescription(item.link);

    if (fallback) {
      description = fallback;
    }
  }

  const title = await translateToGerman(
    item.title,
    item.language
  );

  description = await translateToGerman(
    description,
    item.language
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

async function processWithLimit(items, limit = 2) {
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

    const allItems = feedResults.flat();

    const seenLinks = new Set();

    const uniqueItems = allItems.filter(item => {
      if (!item.link || seenLinks.has(item.link)) {
        return false;
      }

      seenLinks.add(item.link);
      return true;
    });

    uniqueItems.sort((a, b) => {
      const dateA = Date.parse(a.date) || 0;
      const dateB = Date.parse(b.date) || 0;

      return dateB - dateA;
    });

    const finalItems = await processWithLimit(
      uniqueItems,
      2
    );

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: finalItems
    });

  } catch (error) {
    console.error("API-Fehler:", error);

    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden",
      details: error.message
    });
  }
}
