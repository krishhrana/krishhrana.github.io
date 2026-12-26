const videos = document.querySelectorAll("article video");
const controls = document.getElementById("video-controls");
const portrait = matchMedia("(max-width: 44rem)");

function clock(seconds) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

for (const video of videos) {
  const bar = controls.content.firstElementChild.cloneNode(true);
  const play = bar.querySelector(".play");
  const seek = bar.querySelector("input");
  const time = bar.querySelector(".time");
  const captions = bar.querySelector(".captions");
  const fullscreen = bar.querySelector(".fullscreen");
  const link = video.closest("figure")?.querySelector("figcaption a");
  const duration = Number(video.dataset.duration);
  const title = link?.textContent || video.getAttribute("aria-label");

  // Keep the controls below the drawing so paused frames remain readable.
  video.after(bar);
  video.controls = false;
  if (link) link.hidden = true;
  seek.max = duration;

  function updateTime() {
    seek.value = video.currentTime;
    time.textContent = clock(video.currentTime) + " / " + clock(duration);
    seek.setAttribute("aria-valuetext", time.textContent);
  }

  function updatePlay() {
    play.classList.toggle("playing", !video.paused);
    play.setAttribute("aria-label", (video.paused ? "Play " : "Pause ") + title);
  }

  function toggle() {
    if (!video.paused) {
      video.pause();
      return;
    }
    video.play().catch(error => {
      if (error.name === "AbortError") return;
      video.controls = true;
      bar.hidden = true;
    });
  }

  function source() {
    return video.querySelectorAll("source")[portrait.matches ? 0 : 1].src;
  }

  function updatePoster() {
    if (link) video.poster = source().replace(/\.mp4$/, ".png");
  }

  updateTime();
  updatePlay();
  updatePoster();
  portrait.addEventListener("change", () => {
    const position = video.currentTime;
    const resume = !video.paused;
    updatePoster();
    if (position) video.preload = "auto";
    video.src = source();
    if (position) video.currentTime = position;
    if (resume) toggle();
  });

  play.onclick = toggle;
  video.onclick = () => { if (!video.controls) toggle(); };
  video.onplay = () => {
    for (const other of videos) if (other !== video) other.pause();
    updatePlay();
  };
  video.onpause = updatePlay;
  video.ontimeupdate = updateTime;
  seek.oninput = () => {
    video.preload = "auto";
    video.currentTime = seek.valueAsNumber;
    updateTime();
  };
  captions.hidden = location.protocol === "file:";
  captions.onclick = () => {
    const track = video.textTracks[0];
    track.mode = track.mode === "showing" ? "disabled" : "showing";
    captions.setAttribute("aria-pressed", track.mode === "showing");
  };

  fullscreen.hidden = !document.fullscreenEnabled && !video.webkitEnterFullscreen;
  fullscreen.onclick = () => {
    if (document.fullscreenEnabled) video.requestFullscreen();
    else video.webkitEnterFullscreen();
  };
  video.onfullscreenchange = () => { video.controls = document.fullscreenElement === video; };
  video.addEventListener("webkitendfullscreen", () => { video.controls = false; });
  video.onerror = () => {
    bar.hidden = true;
    if (link) link.hidden = false;
  };
}

const walkthrough = document.getElementById("walkthrough");
const openWalkthrough = walkthrough.previousElementSibling.querySelector('a[href$=".mp4"]');
const label = openWalkthrough.textContent;
openWalkthrough.setAttribute("aria-expanded", "false");
openWalkthrough.setAttribute("aria-controls", walkthrough.id);

function toggleWalkthrough() {
  const video = walkthrough.querySelector("video");
  walkthrough.hidden = !walkthrough.hidden;
  openWalkthrough.setAttribute("aria-expanded", !walkthrough.hidden);
  openWalkthrough.textContent = walkthrough.hidden ? label : "Close walkthrough";
  if (walkthrough.hidden) {
    video.pause();
  } else {
    walkthrough.scrollIntoView({ block: "nearest" });
    walkthrough.querySelector(".play").click();
  }
}

openWalkthrough.onclick = (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  toggleWalkthrough();
};
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !walkthrough.hidden && !document.fullscreenElement) {
    toggleWalkthrough();
    openWalkthrough.focus();
  }
});
