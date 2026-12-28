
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

const MAX_ARTICLE_LOOKUPS = 24;
const LOOKUP_CONCURRENCY = 6;
const ARTICLE_TIMEOUT = 5000;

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

function getAttribute(tag, attribute) {
  const escaped = attribute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const regex = new RegExp(
    `\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i"
  );

  const match = tag.match(regex);
  return match ? decodeEntities(match[1] || match[2] || match[3] || "") : "";
}

function normalizeImageUrl(value, baseUrl) {
  if (!value) return "";

  let url = decodeEntities(String(value).trim());

  if (!url || url.startsWith("data:")) return "";

  try {
    if (url.startsWith("//")) {
      url = "https:" + url;
    }

    const parsed = new URL(url, baseUrl);

    if (!["http:", "https:"].includes(parsed.protocol)) {
      return "";
    }

    return parsed.href;
  } catch {
    return "";
  }
}

/* Bild aus dem RSS-Eintrag suchen */
function extractImage(item, articleLink) {
  const candidates = [];

  // Media- und RSS-Bildangaben
  const imageTags = item.match(
    /<(?:media:content|media:thumbnail|enclosure|itunes:image|image)\b[^>]*>/gi
  ) || [];

  for (const tag of imageTags) {
    const type = getAttribute(tag, "type");
    const medium = getAttribute(tag, "medium");

    if (
      type &&
      !type.toLowerCase().startsWith("image/") &&
      !/image/i.test(medium)
    ) {
      continue;
    }

    const url =
      getAttribute(tag, "url") ||
      getAttribute(tag, "href") ||
      getAttribute(tag, "src");

    if (url) candidates.push(url);
  }

  // Bilder im Beschreibungstext und content:encoded
  const imageContent = [
    extractTag(item, "content:encoded"),
    extractTag(item, "description"),
    extractTag(item, "summary")
  ].join(" ");

  const imageTagsInContent = imageContent.match(/<img\b[^>]*>/gi) || [];

  for (const tag of imageTagsInContent) {
    const src =
      getAttribute(tag, "data-src") ||
      getAttribute(tag, "data-original") ||
      getAttribute(tag, "src");

    if (src) candidates.push(src);

    const srcset = getAttribute(tag, "srcset");

    if (srcset) {
      const first = srcset.split(",")[0].trim().split(/\s+/)[0];
      if (first) candidates.push(first);
    }
  }

  for (const candidate of candidates) {
    const normalized = normalizeImageUrl(candidate, articleLink);
    if (normalized) return normalized;
  }

  return "";
}

/* Metadaten einer Nachrichtenseite auslesen */
function extractArticleMetadata(html, pageUrl) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  let description = "";
  let image = "";

  for (const tag of tags) {
    const name =
      getAttribute(tag, "property") ||
      getAttribute(tag, "name") ||
      getAttribute(tag, "itemprop");

    const content = getAttribute(tag, "content");

    if (!content) continue;

    const key = name.toLowerCase();

    if (
      !description &&
      ["description", "og:description", "twitter:description"].includes(key)
    ) {
      description = limitText(content, 900);
    }

    if (
      !image &&
      [
        "og:image",
        "og:image:url",
        "twitter:image",
        "twitter:image:src",
        "image"
      ].includes(key)
    ) {
      image = normalizeImageUrl(content, pageUrl);
    }
  }

  // Alternative: Bild über link rel="image_src"
  if (!image) {
    const linkTags = html.match(/<link\b[^>]*>/gi) || [];

    for (const tag of linkTags) {
      const rel = getAttribute(tag, "rel").toLowerCase();

      if (rel.includes("image_src")) {
        image = normalizeImageUrl(
          getAttribute(tag, "href"),
          pageUrl
        );

        if (image) break;
      }
    }
  }

  // Alternative: JSON-LD-Bild
  if (!image) {
    const scripts = html.match(
      /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi
    ) || [];

    for (const script of scripts) {
      const jsonText = script
        .replace(/^<script\b[^>]*>/i, "")
        .replace(/<\/script>$/i, "");

      try {
        const data = JSON.parse(jsonText);
        const found = findJsonImage(data);

        if (found) {
          image = normalizeImageUrl(found, pageUrl);
          if (image) break;
        }
      } catch {
        // Ungültige JSON-LD-Daten überspringen
      }
    }
  }

  // Letzter Versuch: erstes großes Artikelbild
  if (!image) {
    const articleImages = html.match(/<img\b[^>]*>/gi) || [];

    for (const tag of articleImages) {
      const width = Number(getAttribute(tag, "width") || 0);
      const height = Number(getAttribute(tag, "height") || 0);

      const src =
        getAttribute(tag, "data-src") ||
        getAttribute(tag, "data-original") ||
        getAttribute(tag, "src");

      if (!src) continue;

      if ((width && width < 180) || (height && height < 100)) {
        continue;
      }

      const normalized = normalizeImageUrl(src, pageUrl);

      if (normalized) {
        image = normalized;
        break;
      }
    }
  }

  return { description, image };
}

function findJsonImage(data) {
  if (!data || typeof data !== "object") return "";

  if (Array.isArray(data)) {
    for (const item of data) {
      const result = findJsonImage(item);
      if (result) return result;
    }
    return "";
  }

  if (data.image) {
    if (typeof data.image === "string") return data.image;

    if (Array.isArray(data.image)) {
      for (const image of data.image) {
        if (typeof image === "string") return image;
        if (image?.url) return image.url;
      }
    }

    if (typeof data.image === "object" && data.image.url) {
      return data.image.url;
    }
  }

  if (data.thumbnailUrl) return data.thumbnailUrl;

  for (const key of ["mainEntity", "mainEntityOfPage", "article", "item"]) {
    if (data[key]) {
      const result = findJsonImage(data[key]);
      if (result) return result;
    }
  }

  return "";
}

/* Beschreibung und Bild direkt von der Nachrichtenseite holen */
async function fetchArticleMetadata(link) {
  if (!link || !/^https?:\/\//i.test(link)) {
    return { description: "", image: "" };
  }

  try {
    const response = await fetch(link, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
        "Accept": "text/html,application/xhtml+xml"
      },
      signal: AbortSignal.timeout(ARTICLE_TIMEOUT)
    });

    if (!response.ok) {
      return { description: "", image: "" };
    }

    const html = await response.text();

    return extractArticleMetadata(html, link);
  } catch {
    return { description: "", image: "" };
  }
}

/* RSS-Feed auslesen */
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
      image: extractImage(item, link),
      source: feed.source,
      category: feed.category
    };
  }).filter(item => item.title && item.link);
}

async function fetchFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/2.0",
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

/* Text in überschaubare Abschnitte teilen */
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

/* Übersetzung immer in Richtung Deutsch */
async function translateToGerman(value) {
  const original = cleanText(value);
  if (!original) return "";

  const chunks = splitText(original);
  const translated = [];

  for (const chunk of chunks) {
    let success = false;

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

    if (!success) {
      translated.push(chunk);
    }
  }

  return translated.join(" ");
}

/* Fehlende Bilder und Beschreibungen ergänzen */
async function enrichMissingImages(items) {
  const candidates = items
    .filter(item => {
      return (
        !item.image ||
        !item.description ||
        item.description.length < 25 ||
        item.description === "-"
      );
    })
    .slice(0, MAX_ARTICLE_LOOKUPS);

  let index = 0;

  async function worker() {
    while (index < candidates.length) {
      const item = candidates[index++];

      const metadata = await fetchArticleMetadata(item.link);

      if (!item.image && metadata.image) {
        item.image = metadata.image;
      }

      if (
        (!item.description ||
          item.description.length < 25 ||
          item.description === "-") &&
        metadata.description
      ) {
        item.description = metadata.description;
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(LOOKUP_CONCURRENCY, candidates.length) },
    () => worker()
  );

  await Promise.all(workers);

  return items;
}

/* Einzelne Nachricht übersetzen */
async function finalizeItem(item) {
  const title = await translateToGerman(item.title);
  const description = await translateToGerman(item.description);

  return {
    title,
    description,
    link: decodeEntities(item.link),
    date: cleanText(item.date),
    image: normalizeImageUrl(item.image, item.link),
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

    // Fehlende Bilder direkt auf den Nachrichtenseiten suchen
    await enrichMissingImages(uniqueItems);

    // Nachrichten ins Deutsche übersetzen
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
