export interface YahooQuote {
  symbol?: string;
  shortname?: string;
  longname?: string;
  exchange?: string;
  exchDisp?: string;
  quoteType?: string;
  currency?: string;
}

/** 야후 종목 검색. 응답이 정상이 아니면 던진다. */
export async function searchYahooQuotes(query: string): Promise<YahooQuote[]> {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&lang=en-US&region=US&quotesCount=10&newsCount=0&enableFuzzyQuery=false`;

  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);

  const data = (await res.json()) as { quotes?: YahooQuote[] };
  return data?.quotes ?? [];
}
