const contents = document.querySelector(".contents details");
const wideScreen = matchMedia("(min-width: 64rem)");
const links = Array.from(contents.querySelectorAll("a"));
const headings = links.map(link => document.getElementById(link.hash.slice(1)));

function setContentsLayout() {
  contents.open = wideScreen.matches;
}

function markCurrentSection() {
  const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
  const index = atEnd ? links.length - 1 : headings.findLastIndex(heading =>
    heading.getBoundingClientRect().top <= Math.min(160, window.innerHeight / 4)
  );
  const current = contents.querySelector("[aria-current]");
  if (current === links[index]) return;
  current?.removeAttribute("aria-current");
  links[index]?.setAttribute("aria-current", "location");
}

contents.addEventListener("click", event => {
  if (!wideScreen.matches && event.target.closest("a")) contents.open = false;
});

setContentsLayout();
markCurrentSection();
wideScreen.addEventListener("change", setContentsLayout);
window.addEventListener("scroll", markCurrentSection, { passive: true });
window.addEventListener("resize", markCurrentSection);
