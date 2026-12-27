
export default async () => {
  const feeds = [
    { url: "https://www.stol.it/feed", category: "Südtirol", translate: false },
    { url: "https://www.rainews.it/rss/tutti", category: "Italien", translate: true },
    { url: "https://www.tagesschau.de/xml/rss2", category: "Welt", translate: false },
    { url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport", category: "Sport", translate: true }
  ];

  const clean = value => value
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();

  const get = (content, tag) => {
    const match = content.match(
      new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)</" + tag + ">", "i")
    );
    return match ? match[1] : "";
  };

  async function translateToGerman(title, description, language) {
    const marker = " ### ";
    const combined = (title + marker + description).slice(0, 450);

    try {
      const url = new URL("https://api.mymemory.translated.net/get");
      url.searchParams.set("q", combined);
      url.searchParams.set("langpair", language + "|de");

      const response = await fetch(url);
      if (!response.ok) return { title, description };

      const data = await response.json();
      const translated = data.responseData?.translatedText;

      if (!translated || data.responseStatus !== 200) {
        return { title, description };
      }

      const parts = clean(translated).split(marker);

      if (parts.length < 2) return { title, description };

      return {
        title: parts[0].trim() || title,
        description: parts.slice(1).join(marker).trim() || description
      };
    } catch {
      return { title, description };
    }
  }

  const results = await Promise.all(feeds.map(async feed => {
    try {
      const response = await fetch(feed.url);
      if (!response.ok) return [];

      const xml = await response.text();

      const blocks = [...xml.matchAll(
        /<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi
      )];

      const items = blocks.slice(0, 10).map(match => {
        const content = match[2];

        const title = clean(get(content, "title"));
        const description = clean(
          get(content, "description") ||
          get(content, "summary") ||
          get(content, "content:encoded")
        );

        const linkTag = content.match(/<link\b[^>]*>/i);

        const link = clean(get(content, "link")) ||
          (linkTag?.[0].match(/\bhref=["']([^"']+)/i)?.[1] || "");

        const image =
          content.match(/<media:content[^>]*url=["']([^"']+)/i)?.[1] ||
          content.match(/<enclosure[^>]*url=["']([^"']+)/i)?.[1] ||
          content.match(/<img[^>]*src=["']([^"']+)/i)?.[1] || "";

        return {
          title,
          description: description.slice(0, 400),
          link,
          image,
          category: feed.category
        };
      }).filter(item => item.title && item.link);

      if (!feed.translate) return items;

      const translatedItems = [];

      for (const item of items.slice(0, 5)) {
        const language = feed.category === "Italien" ? "it" : "en";

        const translated = await translateToGerman(
          item.title,
          item.description,
          language
        );

        translatedItems.push({
          ...item,
          title: translated.title,
          description: translated.description
        });

        await new Promise(resolve => setTimeout(resolve, 300));
      }

      return [
        ...translatedItems,
        ...items.slice(5)
      ];

    } catch {
      return [];
    }
  }));

  return new Response(JSON.stringify({
    updated: new Date().toISOString(),
    items: results.flat()
  }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=0, s-maxage=1800"
    }
  });
};
