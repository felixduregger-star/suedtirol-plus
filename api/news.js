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
const MAX_ARTICLE_LOOKUPS = 36;
const MAX_COMMONS_IMAGE_LOOKUPS = 24;
const ARTICLE_TIMEOUT_MS = 5500;
const FEED_TIMEOUT_MS = 9000;
const COMMONS_TIMEOUT_MS = 6500;

function decode(value = "") {
  const entities = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö",
    Uuml: "Ü", szlig: "ß", bdquo: "„", ldquo: "“", rdquo: "”",
    ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘"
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

    const host = url.hostname.toLowerCase();

    if (host === "localhost" || host === "127.0.0.1" || host === "::1") return "";
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return "";

    return url.href;
  } catch {
    return "";
  }
}

function tag(xml, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = xml.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}\\s*>`, "i"));

    if (match?.[1]) return match[1].trim();
  }

  return "";
}

function tagBlocks(xml, names) {
  const blocks = [];

  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`<${escaped}\\b[^>]*?(?:\\/\\s*>|>[\\s\\S]*?<\\/${escaped}\\s*>)`, "gi");

    blocks.push(...(xml.match(regex) || []));
  }

  return blocks;
}

function getAttr(block, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(block || "").match(new RegExp(`\\b${escaped}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i"));

  return match?.[2] ? decode(match[2]) : "";
}

function extractSrcset(value, base) {
  return String(value || "")
    .split(",")
    .map(part => part.trim().split(/\s+/)[0])
    .map(url => safeUrl(url, base))
    .filter(Boolean);
}

function isUsableImage(url) {
  if (!url) return false;

  try {
    const parsed = new URL(url);

    if (!/^https?:$/.test(parsed.protocol)) return false;

    const path = parsed.pathname.toLowerCase();

    if (/\.(svg|ico)$/i.test(path)) return false;

    if (/(logo|favicon|sprite|avatar|placeholder|no[-_]?image|default[-_]?image|social[-_]?icon|badge|tracking|pixel)/i.test(path)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

function imageKey(value) {
  try {
    const url = new URL(value);
    url.hash = "";

    const resizeParams = new Set([
      "w", "h", "width", "height", "fit", "crop", "quality", "q",
      "fm", "format", "auto", "dpr", "resize", "s", "maxwidth", "maxheight"
    ]);

    for (const key of [...url.searchParams.keys()]) {
      if (resizeParams.has(key.toLowerCase())) {
        url.searchParams.delete(key);
      }
    }

    url.searchParams.sort();

    const query = url.searchParams.toString();

    return `${url.hostname.toLowerCase().replace(/^www\./, "")}${url.pathname.toLowerCase()}`
      .replace(/\/+$/, "") + (query ? `?${query}` : "");
  } catch {
    return String(value || "").toLowerCase();
  }
}

function uniqueImageUrls(values, base) {
  const seen = new Set();
  const result = [];

  for (const value of values.flat(Infinity)) {
    const url = safeUrl(value, base);

    if (!isUsableImage(url)) continue;

    const key = imageKey(url);

    if (seen.has(key)) continue;

    seen.add(key);
    result.push(url);
  }

  return result;
}

function extractImagesFromMarkup(markup, base) {
  const images = [];
  const tags = String(markup || "").match(/<(?:img|source)\b[^>]*>/gi) || [];

  for (const imageTag of tags) {
    for (const attr of ["data-src", "data-original", "data-lazy-src", "data-url", "src"]) {
      const value = getAttr(imageTag, attr);
      if (value) images.push(value);
    }

    for (const attr of ["data-srcset", "srcset"]) {
      const value = getAttr(imageTag, attr);
      if (value) images.push(...extractSrcset(value, base));
    }
  }

  return uniqueImageUrls(images, base);
}

function extractFeedImages(entry, base) {
  const values = [];
  const mediaBlocks = tagBlocks(entry, ["media:content", "media:thumbnail", "enclosure"]);

  for (const block of mediaBlocks) {
    const type = getAttr(block, "type").toLowerCase();
    const medium = getAttr(block, "medium").toLowerCase();
    const url = getAttr(block, "url");

    if (!url) continue;
    if (medium === "video" || type.startsWith("video/")) continue;

    if (!type || type.startsWith("image/") || /\.(jpe?g|png|webp|avif)(?:\?|$)/i.test(url)) {
      values.push(url);
    }
  }

  const content = tag(entry, ["description", "summary", "content:encoded", "content"]);
  values.push(...extractImagesFromMarkup(content, base));

  return uniqueImageUrls(values, base);
}

function extractLink(xml, base) {
  const normal = tag(xml, ["link"]);

  if (normal && !normal.includes("<")) {
    return safeUrl(normal, base);
  }

  const links = [...xml.matchAll(/<link\b([^>]*)\/?\s*>/gi)];

  for (const match of links) {
    const attrs = match[1];
    const href = getAttr(attrs, "href");
    const rel = getAttr(attrs, "rel") || "alternate";

    if (href && rel !== "enclosure") {
      return safeUrl(href, base);
    }
  }

  return "";
}

function extractFeedVideo(entry, base) {
  const videoBlocks = tagBlocks(entry, ["media:content", "enclosure"]);

  for (const block of videoBlocks) {
    const type = getAttr(block, "type").toLowerCase();
    const medium = getAttr(block, "medium").toLowerCase();

    if (medium === "video" || type.startsWith("video/")) {
      return {
        videoUrl: safeUrl(getAttr(block, "url"), base),
        videoType: getAttr(block, "type") || ""
      };
    }
  }

  const content = tag(entry, ["content:encoded", "description", "summary", "content"]);
  const match = content.match(/<(?:video|source|iframe)\b[^>]*(?:src|href)=["']([^"']+)["']/i);

  return match ? { videoUrl: safeUrl(match[1], base), videoType: "" } : {};
}

function parseFeed(xml, feed) {
  const entries = [
    ...(xml.match(/<item\b[\s\S]*?<\/item>/gi) || []),
    ...(xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [])
  ];

  return entries.slice(0, MAX_ITEMS_PER_FEED).map(entry => {
    const video = extractFeedVideo(entry, feed.url);
    const images = extractFeedImages(entry, feed.url);

    return {
      title: clean(tag(entry, ["title"])),
      description: limit(tag(entry, ["description", "summary", "content:encoded", "content"])),
      link: extractLink(entry, feed.url),
      date: clean(tag(entry, ["pubDate", "dc:date", "published", "updated"])),
      imageCandidates: images,
      image: images[0] || "",
      videoUrl: video.videoUrl || "",
      videoType: video.videoType || "",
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
        "User-Agent": "Mozilla/5.0 (compatible; SuedtirolPlus/2.0)",
        "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
      },
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    return parseFeed(await response.text(), feed);
  } catch (error) {
    console.error(`Feed ${feed.source}:`, error.message);
    return [];
  }
}

function getMetaValues(html, keys) {
  const wanted = new Set(keys.map(key => key.toLowerCase()));
  const results = [];
  const metaTags = String(html || "").match(/<meta\b[^>]*>/gi) || [];

  for (const item of metaTags) {
    const property = (getAttr(item, "property") || "").toLowerCase();
    const name = (getAttr(item, "name") || "").toLowerCase();
    const itemprop = (getAttr(item, "itemprop") || "").toLowerCase();

    if (!wanted.has(property) && !wanted.has(name) && !wanted.has(itemprop)) continue;

    const content = getAttr(item, "content");
    if (content) results.push(content);
  }

  return results;
}

function collectJsonLdImages(html, base) {
  const found = [];
  const scripts = String(html || "").match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];

  function visit(value, depth = 0) {
    if (depth > 12 || value == null) return;

    if (typeof value === "string") {
      if (/^https?:\/\//i.test(value) || value.startsWith("/")) found.push(value);
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }

    if (typeof value !== "object") return;

    for (const key of ["image", "thumbnailUrl", "primaryImageOfPage"]) {
      if (value[key]) visit(value[key], depth + 1);
    }

    for (const [key, nested] of Object.entries(value)) {
      if (key === "image" || key === "thumbnailUrl" || key === "primaryImageOfPage") continue;
      if (nested && typeof nested === "object") visit(nested, depth + 1);
    }
  }

  for (const script of scripts) {
    const body = script.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, "").trim();

    try {
      visit(JSON.parse(body));
    } catch {}
  }

  return uniqueImageUrls(found, base);
}

function extractVideoFromHtml(html, base) {
  const video =
    getMetaValues(html, ["og:video:secure_url", "og:video", "twitter:player:stream"])
      .map(value => safeUrl(value, base)).find(Boolean) || "";

  if (video) {
    return {
      videoUrl: video,
      videoType: getMetaValues(html, ["og:video:type"])[0] || ""
    };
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
        "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(ARTICLE_TIMEOUT_MS)
    });

    if (!response.ok) return {};

    const contentType = response.headers.get("content-type") || "";
    if (contentType && !contentType.includes("html")) return {};

    const html = (await response.text()).slice(0, 2500000);

    const metaImages = getMetaValues(html, [
      "og:image", "og:image:url", "twitter:image", "twitter:image:src"
    ]);

    const jsonImages = collectJsonLdImages(html, url);

    const articleBlocks = [
      ...(html.match(/<article\b[\s\S]*?<\/article>/gi) || []),
      ...(html.match(/<main\b[\s\S]*?<\/main>/gi) || [])
    ];

    const contentImages = articleBlocks.flatMap(block => extractImagesFromMarkup(block, url));
    const pageImages = extractImagesFromMarkup(html, url);

    const imageCandidates = uniqueImageUrls([
      metaImages,
      jsonImages,
      contentImages,
      pageImages
    ], url);

    const description =
      getMetaValues(html, ["og:description", "description", "twitter:description"])[0] || "";

    const video = extractVideoFromHtml(html, url);

    return {
      imageCandidates,
      description: limit(description),
      videoUrl: video.videoUrl || "",
      videoType: video.videoType || ""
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

      try {
        results[current] = await callback(items[current], current);
      } catch (error) {
        console.error("Verarbeitung eines Berichts:", error.message);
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

async function enrichAndDeduplicateImages(items) {
  const usedImageKeys = new Set();
  const needsLookup = [];

  for (const item of items) {
    const candidates = uniqueImageUrls(item.imageCandidates || [item.image], item.link);
    const available = candidates.find(url => !usedImageKeys.has(imageKey(url)));

    if (available) {
      item.image = available;
      usedImageKeys.add(imageKey(available));
    } else {
      item.image = "";
      needsLookup.push(item);
    }
  }

  const lookupItems = needsLookup.slice(0, MAX_ARTICLE_LOOKUPS);

  const metadata = await processWithLimit(
    lookupItems,
    5,
    item => fetchArticleMetadata(item.link)
  );

  lookupItems.forEach((item, index) => {
    const extra = metadata[index] || {};
    item.pageImageCandidates = extra.imageCandidates || [];

    if (
      (!item.description || item.description.length < 160) &&
      extra.description &&
      extra.description.length > item.description.length
    ) {
      item.description = extra.description;
    }

    if (!item.videoUrl && extra.videoUrl) {
      item.videoUrl = extra.videoUrl;
      item.videoType = extra.videoType || "";
    }
  });

  for (const item of needsLookup) {
    const candidates = uniqueImageUrls([
      item.imageCandidates || [],
      item.pageImageCandidates || []
    ], item.link);

    const available = candidates.find(url => !usedImageKeys.has(imageKey(url)));

    if (available) {
      item.image = available;
      usedImageKeys.add(imageKey(available));
    } else {
      item.image = "";
    }

    delete item.imageCandidates;
    delete item.pageImageCandidates;
  }

  for (const item of items) {
    delete item.imageCandidates;
    delete item.pageImageCandidates;
  }

  return items;
}

/* AUTOMATISCHE BILDSUCHE ÜBER WIKIMEDIA COMMONS */

function commonsSearchQuery(item) {
  let title = clean(item.title || "");

  title = title
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\b(der|die|das|ein|eine|und|oder|mit|von|für|nach|bei|in|am|im|an|auf|the|and|for|with|from|to)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const words = title.split(" ").filter(word => word.length > 2);

  if (words.length >= 2) {
    return words.slice(0, 5).join(" ");
  }

  const categoryTerms = {
    suedtirol: "South Tyrol Italy mountains",
    italien: "Italy city landscape",
    welt: "world news international",
    sport: "sports stadium football"
  };

  return categoryTerms[item.category] || "news photography";
}

async function searchCommonsImage(item, alreadyUsed) {
  const query = commonsSearchQuery(item);

  const apiUrl = new URL("https://commons.wikimedia.org/w/api.php");

  apiUrl.search = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: `filetype:bitmap ${query}`,
    gsrnamespace: "6",
    gsrlimit: "8",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "1000",
    origin: "*"
  }).toString();

  try {
    const response = await fetch(apiUrl, {
      headers: {
        "User-Agent": "SuedtirolPlus/2.0 (news image search)"
      },
      signal: AbortSignal.timeout(COMMONS_TIMEOUT_MS)
    });

    if (!response.ok) return null;

    const data = await response.json();
    const pages = Object.values(data?.query?.pages || {});

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info) continue;

      const metadata = info.extmetadata || {};
      const license = clean(metadata.LicenseShortName?.value || "").toLowerCase();

      const isFreeLicense =
        license.includes("cc0") ||
        license.includes("public domain") ||
        license.includes("gemeinfrei");

      if (!isFreeLicense) continue;

      const image = safeUrl(info.thumburl || info.url);
      if (!isUsableImage(image)) continue;

      const key = imageKey(image);
      if (alreadyUsed.has(key)) continue;

      return {
        image,
        imageCredit: clean(metadata.Artist?.value || ""),
        imageLicense: clean(metadata.LicenseShortName?.value || ""),
        imagePage: safeUrl(info.descriptionurl)
      };
    }
  } catch (error) {
    console.error("Commons-Bildsuche:", error.message);
  }

  return null;
}

async function addCommonsFallbackImages(items) {
  const used = new Set();

  for (const item of items) {
    if (item.image) {
      used.add(imageKey(item.image));
    }
  }

  const missing = items.filter(item => !item.image).slice(0, MAX_COMMONS_IMAGE_LOOKUPS);

  await processWithLimit(missing, 3, async item => {
    const result = await searchCommonsImage(item, used);

    if (result) {
      const key = imageKey(result.image);

      if (!used.has(key)) {
        item.image = result.image;
        item.imageCredit = result.imageCredit;
        item.imageLicense = result.imageLicense;
        item.imagePage = result.imagePage;

        used.add(key);
      }
    }

    return true;
  });

  return items;
}

/* ÜBERSETZUNG */

function splitText(value, maxLength = 750) {
  const text = clean(value);

  if (text.length <= maxLength) {
    return text ? [text] : [];
  }

  const chunks = [];
  let rest = text;

  while (rest.length > maxLength) {
    let cut = rest.lastIndexOf(" ", maxLength);

    if (cut < maxLength * 0.55) {
      cut = maxLength;
    }

    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }

  if (rest) chunks.push(rest);

  return chunks;
}

async function translateChunk(value, language) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
    encodeURIComponent(language) +
    "&tl=de&dt=t&q=" +
    encodeURIComponent(value);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(8000)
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
    } catch (error) {
      if (attempt === 1) {
        console.error("Übersetzung:", error.message);
      }
    }
  }

  return value;
}

async function translateText(value, language) {
  const original = clean(value);

  if (!original || !language) return original;

  const chunks = splitText(original);
  const translated = [];

  for (const chunk of chunks) {
    translated.push(await translateChunk(chunk, language));
  }

  return translated.join(" ").trim() || original;
}

/* HAUPT-API */

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  res.setHeader("Access-Control-Allow-Origin", "*");

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Methode nicht erlaubt"
    });
  }

  try {
    const feedResults = await Promise.all(FEEDS.map(fetchFeed));

    let items = removeDuplicates(feedResults.flat());

    items.sort((a, b) =>
      (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
    );

    await enrichAndDeduplicateImages(items);

    // Fehlende Bilder automatisch im Internet suchen
    await addCommonsFallbackImages(items);

    const finalItems = await processWithLimit(
      items,
      5,
      async item => {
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
          imageCredit: item.imageCredit || "",
          imageLicense: item.imageLicense || "",
          imagePage: item.imagePage || "",
          videoUrl: item.videoUrl || "",
          videoType: item.videoType || "",
          source: item.source,
          category: item.category
        };
      }
    );

    return res.status(200).json({
      updated: new Date().toISOString(),
      items: finalItems.filter(Boolean)
    });

  } catch (error) {
    console.error("API-Fehler:", error);

    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden"
    });
  }
}
