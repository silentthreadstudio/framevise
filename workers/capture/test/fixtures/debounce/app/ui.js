// The page's helpers: the search box, the results, and a log of every request the page sends.
const box = document.querySelector("#q");
const results = document.querySelector("#results");
const rows = document.querySelector("#rows");
const count = document.querySelector("#count");
let sent = 0;

// biome-ignore lint/correctness/noUnusedVariables: search.js, the next script, uses it
function onType(run) {
  box.addEventListener("input", run);
}

// biome-ignore lint/correctness/noUnusedVariables: search.js, the next script, uses it
function show(names) {
  results.replaceChildren(
    ...names.map((name) => Object.assign(document.createElement("li"), { textContent: name })),
  );
}

const realFetch = window.fetch.bind(window);
window.fetch = async (url) => {
  sent += 1;
  count.textContent = sent;
  const row = document.createElement("div");
  const status = document.createElement("span");
  row.append(Object.assign(document.createElement("span"), { textContent: `GET ${url}` }), status);
  rows.append(row);
  while (rows.children.length > 6) rows.firstChild.remove();
  const response = await realFetch(url);
  status.textContent = response.status;
  return response;
};
