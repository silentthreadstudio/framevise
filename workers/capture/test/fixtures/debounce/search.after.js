async function search(q) {
  const url = `/find?q=${q}`;
  const r = await fetch(url);
  show(await r.json());
}

function debounce(f, ms) {
  let t;
  return (v) => {
    clearTimeout(t);
    t = setTimeout(f, ms, v);
  };
}

box.oninput = debounce(() => {
  search(box.value);
}, 300);
