// Lumi's face for dialogues and buttons: the same lantern spirit as the 3D character. Static markup, no outside text.
let uid = 0;
export function lumiPortrait(size: number): HTMLElement {
  const id = `lumi${++uid}`, el = document.createElement("span");
  el.className = "lumi-portrait";
  el.style.width = el.style.height = `${size}px`;
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<svg viewBox="0 0 100 100" width="100%" height="100%">
  <defs><radialGradient id="${id}g"><stop offset="0" stop-color="#fff6d2"/><stop offset=".55" stop-color="#ffe08a"/><stop offset="1" stop-color="#ffb93f"/></radialGradient>
  <radialGradient id="${id}h"><stop offset="0" stop-color="#ffd970" stop-opacity=".7"/><stop offset="1" stop-color="#ffd970" stop-opacity="0"/></radialGradient></defs>
  <circle cx="50" cy="54" r="48" fill="url(#${id}h)"/>
  <g class="lumi-body"><path d="M18 50q-13-9-15 3 9 9 17 3z M82 50q13-9 15 3-9 9-17 3z" fill="#f2c14e"/>
  <circle cx="50" cy="12" r="6" fill="none" stroke="#f2c14e" stroke-width="3"/><path d="M50 16 76 36H24z" fill="#6a4a86"/><rect x="26" y="35" width="48" height="5" rx="2.5" fill="#f2c14e"/>
  <rect x="28" y="40" width="44" height="36" rx="14" fill="url(#${id}g)"/><path d="M30 40v36 M70 40v36" stroke="#f2c14e" stroke-width="3"/>
  <rect x="26" y="75" width="48" height="5" rx="2.5" fill="#f2c14e"/><path d="M29 80h42l-7 9H36z" fill="#6a4a86"/>
  <g class="lumi-eyes" fill="#3a2450"><ellipse cx="42" cy="56" rx="3" ry="4.4"/><ellipse cx="58" cy="56" rx="3" ry="4.4"/></g>
  <path d="M45 64q5 5 10 0" fill="none" stroke="#3a2450" stroke-width="2.2" stroke-linecap="round"/><circle cx="36" cy="63" r="2.6" fill="#ffb27a"/><circle cx="64" cy="63" r="2.6" fill="#ffb27a"/></g></svg>`;
  return el;
}
