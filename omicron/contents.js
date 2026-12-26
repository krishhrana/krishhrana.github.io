const contents = document.querySelector(".contents details");
const wideScreen = matchMedia("(min-width: 64rem)");
const links = Array.from(contents.querySelectorAll("a"));
const headings = links.map(link => document.getElementById(link.hash.slice(1)));

function setContentsLayout() {
  contents.open = wideScreen.matches;
  markCurrentSection();
}

function markCurrentSection(event) {
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
  const index = atEnd ? links.length - 1 : headings.findLastIndex(heading =>
    heading.getBoundingClientRect().top <= 88
  );
  const current = contents.querySelector("[aria-current]");
  const next = links[index] ?? null;
  if (current === next && event?.type === "scroll") return;
  current?.removeAttribute("aria-current");
  next?.setAttribute("aria-current", "location");

  if (!wideScreen.matches) return;
  if (!next) {
    contents.scrollTop = 0;
    return;
  }

  // Scroll only the outline, so following a section never moves the article.
  const view = contents.getBoundingClientRect();
  const link = next.getBoundingClientRect();
  const padding = parseFloat(getComputedStyle(contents).paddingTop);
  if (link.top < view.top + padding || link.bottom > view.bottom - padding) {
    contents.scrollTop += link.top - view.top - view.height / 3;
  }
}

contents.addEventListener("click", event => {
  if (!wideScreen.matches && event.target.closest("a")) contents.open = false;
});

setContentsLayout();
wideScreen.addEventListener("change", setContentsLayout);
window.addEventListener("scroll", markCurrentSection, { passive: true });
window.addEventListener("resize", markCurrentSection);
