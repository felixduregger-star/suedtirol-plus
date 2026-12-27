export default async () => {
  const feeds = [
    { url: "https://www.stol.it/feed", category: "Südtirol" },
    { url: "https://www.rainews.it/rss/tutti", category: "Italien" },
    { url: "https://www.tagesschau.de/xml/rss2", category: "Welt" },
    { url: "https://www.euronews.com/rss?format=mrss&level=theme&name=sport", category: "Sport" }
  ];

  const results = await Promise.all(
    feeds.map(async feed => {
      try {
        const response = await fetch(feed.url);
        if (!response.ok) return [];

        const xml = await response.text();
        const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)];

        return items.slice(0, 8).map(match => {
          const content = match[1];
          const get = tag => {
            const found = content.match(
              new RegExp(`<${tag}[^>]*>([\\\\s\\\\S]*?)<\\\\/${tag}>`, "i")
            );
            return found ? found[1].replace(/<!\\[CDATA\\[|\\]\\]>/g, "").trim() : "";
          };

          const title = get("title").replace(/<[^>]*>/g, "");
          const description = get("description").replace(/<[^>]*>/g, "").slice(0, 350);
          const link = get("link");

          return { title, description, link, category: feed.category };
        }).filter(item => item.title && item.link);
      } catch {
        return [];
      }
    })
  );

  return new Response(JSON.stringify({
    updated: new Date().toISOString(),
    items: results.flat()
  }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=300"
    }
  });
};
