const FEEDS = [
  {
    url: "https://www.stol.it/feed",
    category: "Südtirol",
    source: "STOL",
    language: "de"
  },
  {
    url: "https://www.rainews.it/rss/tutti",
    category: "Italien",
    source: "Rai News",
    language: "it"
  },
  {
    url: "https://www.tagesschau.de/xml/rss2",
    category: "Welt",
    source: "Tagesschau",
    language: "de"
  },
  {
    url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport",
    category: "Sport",
    source: "Euronews Sport",
    language: "en"
  }
];

function decodeEntities(value = "") {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, number) => {
      try {
        return String.fromCodePoint(Number(number));
      } catch {
        return "";
      }
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, number) => {
      try {
        return String.fromCodePoint(parseInt(number, 16));
      } catch {
        return "";
      }
    });
}

function clean(value = "") {
  return decodeEntities(String(value))
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const match = xml.match(
    new RegExp(
      `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}\\s*>`,
      "i"
    )
  );

  return match ? match[1] : "";
}

function getAttribute(xml, tag, attribute) {
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const tagMatch = xml.match(
    new RegExp(`<${escapedTag}\\b[^>]*>`, "i")
  );

  if (!tagMatch) return "";

  const escapedAttribute = attribute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const match = tagMatch[0].match(
    new RegExp(`${escapedAttribute}\\s*=\\s*["']([^"']+)["']`, "i")
  );

  return match ? decodeEntities(match[1]) : "";
}

function getLink(content) {
  const normalLink = clean(getTag(content, "link"));

  if (normalLink.startsWith("http")) {
    return normalLink;
  }

  const atomLink = getAttribute(content, "link", "href");

  if (atomLink.startsWith("http")) {
    return atomLink;
  }

  const guid = clean(getTag(content, "guid"));

  if (guid.startsWith("http")) {
    return guid;
  }

  return "";
}

function getImage(content) {
  const possibleImages = [
    getAttribute(content, "media:content", "url"),
    getAttribute(content, "media:thumbnail", "url"),
    getAttribute(content, "enclosure", "url"),
    getAttribute(content, "img", "src")
  ];

  for (const image of possibleImages) {
    if (/^https?:\/\//i.test(image)) {
      return image;
    }
  }

  const imageInContent = content.match(
    /<img\b[^>]*src=["']([^"']+)["']/i
  );

  if (imageInContent && /^https?:\/\//i.test(imageInContent[1])) {
    return imageInContent[1];
  }

  return "";
}

function getSummary(content) {
  const possibleTexts = [
    getTag(content, "content:encoded"),
    getTag(content, "description"),
    getTag(content, "summary"),
    getTag(content, "content")
  ];

  for (const text of possibleTexts) {
    const result = clean(text);

    if (result.length > 40) {
      return result.slice(0, 2600);
    }
  }

  return clean(possibleTexts.find(Boolean) || "").slice(0, 2600);
}

function getDate(content) {
  const rawDate =
    getTag(content, "pubDate") ||
    getTag(content, "published") ||
    getTag(content, "updated") ||
    getTag(content, "dc:date");

  if (!rawDate) return "";

  const date = new Date(clean(rawDate));

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleString("de-DE", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

async function translateToGerman(text, language) {
  if (!text || language === "de") {
    return text;
  }

  try {
    const url = new URL("https://api.mymemory.translated.net/get");

    url.searchParams.set("q", text.slice(0, 700));
    url.searchParams.set("langpair", language + "|de");

    const response = await fetch(url, {
      signal: AbortSignal.timeout(7000)
    });

    if (!response.ok) return text;

    const data = await response.json();

    if (data.responseStatus !== 200) {
      return text;
    }

    const translated = clean(
      data.responseData?.translatedText || ""
    );

    if (!translated || translated.length < 3) {
      return text;
    }

    return translated;
  } catch {
    return text;
  }
}

async function getFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/2.0",
        "Accept": "application/rss+xml, application/xml, text/xml, */*"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      return [];
    }

    const xml = await response.text();

    const blocks = [
      ...xml.matchAll(
        /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi
      )
    ];

    return blocks.slice(0, 12).map(match => {
      const content = match[2];

      return {
        title: clean(getTag(content, "title")),
        summary: getSummary(content),
        link: getLink(content),
        image: getImage(content),
        date: getDate(content),
        rawDate:
          clean(getTag(content, "pubDate")) ||
          clean(getTag(content, "published")) ||
          clean(getTag(content, "updated")),
        category: feed.category,
        source: feed.source,
        language: feed.language
      };
    }).filter(item => item.title && item.link);
  } catch {
    return [];
  }
}

export default async function handler(req, res) {
  res.setHeader(
    "Cache-Control",
    "s-maxage=900, stale-while-revalidate=1800"
  );

  res.setHeader(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  res.setHeader(
    "Access-Control-Allow-Origin",
    "*"
  );

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Method not allowed",
      items: []
    });
  }

  try {
    const results = await Promise.all(
      FEEDS.map(getFeed)
    );

    let items = results.flat();

    // Doppelte Meldungen anhand des Links entfernen.
    const seen = new Set();

    items = items.filter(item => {
      if (seen.has(item.link)) return false;
      seen.add(item.link);
      return true;
    });

    // Neueste Meldungen zuerst.
    items.sort((a, b) => {
      const dateA = new Date(a.rawDate).getTime() || 0;
      const dateB = new Date(b.rawDate).getTime() || 0;
      return dateB - dateA;
    });

    // Überschriften und Beschreibungen übersetzen.
    items = await Promise.all(
      items.map(async item => {
        if (item.language === "de") {
          delete item.language;
          delete item.rawDate;
          return item;
        }

        const [title, summary] = await Promise.all([
          translateToGerman(item.title, item.language),
          translateToGerman(item.summary, item.language)
        ]);

        return {
          ...item,
          title,
          summary,
          language: undefined,
          rawDate: undefined
        };
      })
    );

    return res.status(200).json({
      updated: new Date().toISOString(),
      count: items.length,
      items
    });

  } catch (error) {
    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden.",
      items: []
    });
  }
}
