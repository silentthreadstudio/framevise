async function search(q) {
  const u = `/find?q=${q}`;
  const r = await fetch(u);
  show(await r.json());
}

const run = () => {
  search(box.value);
};

onType(run);
