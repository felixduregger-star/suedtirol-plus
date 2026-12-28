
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

function clean(value = "") {
  return value
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCodePoint(parseInt(n, 16))
    )
    .replace(/\s+/g, " ")
    .trim();
}

function getTag(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(
    new RegExp(
      `<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`,
      "i"
    )
  );
  return match ? match[1] : "";
}

function getAttribute(xml, tag, attribute) {
  const tagMatch = xml.match(
    new RegExp(`<${tag}\\b[^>]*>`, "i")
  );

  if (!tagMatch) return "";

  const match = tagMatch[0].match(
    new RegExp(`${attribute}=["']([^"']+)`, "i")
  );

  return match ? match[1] : "";
}

async function translateToGerman(text, language) {
  if (language === "de" || !text) return text;

  try {
    const url = new URL(
      "https://api.mymemory.translated.net/get"
    );

    url.searchParams.set("q", text.slice(0, 900));
    url.searchParams.set("langpair", language + "|de");

    const response = await fetch(url, {
      signal: AbortSignal.timeout(7000)
    });

    if (!response.ok) return text;

    const data = await response.json();

    if (data.responseStatus !== 200) return text;

    return clean(
      data.responseData?.translatedText || text
    );
  } catch {
    return text;
  }
}

async function getFeed(feed) {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SuedtirolPlus/1.0"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) return [];

    const xml = await response.text();

    const blocks = [
      ...xml.matchAll(
        /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi
      )
    ];

    const items = blocks.slice(0, 12).map(match => {
      const content = match[2];

      const title = clean(getTag(content, "title"));

      const fullContent =
        getTag(content, "content:encoded") ||
        getTag(content, "content") ||
        getTag(content, "description") ||
        getTag(content, "summary");

      const summary = clean(fullContent).slice(0, 2200);

      const link =
        clean(getTag(content, "link")) ||
        getAttribute(content, "link", "href");

      const image =
        getAttribute(content, "media:content", "url") ||
        getAttribute(content, "media:thumbnail", "url") ||
        getAttribute(content, "enclosure", "url") ||
        getAttribute(content, "img", "src");

      const date = clean(
        getTag(content, "pubDate") ||
        getTag(content, "published") ||
        getTag(content, "updated")
      );

      return {
        title,
        summary,
        link,
        image,
        date,
        category: feed.category,
        source: feed.source
      };
    }).filter(item => item.title && item.link);

    return items;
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

  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const results = await Promise.all(
      FEEDS.map(getFeed)
    );

    let items = results.flat();

    items = await Promise.all(
      items.map(async (item) => {
        const feed = FEEDS.find(
          f => f.source === item.source
        );

        if (!feed || feed.language === "de") {
          return item;
        }

        return {
          ...item,
          title: await translateToGerman(
            item.title,
            feed.language
          ),
          summary: await translateToGerman(
            item.summary,
            feed.language
          )
        };
      })
    );

    return res.status(200).json({
      updated: new Date().toISOString(),
      items
    });

  } catch (error) {
    return res.status(500).json({
      error: "Nachrichten konnten nicht geladen werden",
      items: []
    });
  }
}
