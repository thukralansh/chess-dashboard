/* Runs before app.js in the published copy: answers its requests from the data inside the page. */
window.LIVE = (async () => {
  const bytes = Uint8Array.from(atob(document.getElementById("packed").textContent), c => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
})();
window.fetch = async path => {
  const d = await window.LIVE, u = new URL(path, "http://page");
  const reply = (body, ok = true) => ({ok, status: ok ? 200 : 404, json: async () => body, text: async () => body});
  switch (u.pathname) {
    case "/api/data": return reply(d.report);
    case "/api/players": return reply({user: d.report.user, name: d.report.name, site: d.site, guests: []});
    case "/api/status": return reply({running: false});
    case "/pieces.svg": return reply(d.pieces);
    case "/api/game": { const g = d.details[u.searchParams.get("id")]; return reply(g || {error: "not found"}, !!g); }
  }
  return reply({error: "not found"}, false);
};
/* inside a frame, plain #links would load the outer page */
addEventListener("click", e => {
  const a = e.target.closest?.("a[data-home], a[href^='#']");
  if (!a) return;
  e.preventDefault();
  location.hash = a.hasAttribute("data-home") ? "overview" : a.getAttribute("href").slice(1);
}, true);
document.getElementById("find").hidden = document.getElementById("refresh").hidden = true;
