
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
const MAX_DESCRIPTION_LENGTH = 1100;
const MAX_PAGE_LOOKUPS = 35;

function decode(value = "") {
  const entities = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö",
    Uuml: "Ü", szlig: "ß", bdquo: "„", ldquo: "“", rdquo: "”",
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

    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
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

function attribute(xml, names, attr) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = xml.match(new RegExp(
      `<${escaped}\\b[^>]*\\b${attr}\\s*=\\s*["']([^"']+)["'][^>]*>`, "i"
    ));

    if (match?.[1]) return decode(match[1]);
  }

  return "";
}

function htmlImage(value, base) {
  const match = String(value || "").match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  return match ? safeUrl(match[1], base) : "";
}

function extractMedia(xml, base) {
  const image =
    attribute(xml, ["media:content", "media:thumbnail"], "url") ||
    attribute(xml, ["enclosure"], "url") ||
    htmlImage(tag(xml, ["description", "summary", "content:encoded", "content"]), base);

  const videoTag =
    xml.match(/<media:content\b[^>]*(?:medium=["']video["']|type=["']video\/[^"']+["'])[^>]*>/i) ||
    xml.match(/<enclosure\b[^>]*type=["']video\/[^"']+["'][^>]*>/i);

  let videoUrl = "";
  let videoType = "";

  if (videoTag) {
    videoUrl = safeUrl(attribute(videoTag[0], ["media:content", "enclosure"], "url"), base);
    videoType = attribute(videoTag[0], ["media:content", "enclosure"], "type");
  }

  if (!videoUrl) {
    const content = tag(xml, ["content:encoded", "description", "summary", "content"]);
    const match = content.match(/<(?:video|source|iframe)\b[^>]*(?:src|href)=["']([^"']+)["']/i);
    if (match) videoUrl = safeUrl(match[1], base);
  }

  return {
    image: safeUrl(image, base),
    videoUrl,
    videoType
  };
}

function extractLink(xml, base) {
  const normal = tag(xml, ["link"]);

  if (normal && !normal.includes("<")) return safeUrl(normal, base);

  const links = [...xml.matchAll(/<link\b([^>]*)\/?>/gi)];

  for (const match of links) {
    const attrs = match[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const rel = attrs.match(/\brel=["']([^"']+)["']/i)?.[1] || "alternate";

    if (href && rel !== "enclosure") return safeUrl(href, base);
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
      description: limit(tag(entry, ["description", "summary", "content:encoded", "content"])),
      link: extractLink(entry, feed.url),
      date: clean(tag(entry, ["pubDate", "dc:date", "published", "updated"])),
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
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    return parseFeed(await response.text(), feed);
  } catch (error) {
    console.error(`Feed ${feed.source}:`, error.message);
    return [];
  }
}

function meta(html, key, attr = "property") {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const item of tags) {
    const name = item.match(new RegExp(`\\b${attr}=["']${escaped}["']`, "i"));
    if (!name) continue;

    const content = item.match(/\bcontent=["']([^"']+)["']/i);
    if (content?.[1]) return decode(content[1]);
  }

  return "";
}

function jsonLdMedia(html, base) {
  const scripts = html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];

  for (const script of scripts) {
    const body = script
      .replace(/^<script\b[^>]*>/i, "")
      .replace(/<\/script>$/i, "")
      .trim();

    try {
      const data = JSON.parse(body);
      const objects = Array.isArray(data) ? data : [data];
      const queue = [...objects];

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

        const type = String(obj["@type"] || "").toLowerCase();

        if (type.includes("video") && obj.contentUrl) {
          return {
            videoUrl: safeUrl(obj.contentUrl, base),
            videoType: obj.encodingFormat || ""
          };
        }

        if (type.includes("video") && obj.embedUrl) {
          return {
            videoUrl: safeUrl(obj.embedUrl, base),
            videoType: "embed"
          };
        }
      }
    } catch {}
  }

  return {};
}

async function fetchArticleMetadata(link) {
  const url = safeUrl(link);
  if (!url) return {};

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/1.0)",
        "Accept": "text/html"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(6500)
    });

    if (!response.ok) return {};

    const html = await response.text();

    const image =
      safeUrl(meta(html, "og:image"), url) ||
      safeUrl(meta(html, "twitter:image", "name"), url) ||
      safeUrl(meta(html, "twitter:image:src", "name"), url);

    const video =
      safeUrl(meta(html, "og:video:secure_url"), url) ||
      safeUrl(meta(html, "og:video"), url) ||
      safeUrl(meta(html, "twitter:player:stream", "name"), url);

    const jsonVideo = jsonLdMedia(html, url);
    const videoUrl = video || jsonVideo.videoUrl || "";
    const videoType = video
      ? (meta(html, "og:video:type") || "")
      : (jsonVideo.videoType || "");

    const description =
      meta(html, "og:description") ||
      meta(html, "description", "name") ||
      meta(html, "twitter:description", "name");

    return {
      image,
      videoUrl,
      videoType,
      description: limit(description)
    };
  } catch {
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

async function enrichItems(items) {
  const candidates = items
    .filter(item => !item.image || !item.videoUrl || !item.description || item.description.length < 180)
    .slice(0, MAX_PAGE_LOOKUPS);

  await processWithLimit(candidates, 4, async item => {
    const extra = await fetchArticleMetadata(item.link);

    if (!item.image && extra.image) item.image = extra.image;

    if (!item.videoUrl && extra.videoUrl) {
      item.videoUrl = extra.videoUrl;
      item.videoType = extra.videoType || "";
    }

    if (
      (!item.description || item.description.length < 180) &&
      extra.description &&
      extra.description.length > item.description.length
    ) {
      item.description = extra.description;
    }
  });

  return items;
}

/* ---------------- ÜBERSETZUNG ---------------- */

function splitText(text, maxLength = 850) {
  const parts = [];
  let remaining = String(text || "").trim();

  while (remaining.length > maxLength) {
    let splitAt = remaining.lastIndexOf(". ", maxLength);

    if (splitAt < maxLength * 0.5) {
      splitAt = remaining.lastIndexOf("! ", maxLength);
    }

    if (splitAt < maxLength * 0.5) {
      splitAt = remaining.lastIndexOf("? ", maxLength);
    }

    if (splitAt < maxLength * 0.5) {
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
  const original = chunk;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const url =
        "https://translate.googleapis.com/translate_a/single" +
        "?client=gtx&sl=" + encodeURIComponent(language) +
        "&tl=de&dt=t&q=" + encodeURIComponent(chunk);

      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0",
          "Accept": "application/json,text/plain,*/*"
        },
        signal: AbortSignal.timeout(6500)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();

      const translated = Array.isArray(data?.[0])
        ? data[0].map(part => part?.[0] || "").join("")
        : "";

      if (translated.trim()) {
        return clean(translated);
      }

      throw new Error("Leere Übersetzung");
    } catch (error) {
      console.error(`Übersetzung Versuch ${attempt}:`, error.message);

      if (attempt < 3) {
        await wait(attempt * 500);
      }
    }
  }

  console.error("Übersetzung endgültig fehlgeschlagen.");
  return original;
}

async function translateText(value, language) {
  const original = clean(value);

  if (!original || !language) return original;

  const chunks = splitText(original, 850);
  const translatedParts = [];

  for (const chunk of chunks) {
    const translated = await translateChunk(chunk, language);
    translatedParts.push(translated);
  }

  return translatedParts.join(" ").replace(/\s+/g, " ").trim();
}

/* ---------------- NACHRICHTEN ---------------- */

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

    const finalItems = await processWithLimit(items, 3, async item => {
      const [title, description] = await Promise.all([
        translateText(item.title, item.language),
        translateText(item.description, item.language)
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
