const reveal = document.querySelector('[data-carplay-reveal]');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
let pendingFrame = 0;

function renderDashboard() {
  pendingFrame = 0;

  if (motionPreference.matches) {
    reveal.classList.remove('is-animated');
    reveal.style.removeProperty('--progress');
    return;
  }

  reveal.classList.add('is-animated');
  const bounds = reveal.getBoundingClientRect();
  const sticky = reveal.firstElementChild;
  const stickyTop = parseFloat(getComputedStyle(sticky).top);
  const availableTravel = bounds.height - sticky.offsetHeight;
  const travel = availableTravel * 0.55;
  const progress = travel > 0 ? Math.min(1, Math.max(0, (stickyTop - bounds.top) / travel)) : 1;
  const eased = progress * progress * (3 - 2 * progress);
  reveal.style.setProperty('--progress', eased.toFixed(4));
}

function requestDashboardRender() {
  if (!pendingFrame) {
    pendingFrame = requestAnimationFrame(renderDashboard);
  }
}

if (reveal) {
  renderDashboard();
  addEventListener('scroll', requestDashboardRender, { passive: true });
  addEventListener('resize', requestDashboardRender);
  motionPreference.addEventListener('change', requestDashboardRender);
}
