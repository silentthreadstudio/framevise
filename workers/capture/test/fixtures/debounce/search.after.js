async function search(q) {
  const u = `/find?q=${q}`;
  const r = await fetch(u);
  show(await r.json());
}

const run = () => {
  search(box.value);
};

function debounce(f, ms) {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(f, ms);
  };
}

onType(debounce(run, 300));
