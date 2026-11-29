const destinations = {
  Hyperdash: /^https:\/\/hyperdash\.com\/address\/0x[a-fA-F0-9]{40}\/?$/,
  Pear: /^https:\/\/vaults\.pear\.garden\/0x[a-fA-F0-9]{40}\/?$/,
  Derive: /^https:\/\/app\.derive\.xyz\/wallet\/0x[a-fA-F0-9]{40}\?tab=positions$/,
  Lighter: /^https:\/\/app\.lighter\.xyz\/public-pools\/\d+\/?$/,
};

export function renderTraderPositionLinks(normalized, reportEl) {
  const section = [...reportEl.querySelectorAll("h2")]
    .find(heading => heading.textContent.trim() === "Largest positions by trader");
  if (!section) return;
  const headings = [];
  for (let node = section.nextElementSibling; node && node.tagName !== "H2"; node = node.nextElementSibling) {
    if (node.tagName === "H3") headings.push(node);
  }
  for (const heading of headings) {
    const name = heading.textContent.trim().replace(/^\d+\.\s*/, "");
    const trader = normalized?.traders?.find(item => (item.display_name || item.name) === name);
    const links = (trader?.position_links || []).filter(link => destinations[link.provider]?.test(link.url));
    if (!links.length) continue;
    const row = document.createElement("div");
    row.className = "trader-heading-row";
    const nav = document.createElement("nav");
    nav.className = "trader-position-links";
    nav.setAttribute("aria-label", `${name} live positions`);
    for (const [index, link] of links.entries()) {
      const label = `Position ${index + 1}`;
      const anchor = document.createElement("a");
      anchor.className = "trader-position-link";
      anchor.href = link.url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.title = `${label} — ${name} (opens in a new tab)`;
      anchor.setAttribute("aria-label", anchor.title);
      anchor.append(document.createTextNode(label));
      const icon = document.createElement("span");
      icon.textContent = "↗";
      icon.setAttribute("aria-hidden", "true");
      anchor.append(icon);
      nav.append(anchor);
    }
    heading.replaceWith(row);
    row.append(heading, nav);
  }
}
