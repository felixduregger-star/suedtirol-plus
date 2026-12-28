const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    source: "STOL",
    category: "suedtirol",
    language: null
  },
  {
    url: "https://rss.orf.at/suedtirol.xml",
    source: "ORF Südtirol",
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
    url: "https://rss.orf.at/news.xml",
    source: "ORF News",
    category: "welt",
    language: null
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=news",
    source: "Euronews",
    category: "welt",
    language: "en"
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    source: "Euronews Sport",
    category: "sport",
    language: "en"
  }
];

const MAX_ITEMS_PER_FEED = 10;
const MAX_DESCRIPTION_LENGTH = 1000;
const MAX_ARTICLE_LOOKUPS = 24;

function decodeEntities(value = "") {
  const namedEntities = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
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
    nbsp: " "
  };

  return String(value).replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity) => {
      if (entity[0] === "#") {
        try {
          const code = entity[1].toLowerCase() === "x"
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);

          return String.fromCodePoint(code);
        } catch {
          return "";
        }
      }

      return namedEntities[entity] ?? namedEntities[entity.toLowerCase()] ?? match;
    }
  );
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

function limitText(value, max = MAX_DESCRIPTION_LENGTH) {
  const text = cleanText(value);

  if (text.length <= max) return text;

  return text.slice(0, max)
    .replace(/\s+\S*$/, "")
    .trim() + " …";
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractTag(xml, tags) {
  for (const tag of tags) {
    const escaped = escapeRegex(tag);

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
    const escaped = escapeRegex(tag);

    const regex = new RegExp(
      `<${escaped}\\b[^>]*\\b${escapeRegex(attribute)}=["']([^"']+)["'][^>]*>`,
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
    "description",
    "summary",
    "content:encoded"
  ]);

  const match = description.match(
    /<img[^>]+src=["']([^"']+)["']/i
  );

  return match ? decodeEntities(match[1]) : "";
}

function extractLink(xml) {
  const normalLink = extractTag(xml, ["link"]);

  if (normalLink) return decodeEntities(normalLink);

  return extractAttribute(xml, ["link"], "href");
}

function parseFeed(xml, feed) {
  const entries = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return entries
    .slice(0, MAX_ITEMS_PER_FEED)
    .map(item => {
      const description = extractTag(item, [
        "description",
        "summary",
        "content:encoded",
        "content"
      ]);

      return {
        title: cleanText(extractTag(item, ["title"])),
        description: limitText(description),
        link: extractLink(item),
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
      };
    })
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

    const xml = await response.text();
    return parseFeed(xml, feed);

  } catch (error) {
    console.error(
      `Fehler bei ${feed.source}:`,
      error.message
    );

    return [];
  }
}

/*
 * Liest nur öffentlich verfügbare Kurzbeschreibungen
 * aus den Metadaten einer Nachrichtenseite.
 * Es wird nicht der vollständige Artikel übernommen.
 */

function extractMetaContent(html, key, attribute = "name") {
  const escapedKey = escapeRegex(key);

  const patterns = [
    new RegExp(
      `<meta\\b(?=[^>]*\\b${attribute}=["']${escapedKey}["'])[^>]*\\bcontent=["']([^"']*)["'][^>]*>`,
      "i"
    ),
    new RegExp(
      `<meta\\b(?=[^>]*\\bcontent=["'][^"']*["'])[^>]*\\b${attribute}=["']${escapedKey}["'][^>]*>`,
      "i"
    )
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]);
  }

  return "";
}

function findJsonDescription(value) {
  if (!value) return "";

  if (Array.isArray(value)) {
    for (const entry of value) {
      const result = findJsonDescription(entry);
      if (result) return result;
    }
    return "";
  }

  if (typeof value !== "object") return "";

  if (typeof value.description === "string") {
    return value.description;
  }

  if (value["@graph"]) {
    const result = findJsonDescription(value["@graph"]);
    if (result) return result;
  }

  return "";
}

function extractJsonLdDescription(html) {
  const scripts = html.match(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi
  ) || [];

  for (const script of scripts) {
    const content = script
      .replace(/^<script\b[^>]*>/i, "")
      .replace(/<\/script>$/i, "")
      .trim();

    try {
      const data = JSON.parse(content);
      const description = findJsonDescription(data);

      if (description) return description;
    } catch {
      // Ungültige JSON-LD-Daten überspringen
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
      redirect: "follow",
      signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) return "";

    const html = await response.text();

    const candidates = [
      extractMetaContent(html, "og:description", "property"),
      extractMetaContent(html, "description", "name"),
      extractMetaContent(html, "twitter:description", "name"),
      extractJsonLdDescription(html)
    ];

    for (const candidate of candidates) {
      const description = limitText(candidate);

      if (
        description.length > 70 &&
        !description.startsWith("http")
      ) {
        return description;
      }
    }

    return "";

  } catch {
    return "";
  }
}

async function processWithLimit(items, limit, callback) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;

      if (index >= items.length) return;

      results[index] = await callback(items[index], index);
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

async function addMissingDescriptions(items) {
  const candidates = items
    .filter(item =>
      !item.description ||
      item.description.length < 220 ||
      item.description === "-"
    )
    .slice(0, MAX_ARTICLE_LOOKUPS);

  await processWithLimit(candidates, 4, async item => {
    const description = await fetchArticleDescription(item.link);

    if (
      description &&
      description.length > (item.description || "").length
    ) {
      item.description = description;
    }

    return item;
  });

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
      encodeURIComponent(original.slice(0, 1800));

    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      throw new Error(`Übersetzungsfehler ${response.status}`);
    }

    const data = await response.json();

    const translated = Array.isArray(data?.[0])
      ? data[0].map(part => part?.[0] || "").join("")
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

  const [title, description] = await Promise.all([
    translateText(item.title, language),
    translateText(item.description, language)
  ]);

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

function removeDuplicateLinks(items) {
  const seen = new Set();

  return items.filter(item => {
    try {
      const url = new URL(item.link);
      url.hash = "";
      url.search = "";

      const key = url.toString().replace(/\/$/, "");

      if (seen.has(key)) return false;

      seen.add(key);
      return true;

    } catch {
      if (seen.has(item.link)) return false;

      seen.add(item.link);
      return true;
    }
  });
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

    allItems = removeDuplicateLinks(allItems);

    allItems.sort((a, b) => {
      const dateA = Date.parse(a.date) || 0;
      const dateB = Date.parse(b.date) || 0;
      return dateB - dateA;
    });

    await addMissingDescriptions(allItems);

    const finalItems = await processWithLimit(
      allItems,
      4,
      finalizeItem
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
