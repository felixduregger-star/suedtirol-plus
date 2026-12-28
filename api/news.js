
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
const MAX_DESCRIPTION_LENGTH = 6000;
const MAX_PAGE_LOOKUPS = 35;
const MAX_RELATED_LOOKUPS = 60;

export const config = { maxDuration: 60 };
const MAX_IMAGE_LOOKUPS = 75;

function decode(value = "") {
  const entities = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
    nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü",
    Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
    bdquo: "„", ldquo: "“", rdquo: "”",
    ndash: "–", mdash: "—", hellip: "…",
    copy: "©", reg: "®", euro: "€",
    laquo: "«", raquo: "»"
  };

  return String(value).replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity) => {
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
    }
  );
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
      `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`,
      "i"
    ));

    if (match?.[1]) return match[1].trim();
  }

  return "";
}

function attribute(xml, names, attr) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = xml.match(new RegExp(
      `<${escaped}\\b[^>]*\\b${attr}\\s*=\\s*["']([^"']+)["'][^>]*>`,
      "i"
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
  let image = "";

  const mediaTags = [...xml.matchAll(/<media:content\b[^>]*>/gi)];

  for (const match of mediaTags) {
    const tagText = match[0];
    const medium = tagText.match(/\bmedium=["']([^"']+)["']/i)?.[1] || "";
    const type = tagText.match(/\btype=["']([^"']+)["']/i)?.[1] || "";

    if (
      medium.toLowerCase() === "image" ||
      type.toLowerCase().startsWith("image/")
    ) {
      image = attribute(tagText, ["media:content"], "url");
      if (image) break;
    }
  }

  if (!image) {
    const thumbnail = attribute(xml, ["media:thumbnail"], "url");
    if (thumbnail) image = thumbnail;
  }

  if (!image) {
    const enclosureTags = [...xml.matchAll(/<enclosure\b[^>]*>/gi)];

    for (const match of enclosureTags) {
      const type = match[0].match(/\btype=["']([^"']+)["']/i)?.[1] || "";

      if (type.toLowerCase().startsWith("image/")) {
        image = attribute(match[0], ["enclosure"], "url");
        if (image) break;
      }
    }
  }

  if (!image) {
    image = htmlImage(
      tag(xml, ["description", "summary", "content:encoded", "content"]),
      base
    );
  }

  const videoTag =
    xml.match(/<media:content\b[^>]*(?:medium=["']video["']|type=["']video\/[^"']+["'])[^>]*>/i) ||
    xml.match(/<enclosure\b[^>]*type=["']video\/[^"']+["'][^>]*>/i);

  let videoUrl = "";
  let videoType = "";

  if (videoTag) {
    videoUrl = safeUrl(
      attribute(videoTag[0], ["media:content", "enclosure"], "url"),
      base
    );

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

  if (normal && !normal.includes("<")) {
    return safeUrl(normal, base);
  }

  const links = [...xml.matchAll(/<link\b([^>]*)\/?>/gi)];

  for (const match of links) {
    const attrs = match[1];
    const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
    const rel = attrs.match(/\brel=["']([^"']+)["']/i)?.[1] || "alternate";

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
      title: clean(tag(entry, ["title"])).replace(/\s+(?:[-–|]\s*)?(?:stol\.it|suedtirolnews\.it|orf\.at|rainews\.it|tagesschau\.de)$/i, "").trim(),
      description: limit(tag(entry, [
        "content:encoded",
        "description",
        "summary",
        "content"
      ])),
      link: extractLink(entry, feed.url),
      date: clean(tag(entry, [
        "pubDate",
        "dc:date",
        "published",
        "updated"
      ])),
      image: media.image,
      videoUrl: media.videoUrl,
      videoType: media.videoType,
      source: feed.source,
      category: feed.category,
      language: feed.language,
      additionalSources: []
    };
  }).filter(item => item.title && item.link);
}

async function fetchFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(6000)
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

function jsonLdData(html) {
  const scripts = html.match(
    /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi
  ) || [];

  const results = [];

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

        if (obj.description) results.push(String(obj.description));
      }
    } catch {}
  }

  return results.sort((a, b) => b.length - a.length)[0] || "";
}

function jsonLdMedia(html, base) {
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
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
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

    const description =
      meta(html, "og:description") ||
      meta(html, "description", "name") ||
      meta(html, "twitter:description", "name");

    const structuredDescription = jsonLdData(html);

    const bestDescription = [description, structuredDescription]
      .map(value => limit(value))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)[0] || "";

    return {
      image,
      videoUrl: video || jsonVideo.videoUrl || "",
      videoType: video ? (meta(html, "og:video:type") || "") : (jsonVideo.videoType || ""),
      description: bestDescription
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

      try {
        results[current] = await callback(items[current]);
      } catch (error) {
        console.error("Verarbeitung:", error.message);
        results[current] = null;
      }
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

async function translateText(value, language) {
  const original = clean(value);

  if (!original || !language) return original;

  try {
    const url =
      "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
      language +
      "&tl=de&dt=t&q=" +
      encodeURIComponent(original.slice(0, 7000));

    const response = await fetch(url, {
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();

    const translated = Array.isArray(data?.[0])
      ? data[0].map(part => part?.[0] || "").join("")
      : "";

    return translated.trim() ? clean(translated) : original;
  } catch (error) {
    console.error("Übersetzung:", error.message);
    return original;
  }
}

function titleSimilarity(original, candidate) {
  const stopwords = new Set([
    "der", "die", "das", "und", "oder", "ein", "eine", "einer",
    "eines", "von", "mit", "für", "auf", "aus", "bei", "nach",
    "über", "unter", "ist", "sind", "wird", "werden", "hat",
    "haben", "den", "dem", "des", "the", "and", "for", "with",
    "from", "that", "this", "was", "are", "auch"
  ]);

  function words(value) {
    return new Set(
      clean(value)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter(word => word.length > 3 && !stopwords.has(word))
    );
  }

  const a = words(original);
  const b = words(candidate);

  if (!a.size || !b.size) return 0;

  let matches = 0;

  for (const word of a) {
    if (b.has(word)) matches++;
  }

  return matches / Math.min(a.size, 8);
}

function shortSnippet(value, maxWords = 85) {
  return clean(value).split(/\s+/).filter(Boolean).slice(0, maxWords).join(" ").trim();
}

function extractRelatedSource(entry) {
  const sourceTag = entry.match(/<source\b([^>]*)>([\s\S]*?)<\/source>/i);

  if (!sourceTag) {
    return { name: "Weitere Nachrichtenquelle", url: "" };
  }

  const name = clean(sourceTag[2]);
  const url = sourceTag[1].match(/\burl=["']([^"']+)["']/i)?.[1] || "";

  return {
    name: name || "Weitere Nachrichtenquelle",
    url: safeUrl(url, "https://news.google.com")
  };
}

async function fetchArticleText(link) {
  const url = safeUrl(link);
  if (!url) return "";
  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
        "Accept": "text/html,application/xhtml+xml"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8500)
    });
    if (!response.ok) return "";
    const html = await response.text();
    const articleMatch = html.match(/<(?:article|main)\b[\s\S]*?<\/(?:article|main)>/i);
    const section = articleMatch ? articleMatch[0] : html;
    const paragraphs = [...section.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(match => clean(match[1]))
      .filter(text => text.length >= 65)
      .filter(text => !/cookie|datenschutz|newsletter|abonnieren|werbung|javascript|einwilligung/i.test(text));
    const unique = [];
    for (const paragraph of paragraphs) {
      if (!unique.some(existing => existing === paragraph)) unique.push(paragraph);
    }
    const result = unique.join(" ");
    return result.length >= 180 ? limit(result, 8500) : "";
  } catch (error) {
    console.error("Artikeltext:", error.message);
    return "";
  }
}

async function fetchRelatedSummary(item) {
  if (!item.title) return [];

  try {
    const query = encodeURIComponent('"' + item.title + '"');

    const url =
      "https://news.google.com/rss/search?q=" +
      query +
      "&hl=de&gl=AT&ceid=AT:de";

    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
        "Accept": "application/rss+xml, application/xml, text/xml"
      },
      signal: AbortSignal.timeout(7000)
    });

    if (!response.ok) return [];

    const xml = await response.text();
    const entries = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    const matches = [];

    for (const entry of entries.slice(0, 18)) {
      const title = clean(tag(entry, ["title"]));
      const description = clean(tag(entry, ["description", "content:encoded"]));
      const source = extractRelatedSource(entry);

      if (!title || !description || description.length < 45) continue;

      const score = titleSimilarity(item.title, title);

      if (score < 0.25) continue;

      if (
        source.name &&
        item.source &&
        source.name.toLowerCase().includes(item.source.toLowerCase())
      ) {
        continue;
      }

      const snippet = shortSnippet(description, 85);

      if (!snippet || snippet.length < 45) continue;

      matches.push({
        title,
        source: source.name,
        url: extractLink(entry, "https://news.google.com"),
        snippet,
        score
      });
    }

    matches.sort((a, b) => b.score - a.score);

    const unique = [];
    const usedSources = new Set();

    for (const match of matches) {
      const key = match.source.toLowerCase();

      if (usedSources.has(key)) continue;

      usedSources.add(key);
      unique.push(match);

      if (unique.length >= 4) break;
    }

    return unique;
  } catch (error) {
    console.error("Zusätzliche Nachrichtensuche:", error.message);
    return [];
  }
}

// ------------------------------------
// BILDER-SUCHE
// ------------------------------------

function imageSearchTerms(item) {
  const title = clean(item.title)
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  const stopwords = new Set([
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer",
    "eines", "und", "oder", "mit", "für", "von", "bei", "nach", "aus",
    "auf", "über", "unter", "wird", "werden", "ist", "sind", "the",
    "and", "for", "with", "from", "this", "that", "into", "about"
  ]);
  const words = title.split(/\s+/)
    .filter(word => word.length > 3 && !stopwords.has(word.toLowerCase()));
  const focused = words.slice(0, 6).join(" ");

  const categoryTerms = {
    suedtirol: ["South Tyrol Alto Adige", "Bolzano South Tyrol", "Dolomites"],
    italien: ["Italy", "Rome Italy", "Italian government"],
    welt: ["international news photography", "world events"],
    sport: ["sports competition", "football match", "sports stadium"]
  };

  const terms = [];
  if (focused.length >= 5) terms.push(focused);
  if (words.length >= 2) terms.push(words.slice(0, 3).join(" "));
  terms.push(...(categoryTerms[item.category] || categoryTerms.welt));

  return [...new Set(terms)].slice(0, 5);
}

function imageKey(value) {
  try {
    const url = new URL(value);
    return (url.hostname + url.pathname).toLowerCase();
  } catch {
    return String(value || "").toLowerCase();
  }
}

async function searchCommonsImage(query, usedUrls) {
  try {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query + " filetype:bitmap",
      gsrnamespace: "6",
      gsrlimit: "20",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: "1000",
      format: "json",
      origin: "*"
    });

    const response = await fetch(
      "https://commons.wikimedia.org/w/api.php?" + params.toString(),
      {
        headers: {
          "User-Agent": "SuedtirolPlus/2.0 (news image search)"
        },
        signal: AbortSignal.timeout(5000)
      }
    );

    if (!response.ok) return [];

    const data = await response.json();
    const pages = Object.values(data?.query?.pages || {});
    const results = [];

    for (const page of pages) {
      const info = page.imageinfo?.[0];

      if (!info) continue;
      if (info.mime && !info.mime.startsWith("image/")) continue;

      const imageUrl = safeUrl(info.thumburl || info.url);

      if (!imageUrl) continue;

      const key = imageKey(imageUrl);

      if (usedUrls.has(key)) continue;

      const width = Number(info.thumbwidth || info.width || 0);
      const height = Number(info.thumbheight || info.height || 0);

      if (width < 300 || height < 180) continue;

      const fileTitle = clean(page.title || "").toLowerCase();

      if (
        fileTitle.includes("logo") ||
        fileTitle.includes("icon") ||
        fileTitle.includes("flag") ||
        fileTitle.includes("map") ||
        fileTitle.includes("coat of arms") ||
        fileTitle.includes("wikipedia")
      ) {
        continue;
      }

      results.push({
        url: imageUrl,
        title: clean(page.title || ""),
        width,
        height
      });
    }

    return results;
  } catch (error) {
    console.error("Wikimedia-Bildersuche:", error.message);
    return [];
  }
}

async function findReplacementImage(item, usedUrls) {
  const terms = imageSearchTerms(item);

  for (const query of terms) {
    const results = await searchCommonsImage(query, usedUrls);

    if (!results.length) continue;

    results.sort((a, b) => {
      const ratioA = a.width / Math.max(1, a.height);
      const ratioB = b.width / Math.max(1, b.height);

      return Math.abs(ratioA - 1.65) - Math.abs(ratioB - 1.65);
    });

    for (const result of results) {
      const key = imageKey(result.url);

      if (usedUrls.has(key)) continue;

      usedUrls.add(key);
      return result.url;
    }
  }

  return "";
}

async function addMissingImages(items, usedUrls) {
  const seenImages = new Set();
  const needsImage = [];

  for (const item of items) {
    const image = safeUrl(item.image);

    if (!image) {
      needsImage.push(item);
      item.image = "";
      continue;
    }

    const key = imageKey(image);

    if (seenImages.has(key)) {
      item.image = "";
      needsImage.push(item);
    } else {
      item.image = image;
      seenImages.add(key);
      usedUrls.add(key);
    }
  }

  const missing = needsImage.slice(0, MAX_IMAGE_LOOKUPS);

  await processWithLimit(missing, 5, async item => {
    const replacement = await findReplacementImage(item, usedUrls);

    if (replacement) {
      item.image = replacement;
      item.imageFallback = true;
    }
  });

  const stillMissing = needsImage.filter(item => !item.image).length;

  console.log(
    `Bilder: ${items.length - stillMissing}/${items.length} Meldungen mit Bild`
  );
}

// ------------------------------------
// NACHRICHTEN VERBESSERN
// ------------------------------------

async function enrichItems(items, usedUrls) {
  const candidates = items
    .filter(item =>
      !item.image ||
      !item.videoUrl ||
      !item.description ||
      item.description.length < 500
    )
    .slice(0, MAX_PAGE_LOOKUPS);

  await processWithLimit(candidates, 5, async item => {
    const extra = await fetchArticleMetadata(item.link);

    if (!item.image && extra.image) {
      item.image = extra.image;
    }

    if (!item.videoUrl && extra.videoUrl) {
      item.videoUrl = extra.videoUrl;
      item.videoType = extra.videoType || "";
    }

    if (
      extra.description &&
      extra.description.length > (item.description || "").length
    ) {
      item.description = extra.description;
    }
  });

  await addMissingImages(items, usedUrls);

  const relatedCandidates = items
    .filter(item => item.title && item.link)
    .slice(0, MAX_RELATED_LOOKUPS);

  await processWithLimit(relatedCandidates, 4, async item => {
    const related = await fetchRelatedSummary(item);

    if (!related.length) return;

    item.additionalSources = related;

    const additions = related.map(match =>
      `Weitere Informationen aus ${match.source}: ${match.snippet}`
    );

    const existing = item.description || "";

    item.description = limit(
      [existing, ...additions]
        .filter(Boolean)
        .join("\n\n"),
      MAX_DESCRIPTION_LENGTH
    );
  });

  for (const item of items) {
    if (!item.description || item.description.trim().length < 20) {
      item.description =
        `In dieser Meldung geht es um: ${item.title}. ` +
        "Der verfügbare Nachrichteneintrag enthält keine weiteren bestätigten Einzelheiten. " +
        "Im Originalbericht findest du den vollständigen Bericht und den weiteren Kontext.";
    }
  }

  return items;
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

// ------------------------------------
// API
// ------------------------------------

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Methode nicht erlaubt" });
  }

  try {
    // Feeds parallel laden und die Nachrichten sofort zurückgeben.
    // Aufwendige Artikel-, Bild- und Zusatzrecherchen laufen nicht mehr
    // innerhalb dieses zeitkritischen API-Aufrufs.
    const feedResults = await Promise.all(FEEDS.map(async feed => {
      const feedItems = await fetchFeed(feed);

      // Englische und italienische Meldungen bereits beim Laden ins Deutsche übersetzen.
      // Die Begrenzung verhindert zu viele gleichzeitige Übersetzungsanfragen.
      if (!feed.language) return feedItems;

      return processWithLimit(feedItems, 4, async item => {
        const [translatedTitle, translatedDescription] = await Promise.all([
          translateText(item.title, feed.language),
          translateText(item.description, feed.language)
        ]);

        const titleOK = translatedTitle && translatedTitle !== item.title;
        const descriptionOK = !item.description ||
          (translatedDescription && translatedDescription !== item.description);

        return {
          ...item,
          title: titleOK ? translatedTitle : item.title,
          description: descriptionOK ? translatedDescription : item.description,
          language: titleOK && descriptionOK ? "de" : feed.language,
          translationFailed: !(titleOK && descriptionOK)
        };
      });
    }));
    let items = removeDuplicates(feedResults.flat());

    items.sort((a, b) =>
      (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    );

    items = items.slice(0, 60).map(item => ({
      title: item.title,
      description: item.description && !/^[-–—•|\\s]+$/.test(item.description)
        ? item.description
        : "",
      link: item.link,
      date: item.date,
      image: item.image || "",
      imageFallback: false,
      videoUrl: item.videoUrl || "",
      videoType: item.videoType || "",
      source: item.source,
      category: item.category,
      language: item.language || "de",
      translationFailed: Boolean(item.translationFailed),
      additionalSources: []
    }));

    // Für jede Meldung den eigentlichen Artikeltext und weitere Berichte abrufen.
    // RSS-Überschriften oder Mediennamen werden niemals als Artikeltext ausgegeben.
    await processWithLimit(items, 8, async item => {
      const [originalArticle, related] = await Promise.all([
        fetchArticleText(item.link),
        fetchRelatedSummary(item)
      ]);

      const relatedArticles = await processWithLimit(related.slice(0, 3), 3, async match => {
        const article = await fetchArticleText(match.url);
        return { ...match, article };
      });

      item.additionalSources = relatedArticles
        .filter(match => match.url)
        .map(({ source, url }) => ({ source, url }));

      const parts = [
        originalArticle,
        ...relatedArticles.map(match => match.article || match.snippet),
        item.description
      ].map(clean).filter(part => part.length > 80);

      const uniqueParts = [];
      for (const part of parts) {
        if (!uniqueParts.some(existing =>
          existing === part || titleSimilarity(existing, part) > 0.9
        )) uniqueParts.push(part);
      }

      const researchText = uniqueParts.join("\n\n");
      const key = process.env.OPENAI_API_KEY;
      if (key && researchText.length > 160) {
        try {
          const response = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + key,
              "Content-Type": "application/json"
            },
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify({
              model: process.env.OPENAI_MODEL || "gpt-4o-mini",
              temperature: 0.25,
              max_tokens: 1000,
              messages: [
                {
                  role: "system",
                  content: "Du bist Nachrichtenredakteur von SÜDTIROL+. Verfasse einen ausführlichen, gut verständlichen deutschen Nachrichtenbericht in natürlicher journalistischer Prosa. Schreibe mehrere zusammenhängende Absätze und – sofern das Material genügend Fakten enthält – mindestens fünf bis sieben vollständige, informative Sätze (ungefähr 150 bis 250 Wörter). Erkläre konkret, was geschehen ist, wer beteiligt ist, welche wichtigen Einzelheiten bekannt sind und welche Hintergründe oder Folgen sich aus dem Material ergeben. Verknüpfe die Informationen sinnvoll zu einem eigenständigen Text statt einzelne Meldungsschnipsel aneinanderzureihen. Keine Aufzählungen, keine Quellen- oder Mediennamen, keine Links, keine leeren Einleitungssätze und keine bloße Wiederholung der Überschrift. Verwende ausschließlich die gelieferten Fakten. Erfinde keine Einzelheiten, Zahlen, Namen, Zitate oder Zusammenhänge. Wenn tatsächlich nur wenige Fakten vorliegen, schreibe einen kürzeren, aber konkreten Bericht statt Text künstlich aufzublähen."
                },
                {
                  role: "user",
                  content: "Überschrift: " + item.title + "\n\nArtikelmaterial:\n" + researchText.slice(0, 12000)
                }
              ]
            })
          });
          const data = await response.json();
          const prose = data.choices?.[0]?.message?.content?.trim();
          if (response.ok && prose && prose.length > 120) {
            item.description = limit(prose, MAX_DESCRIPTION_LENGTH);
          }
        } catch (error) {
          console.error("KI-Nachrichtentext:", error.message);
        }
      }

      if (!item.description || item.description.length < 120) {
        item.description = limit(researchText, MAX_DESCRIPTION_LENGTH);
      }

      // Kein Platzhalter aus einer bloßen Überschrift erzeugen.
      if (item.description.length < 120) {
        item.description = "";
      }
      item.researchCount = relatedArticles.filter(match => match.article || match.snippet).length;
    });

    return res.status(200).json({
      updated: new Date().toISOString(),
      items
    });
  } catch (error) {
    console.error("API-Fehler:", error);
    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden"
    });
  }
}
