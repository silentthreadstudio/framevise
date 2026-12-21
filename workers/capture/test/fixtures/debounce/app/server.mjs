// The demo's backend: a country search over the runtime's own list of region names.
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const skip = /unknown|pseudo|european union|eurozone|united nations|outlying|world/i;
const names = new Set();
for (let a = 65; a < 91; a++) {
  for (let b = 65; b < 91; b++) {
    const code = String.fromCharCode(a, b);
    const name = regions.of(code);
    if (name && name !== code && !skip.test(name)) names.add(name);
  }
}
const countries = [...names].sort();

export function fetch(request) {
  const url = new URL(request.url);
  if (url.pathname !== "/find") return new Response("", { status: 404 });
  const q = (url.searchParams.get("q") ?? "").toLowerCase();
  const hits = q ? countries.filter((name) => name.toLowerCase().includes(q)) : [];
  return Response.json(hits.slice(0, 2));
}
