export async function toolWebSearch(query: string): Promise<string> {
  // Используем DuckDuckGo HTML API — не требует ключей и библиотек
  const encoded = encodeURIComponent(query);
  const url = `https://html.duckduckgo.com/html/?q=${encoded}`;

  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AI-Assistant/1.0)",
      },
    });

    if (!resp.ok) {
      return `Ошибка поиска: HTTP ${resp.status}`;
    }

    const html = await resp.text();

    // Парсим результаты из HTML
    const results: { title: string; snippet: string; url: string }[] = [];
    const resultRegex = /<a[^>]+class="result__a"[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>(.*?)<\/a>/g;

    let match;
    while ((match = resultRegex.exec(html)) !== null && results.length < 5) {
      const rawUrl = match[1];
      const title = match[2].replace(/<[^>]*>/g, "").trim();
      const snippet = match[3].replace(/<[^>]*>/g, "").trim();

      // DDG url через редирект — извлекаем реальный URL
      let finalUrl = rawUrl;
      const uddgMatch = rawUrl.match(/uddg=([^&]+)/);
      if (uddgMatch) {
        finalUrl = decodeURIComponent(uddgMatch[1]);
      }

      if (title) {
        results.push({ title, snippet, url: finalUrl });
      }
    }

    if (results.length === 0) {
      return `Ничего не найдено по запросу: ${query}`;
    }

    return results
      .map((r, i) => `${i + 1}. ${r.title}\n   ${r.snippet}\n   ${r.url}`)
      .join("\n\n");
  } catch (e: any) {
    return `Ошибка поиска: ${e.message}`;
  }
}
