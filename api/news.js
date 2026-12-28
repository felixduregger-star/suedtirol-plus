
const FEEDS = [
  { url: "https://www.stol.it/feed", source: "STOL", category: "suedtirol", language: null },
  { url: "https://rss.orf.at/suedtirol.xml", source: "ORF Südtirol", category: "suedtirol", language: null },
  { url: "https://www.rainews.it/rss/tutti", source: "Rai News", category: "italien", language: "it" },
  { url: "https://www.tagesschau.de/xml/rss2", source: "Tagesschau", category: "welt", language: null },
  { url: "https://rss.orf.at/news.xml", source: "ORF News", category: "welt", language: null },
  { url: "https://www.euronews.com/rss?format=mrss&level=theme&name=news", source: "Euronews", category: "welt", language: "en" },
  { url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport", source: "Euronews Sport", category: "sport", language: "en" }
];

const MAX_ITEMS_PER_FEED = 10;
const MAX_DESCRIPTION_LENGTH = 1600;
const MAX_IMAGE_LOOKUPS = 28;
const MAX_DESCRIPTION_LOOKUPS = 12;

function decode(value = "") {
  const entities = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä",
    Ouml: "Ö", Uuml: "Ü", szlig: "ß",
    bdquo: "„", ldquo: "“", rdquo: "”",
    ndash: "–", mdash: "—", hellip: "…"
  };

  return String(value).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === "#") {
      const code = entity[1].toLowerCase() === "x"
        ? parseInt(entity.slice(2), 16)
        : parseInt(entity.slice(1), 10);

      try {
        return String.fromCodePoint(code);
      } catch {
        return "";
      }
    }

    return entities[entity] ?? entities[entity.toLowerCase()] ?? match;
  });
}

function clean(value = "") {
  return decode(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function limit(value, max = MAX_DESCRIPTION_LENGTH) {
  const text = clean(value);
  if (text.length <= max) return text;
  return text.slice(0, max).replace(/\s+\S*$/, "").trim() + " …";
}

function safeUrl(value, base) {
  if (!value) return "";

  try {
    const url = new URL(decode(value).trim(), base);

    if (!["http:", "https:"].includes(url.protocol)) return "";
    if (["localhost", "127.0.0.1", "::1"].includes(url.hostname)) return "";
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)) return "";

    return url.href;
  } catch {
    return "";
  }
}

function tag(xml, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = xml.match(new RegExp(
      `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i"
    ));

    if (match?.[1]) return match[1].trim();
  }

  return "";
}

function getAttr(html, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(
    `\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"
  ));

  return decode(match?.[1] || match?.[2] || match?.[3] || "");
}

function attribute(xml, names, attr) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = xml.match(new RegExp(
      `<${escaped}\\b[^>]*>`, "i"
    ));

    if (match) {
      const value = getAttr(match[0], attr);
      if (value) return value;
    }
  }

  return "";
}

function extractSrcset(value, base) {
  if (!value) return "";

  const first = value.split(",")[0].trim().split(/\s+/)[0];
  return safeUrl(first, base);
}

function extractHtmlImage(html, base) {
  const images = html.match(/<img\b[^>]*>/gi) || [];

  for (const image of images) {
    const src =
      getAttr(image, "data-src") ||
      getAttr(image, "data-original") ||
      getAttr(image, "data-lazy-src") ||
      getAttr(image, "src") ||
      extractSrcset(getAttr(image, "srcset"), base);

    const url = safeUrl(src, base);

    if (url && !/logo|icon|avatar|pixel|tracking/i.test(url)) {
      return url;
    }
  }

  return "";
}

function extractMedia(xml, base) {
  let image =
    attribute(xml, ["media:content", "media:thumbnail"], "url") ||
    attribute(xml, ["enclosure"], "url") ||
    attribute(xml, ["itunes:image"], "href") ||
    attribute(xml, ["image"], "href");

  if (!image) {
    const content = tag(xml, [
      "description", "summary", "content:encoded", "content"
    ]);

    image = extractHtmlImage(content, base);
  }

  const videoTag =
    xml.match(/<media:content\b[^>]*(?:medium=["']video["']|type=["']video\/[^"']+["'])[^>]*>/i) ||
    xml.match(/<enclosure\b[^>]*type=["']video\/[^"']+["'][^>]*>/i);

  let videoUrl = "";
  let videoType = "";

  if (videoTag) {
    videoUrl = safeUrl(getAttr(videoTag[0], "url"), base);
    videoType = getAttr(videoTag[0], "type");
  }

  return {
    image: safeUrl(image, base),
    videoUrl,
    videoType
  };
}

function extractLink(xml, base) {
  const normal = tag(xml, ["link"]);

  if (normal && !normal.includes("<")) {
    return safeUrl(normal, base);
  }

  const links = [...xml.matchAll(/<link\b([^>]*)\/?>/gi)];

  for (const match of links) {
    const href = getAttr(match[0], "href");
    const rel = getAttr(match[0], "rel") || "alternate";

    if (href && rel !== "enclosure") {
      return safeUrl(href, base);
    }
  }

  return "";
}

function parseFeed(xml, feed) {
  const entries = [
    ...(xml.match(/<item\b[\s\S]*?<\/item>/gi) || []),
    ...(xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [])
  ];

  return entries.slice(0, MAX_ITEMS_PER_FEED).map(entry => {
    const media = extractMedia(entry, feed.url);

    return {
      title: clean(tag(entry, ["title"])),
      description: limit(tag(entry, [
        "description", "summary", "content:encoded", "content"
      ])),
      link: extractLink(entry, feed.url),
      date: clean(tag(entry, [
        "pubDate", "dc:date", "published", "updated"
      ])),
      image: media.image,
      videoUrl: media.videoUrl,
      videoType: media.videoType,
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
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/1.0)",
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    return parseFeed(await response.text(), feed);
  } catch (error) {
    console.error(`Feed ${feed.source}:`, error.message);
    return [];
  }
}

/* Liest Metadaten unabhängig von der Reihenfolge der HTML-Attribute. */
function findMeta(html, names) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const name of names) {
    for (const item of tags) {
      const property = getAttr(item, "property").toLowerCase();
      const metaName = getAttr(item, "name").toLowerCase();
      const itemprop = getAttr(item, "itemprop").toLowerCase();

      if (
        property === name.toLowerCase() ||
        metaName === name.toLowerCase() ||
        itemprop === name.toLowerCase()
      ) {
        const content = getAttr(item, "content");
        if (content) return content;
      }
    }
  }

  return "";
}

function jsonLdImage(html, base) {
  const scripts = html.match(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi
  ) || [];

  for (const script of scripts) {
    const body = script
      .replace(/^<script\b[^>]*>/i, "")
      .replace(/<\/script>$/i, "")
      .trim();

    try {
      const data = JSON.parse(body);
      const queue = Array.isArray(data) ? [...data] : [data];

      while (queue.length) {
        const obj = queue.shift();

        if (!obj || typeof obj !== "object") continue;

        if (Array.isArray(obj)) {
          queue.push(...obj);
          continue;
        }

        if (obj["@graph"]) {
          queue.push(...(Array.isArray(obj["@graph"]) ? obj["@graph"] : [obj["@graph"]]));
        }

        let image = obj.image || obj.thumbnailUrl;

        if (Array.isArray(image)) image = image[0];
        if (image && typeof image === "object") image = image.url || image.contentUrl;

        const url = safeUrl(image, base);
        if (url) return url;
      }
    } catch {}
  }

  return "";
}

function extractArticleText(html) {
  const blocks = html.match(/<(?:p|h2|h3)\b[^>]*>[\s\S]*?<\/(?:p|h2|h3)>/gi) || [];

  const paragraphs = blocks
    .map(clean)
    .filter(text =>
      text.length > 65 &&
      !/cookie|datenschutz|newsletter|werbung|abonnieren|social media|impressum/i.test(text)
    );

  return paragraphs.slice(0, 5).join(" ");
}

async function fetchArticleMetadata(link) {
  const url = safeUrl(link);
  if (!url) return {};

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/1.0)",
        "Accept": "text/html,application/xhtml+xml"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(4500)
    });

    if (!response.ok) return {};

    const html = await response.text();

    const image =
      safeUrl(findMeta(html, [
        "og:image", "og:image:url", "twitter:image",
        "twitter:image:src", "image"
      ]), url) ||
      jsonLdImage(html, url) ||
      extractHtmlImage(html, url);

    const video =
      safeUrl(findMeta(html, [
        "og:video:secure_url", "og:video",
        "twitter:player:stream"
      ]), url);

    const description = findMeta(html, [
      "og:description", "description", "twitter:description"
    ]);

    return {
      image,
      videoUrl: video,
      videoType: findMeta(html, ["og:video:type"]),
      description: limit(description),
      articleText: limit(extractArticleText(html), 1200)
    };
  } catch (error) {
    console.error("Artikel-Metadaten:", error.message);
    return {};
  }
}

async function processWithLimit(items, concurrency, callback) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (true) {
      const current = index++;
      if (current >= items.length) return;
      results[current] = await callback(items[current]);
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, items.length) },
      () => worker()
    )
  );

  return results;
}

/* Fehlende Bilder werden zuerst gesucht. */
async function enrichItems(items) {
  const missingImages = items
    .filter(item => !item.image)
    .slice(0, MAX_IMAGE_LOOKUPS);

  await processWithLimit(missingImages, 8, async item => {
    const extra = await fetchArticleMetadata(item.link);

    if (extra.image) item.image = extra.image;
    if (extra.videoUrl && !item.videoUrl) {
      item.videoUrl = extra.videoUrl;
      item.videoType = extra.videoType || "";
    }

    if ((!item.description || item.description.length < 150) && extra.description) {
      item.description = extra.description;
    }

    if ((!item.description || item.description.length < 150) && extra.articleText) {
      item.description = extra.articleText;
    }
  });

  /* Danach werden kurze oder fehlende Zusammenfassungen ergänzt. */
  const missingDescriptions = items
    .filter(item => !item.description || item.description.length < 150)
    .filter(item => !missingImages.includes(item))
    .slice(0, MAX_DESCRIPTION_LOOKUPS);

  await processWithLimit(missingDescriptions, 6, async item => {
    const extra = await fetchArticleMetadata(item.link);

    if (extra.image && !item.image) item.image = extra.image;

    if (extra.description && extra.description.length > (item.description || "").length) {
      item.description = extra.description;
    } else if (extra.articleText && extra.articleText.length > (item.description || "").length) {
      item.description = extra.articleText;
    }
  });

  return items;
}

/* Übersetzung: kleine Abschnitte, drei Versuche pro Abschnitt. */
function splitText(text, maxLength = 700) {
  const parts = [];
  let remaining = String(text || "").trim();

  while (remaining.length > maxLength) {
    let splitAt = Math.max(
      remaining.lastIndexOf(". ", maxLength),
      remaining.lastIndexOf("! ", maxLength),
      remaining.lastIndexOf("? ", maxLength)
    );

    if (splitAt < maxLength * 0.45) {
      splitAt = remaining.lastIndexOf(" ", maxLength);
    }

    if (splitAt < 1) splitAt = maxLength;

    parts.push(remaining.slice(0, splitAt + 1).trim());
    remaining = remaining.slice(splitAt + 1).trim();
  }

  if (remaining) parts.push(remaining);
  return parts;
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function translateChunk(chunk, language) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const url =
        "https://translate.googleapis.com/translate_a/single" +
        "?client=gtx&sl=" + encodeURIComponent(language) +
        "&tl=de&dt=t&q=" + encodeURIComponent(chunk);

      const response = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(6500)
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const data = await response.json();
      const translated = Array.isArray(data?.[0])
        ? data[0].map(part => part?.[0] || "").join("")
        : "";

      if (translated.trim()) return clean(translated);

      throw new Error("Leere Übersetzung");
    } catch (error) {
      console.error(`Übersetzung Versuch ${attempt}:`, error.message);
      if (attempt < 3) await wait(attempt * 450);
    }
  }

  return chunk;
}

async function translateText(value, language) {
  const original = clean(value);

  if (!original || !language) return original;

  const chunks = splitText(original);
  const translated = [];

  for (const chunk of chunks) {
    translated.push(await translateChunk(chunk, language));
  }

  return translated.join(" ").replace(/\s+/g, " ").trim();
}

function removeDuplicates(items) {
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
      return false;
    }
  });
}

function fallbackDescription(item) {
  if (item.description && item.description.length > 35) {
    return item.description;
  }

  return "Der Nachrichtenanbieter stellt keine ausführlichere Zusammenfassung im RSS-Feed bereit. Weitere Informationen findest du im Originalbericht.";
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Methode nicht erlaubt" });
  }

  try {
    const feedResults = await Promise.all(FEEDS.map(fetchFeed));

    let items = removeDuplicates(feedResults.flat());

    items.sort((a, b) =>
      (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    );

    await enrichItems(items);

    const finalItems = await processWithLimit(items, 6, async item => {
      const originalDescription = fallbackDescription(item);

      const [title, description] = await Promise.all([
        translateText(item.title, item.language),
        translateText(originalDescription, item.language)
      ]);

      return {
        title,
        description: limit(description),
        link: item.link,
        date: item.date,
        image: item.image || "",
        videoUrl: item.videoUrl || "",
        videoType: item.videoType || "",
        source: item.source,
        category: item.category
      };
    });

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
