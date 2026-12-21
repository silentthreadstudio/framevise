async function search(q) {
  const url = `/find?q=${q}`;
  const r = await fetch(url);
  show(await r.json());
}

box.oninput = () => {
  search(box.value);
};
