const root = document.documentElement;
const header = document.querySelector(".site-header");
const hero = document.querySelector(".hero-scene");
const stage = hero.querySelector(".hero-stage");
const heroPanels = hero.querySelector(".hero-panels");
const quotes = hero.querySelector(".hero-quotes");
const panels = [hero.querySelector(".hero-intro"), ...quotes.querySelectorAll(".hero-quote")];
const quoteIndicators = [...hero.querySelectorAll(".quote-progress span")];
const menu = document.querySelector("#menu");
const visit = document.querySelector("#visit");
const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const navLinks = header.querySelectorAll(".main-nav a, .address-link");
const motionControl = header.querySelector(".motion-control");
const motionIcon = motionControl.querySelector("use");

let currentSection = "";
let queued = false;
let petalsPaused = false;
let lastStoryPosition = -1;
let lastChapter = -1;

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function renderStory(progress) {
  if (progress === lastStoryPosition) return;
  lastStoryPosition = progress;

  // Ease through each pair of panels, with a reading pause between transitions.
  const position = [0.11, 0.39, 0.67].reduce((chapter, start) => {
    const time = clamp((progress - start) / 0.15);
    return chapter + time * time * (3 - 2 * time);
  }, 0);
  const chapter = Math.round(position);

  panels.forEach((panel, index) => {
    const distance = Math.max(-1, Math.min(1, index - position));
    panel.style.setProperty("--panel-opacity", (1 - Math.abs(distance)) ** 1.45);
    panel.style.setProperty("--panel-shift", distance * 19 + "px");
    if (chapter !== lastChapter) {
      if (index === chapter) panel.removeAttribute("aria-hidden");
      else panel.setAttribute("aria-hidden", "true");
      quoteIndicators[index].classList.toggle("is-current", index === chapter);
    }
  });
  if (chapter !== lastChapter) {
    hero.dataset.chapter = chapter;
    lastChapter = chapter;
  }
}

function updateNavigation(name) {
  if (name === currentSection) return;
  currentSection = name;
  for (const link of navLinks) {
    if (link.hash === "#" + name) {
      link.setAttribute("aria-current", "location");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}

function render() {
  queued = false;

  const top = header.offsetHeight;
  const menuTop = menu.getBoundingClientRect().top;
  const visitTop = visit.getBoundingClientRect().top;
  const atBottom = window.scrollY + window.innerHeight >= root.scrollHeight - 2;
  const activeSection = visitTop <= top + 8 || atBottom ? "visit" : menuTop <= top + 8 ? "menu" : "home";
  const progress = motionPreference.matches ? null : clamp(
    (top - hero.getBoundingClientRect().top) / Math.max(1, hero.offsetHeight - stage.offsetHeight)
  );

  updateNavigation(activeSection);
  if (progress === null) return;
  renderStory(progress);
  renderCup(progress);
}

function scheduleRender() {
  if (queued) return;
  queued = true;
  window.requestAnimationFrame(render);
}

function applyMotionPreference() {
  const enabled = !motionPreference.matches;
  quotes.classList.toggle("still-quotes", !enabled);
  quotes.classList.toggle("wrap", !enabled);

  if (enabled) {
    heroPanels.append(quotes);
  } else {
    hero.append(quotes);
    hero.removeAttribute("data-chapter");
    for (const panel of panels) panel.removeAttribute("aria-hidden");
    releaseCupSurface();
  }

  root.classList.toggle("motion-ready", enabled);
  motionControl.hidden = !enabled;
  lastStoryPosition = -1;
  lastChapter = -1;
  scheduleRender();
}

const cupCanvas = hero.querySelector(".cup-turntable");
const cupProduct = cupCanvas.parentElement;
const cupTexturePaths = {
  full: "assets/sakura-cup-textures.js",
  lite: "assets/sakura-cup-textures-lite.js",
};
const cupTextureRequests = new Map();
let cupContext;
let cupSurface;
let cupProfile = "";
let cupRequestVersion = 0;
let lastCupPosition = -1;

function showRotatedCup(visible) {
  if (cupCanvas.hidden === !visible) return;
  cupCanvas.hidden = !visible;
  cupProduct.classList.toggle("cup-animated", visible);
}

function prepareCupSurface(texture, config) {
  const { width, height } = cupCanvas;
  const sampler = document.createElement("canvas");
  sampler.width = width * 2;
  sampler.height = height;
  const context = sampler.getContext("2d");
  context.drawImage(texture, 0, 0);

  const paper = context.getImageData(0, 0, width, height);
  const print = context.getImageData(width, 0, width, height).data;
  const output = cupContext.createImageData(width, height);
  const rows = [];
  const { top, bottom, topCenter, bottomCenter, topRadius, bottomRadius } = config;

  // The straight sides of the cup taper toward its base. Each row has a smaller radius.
  for (let y = top; y < bottom; y++) {
    const position = (y - top) / (bottom - top);
    const center = topCenter + (bottomCenter - topCenter) * position;
    const radius = topRadius + (bottomRadius - topRadius) * position;
    const left = Math.ceil(center - radius * 0.99);
    const right = Math.floor(center + radius * 0.99);
    const sine = new Float32Array(right - left + 1);
    const cosine = new Float32Array(sine.length);
    for (let x = left; x <= right; x++) {
      const ratio = (x - center) / radius;
      sine[x - left] = ratio;
      cosine[x - left] = Math.sqrt(1 - ratio * ratio);
    }
    rows.push({ start: y * width, left, center, radius, sine, cosine });
  }
  return { paper: paper.data, print, output, rows };
}

function drawCup(progress) {
  const { paper, print, output, rows } = cupSurface;
  const pixels = output.data;
  const angle = progress * 2 * Math.PI;
  const turnSin = Math.sin(angle);
  const turnCos = Math.cos(angle);
  pixels.set(paper);

  for (const { start, left, center, radius, sine, cosine } of rows) {
    for (let x = 0; x < sine.length; x++) {
      const turnedSin = sine[x] * turnCos - cosine[x] * turnSin;
      const turnedCos = cosine[x] * turnCos + sine[x] * turnSin;
      // The same artwork repeats on the other side of the wrap.
      const sample = center + (turnedCos < 0 ? -turnedSin : turnedSin) * radius;
      const source = Math.floor(sample);
      const fraction = sample - source;
      const read = (start + source) * 4;
      const write = (start + left + x) * 4;
      pixels[write] = paper[write] * (print[read] + (print[read + 4] - print[read]) * fraction) / 255;
      pixels[write + 1] = paper[write + 1] * (print[read + 1] + (print[read + 5] - print[read + 1]) * fraction) / 255;
      pixels[write + 2] = paper[write + 2] * (print[read + 2] + (print[read + 6] - print[read + 2]) * fraction) / 255;
    }
  }
  cupContext.putImageData(output, 0, 0);
}

function loadCupTexture(profile) {
  if (!cupTextureRequests.has(profile)) {
    const request = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = cupTexturePaths[profile];
      script.onload = () => resolve(globalThis.sakuraCupTextures?.[profile]);
      script.onerror = reject;
      document.head.append(script);
    });
    cupTextureRequests.set(profile, request);
  }
  return cupTextureRequests.get(profile);
}

function releaseCupSurface() {
  if (!cupProfile) return;
  cupProfile = "";
  cupRequestVersion += 1;
  cupSurface = undefined;
  lastCupPosition = -1;
  showRotatedCup(false);
  cupCanvas.width = 1;
  cupCanvas.height = 1;
}

async function prepareCupProfile(profile) {
  if (profile === cupProfile) return;
  releaseCupSurface();
  cupProfile = profile;
  const version = ++cupRequestVersion;

  try {
    const config = await loadCupTexture(profile);
    if (!config || version !== cupRequestVersion) return;
    const texture = new Image();
    texture.src = config.source;
    await texture.decode();
    if (version !== cupRequestVersion) return;

    cupContext ??= cupCanvas.getContext("2d");
    if (!cupContext) return;
    cupCanvas.width = config.width;
    cupCanvas.height = config.height;
    cupSurface = prepareCupSurface(texture, config);
    scheduleRender();
  } catch {
    // The poster still displays if a texture is unavailable.
  }
}

function renderCup(progress) {
  if (progress === 0 || progress === 1) {
    showRotatedCup(false);
    return;
  }
  prepareCupProfile(root.dataset.performance);
  if (cupSurface && progress !== lastCupPosition) {
    drawCup(progress);
    lastCupPosition = progress;
  }
  showRotatedCup(Boolean(cupSurface));
}

window.addEventListener("load", () => {
  if (lastStoryPosition === 0 && !motionPreference.matches && !navigator.connection?.saveData) {
    prepareCupProfile(root.dataset.performance);
  }
}, { once: true });

motionControl.addEventListener("click", () => {
  petalsPaused = !petalsPaused;
  root.classList.toggle("motion-paused", petalsPaused);
  motionControl.setAttribute("aria-pressed", String(petalsPaused));
  motionControl.title = petalsPaused ? "Возобновить падение лепестков" : "Приостановить падение лепестков";
  motionIcon.setAttribute("href", petalsPaused ? "#icon-play" : "#icon-pause");
});

const filters = document.querySelector(".menu-filters");
const status = document.querySelector("#menu-status");
const drinks = [...document.querySelectorAll(".drink-grid > li")];
const drinkPhotos = drinks.map((drink) => {
  const image = drink.querySelector("img");
  return { image, responsive: image.srcset, compact: image.dataset.compactSrc };
});

const performanceSwitch = document.querySelector(".performance-switch");
function reflectPerformance() {
  const lite = root.dataset.performance === "lite";
  performanceSwitch.setAttribute("aria-pressed", String(lite));
  for (const { image, responsive, compact } of drinkPhotos) {
    if (lite && image.complete && image.currentSrc) continue;
    image.srcset = lite ? compact : responsive;
  }
}

performanceSwitch.hidden = false;
reflectPerformance();
performanceSwitch.addEventListener("click", () => {
  const mode = root.dataset.performance === "lite" ? "full" : "lite";
  root.dataset.performance = mode;
  try { localStorage.setItem("sakura-performance", mode); } catch {}
  releaseCupSurface();
  reflectPerformance();
  scheduleRender();
});

filters.hidden = false;
filters.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button || button.getAttribute("aria-pressed") === "true") return;

  const filter = button.dataset.filter;
  let visible = 0;
  for (const card of drinks) {
    card.hidden = filter !== "all" && card.dataset.category !== filter;
    if (!card.hidden) visible += 1;
  }
  filters.querySelector("[aria-pressed='true']").setAttribute("aria-pressed", "false");
  button.setAttribute("aria-pressed", "true");
  status.textContent = "Показано напитков: " + visible + " из " + drinks.length;
});

const drinkGrid = menu.querySelector(".drink-grid");
const nutrition = document.querySelector("#drink-nutrition");
const nutritionTitle = nutrition.querySelector("#nutrition-title");
const nutritionVolume = nutrition.querySelector("#nutrition-volume");
const nutritionPhoto = nutrition.querySelector("img");
const nutrients = [...nutrition.querySelectorAll("[data-nutrient]")];
const formatNutrition = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
let openedDrink = null;

for (const button of drinkGrid.querySelectorAll(".drink-info")) button.hidden = false;
drinkGrid.addEventListener("click", (event) => {
  const button = event.target.closest(".drink-info");
  if (!button) return;
  const card = button.closest(".drink-card");
  const values = card.dataset.nutrition.split(" ").map(Number);
  nutritionTitle.textContent = card.querySelector("h3").textContent;
  nutritionVolume.textContent = "· " + card.querySelector(".drink-meta span").textContent;
  const photo = card.querySelector("img");
  nutritionPhoto.src = photo.currentSrc || (root.dataset.performance === "lite" ? photo.dataset.compactSrc : photo.src);
  nutrients.forEach((value, index) => {
    value.textContent = formatNutrition.format(values[index]);
  });
  openedDrink = button;
  nutrition.showModal();
});

nutrition.addEventListener("click", (event) => {
  if (event.target === nutrition) nutrition.close();
});
nutrition.addEventListener("close", () => {
  openedDrink?.focus({ preventScroll: true });
  openedDrink = null;
});

root.classList.add("js-ready");
window.addEventListener("scroll", scheduleRender, { passive: true });
window.addEventListener("resize", scheduleRender);
motionPreference.addEventListener("change", applyMotionPreference);
applyMotionPreference();
