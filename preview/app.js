// Landing page behaviour. Rank data mirrors src/services/rankingService.js.

const XP_PER_HABIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const RANKS = [
  { code: 'Z', title: 'Unawakened', minXp: 0, multiplier: 1 },
  { code: 'W', title: 'Wanderer', minXp: 15000, multiplier: 1.05 },
  { code: 'F', title: 'Initiate Hunter', minXp: 40000, multiplier: 1.1 },
  { code: 'E', title: 'Iron Scout', minXp: 75000, multiplier: 1.15 },
  { code: 'D', title: 'Vanguard Operator', minXp: 120000, multiplier: 1.2 },
  { code: 'C', title: 'Elite Striker', minXp: 180000, multiplier: 1.25 },
  { code: 'B', title: 'Veteran Specialist', minXp: 260000, multiplier: 1.3 },
  { code: 'A', title: 'Apex Hunter', minXp: 380000, multiplier: 1.4 },
  { code: 'S', title: 'Shadow Sovereign', minXp: 550000, multiplier: 1.5 },
  { code: 'S+', title: 'Monarch of Order', minXp: 750000, multiplier: 1.65 },
  { code: 'EX', title: 'Transcendent Apex', minXp: 1000000, multiplier: 1.8 },
];

const INSTALL_STEPS = {
  ios: [
    'Open the app in Safari.',
    'Tap the Share button, then Add to Home Screen.',
    'Tap Add. E.O.M now opens from your home screen.',
  ],
  android: [
    'Open the app in Chrome.',
    'Open the three-dot menu and tap Install app or Add to Home screen.',
    'Confirm. E.O.M now opens from your home screen.',
  ],
  desktop: [
    'Open the app in Chrome or Edge.',
    'Click the install icon at the right of the address bar.',
    'Confirm with Install. E.O.M opens in its own window.',
  ],
};

function renderYear() {
  const now = new Date();
  const year = now.getFullYear();
  // UTC dates avoid off-by-one days around daylight saving changes
  const dayOfYear = (Date.UTC(year, now.getMonth(), now.getDate()) - Date.UTC(year, 0, 0)) / DAY_MS;
  const daysInYear = (Date.UTC(year + 1, 0, 0) - Date.UTC(year, 0, 0)) / DAY_MS;

  const grid = document.getElementById('year-grid');
  const dots = document.createDocumentFragment();
  for (let day = 1; day <= daysInYear; day++) {
    const dot = document.createElement('span');
    dot.className = 'day';
    if (day < dayOfYear) dot.classList.add('past');
    if (day === dayOfYear) dot.classList.add('today');
    dot.style.setProperty('--i', day);
    dots.append(dot);
  }
  grid.append(dots);

  const daysLeft = daysInYear - dayOfYear;
  const date = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  const remaining = daysLeft === 0 ? 'The last one.' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left.`;
  const caption = `${date} is day ${dayOfYear} of ${daysInYear}. ${remaining}`;
  document.getElementById('year-caption').textContent = caption;
  grid.setAttribute('aria-label', caption);
}

function setupViewer() {
  const tabs = [...document.querySelectorAll('.viewer-tabs [role="tab"]')];
  const panel = document.getElementById('viewer-panel');
  const image = document.getElementById('viewer-image');
  const text = document.getElementById('viewer-text');

  const selectTab = (tab) => {
    tabs.forEach((other) => {
      const isSelected = other === tab;
      other.setAttribute('aria-selected', String(isSelected));
      other.tabIndex = isSelected ? 0 : -1;
    });
    image.src = `shots/${tab.dataset.shot}.webp`;
    image.alt = tab.dataset.alt;
    text.textContent = tab.dataset.text;
    panel.setAttribute('aria-labelledby', tab.id);
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const next = tabs[(index + step + tabs.length) % tabs.length];
      next.focus();
      selectTab(next);
    });
  });
}

/** Days until a rank is reached, simulated day by day because the multiplier grows with each rank. */
function daysToRank(targetXp, habitsPerDay) {
  let xp = 0;
  let days = 0;
  while (xp < targetXp) {
    for (let i = 0; i < habitsPerDay; i++) {
      const currentXp = xp;
      const { multiplier } = RANKS.findLast((rank) => currentXp >= rank.minXp);
      xp += Math.round(XP_PER_HABIT * multiplier);
    }
    days++;
  }
  return days;
}

function formatDuration(days) {
  if (days < 90) return `${days} days`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `about ${months} months`;
  return `about ${(days / 365.25).toFixed(1).replace('.0', '')} years`;
}

function setupLadder() {
  const ladder = document.getElementById('ladder');
  const slider = document.getElementById('habit-count');
  const output = document.getElementById('habit-output');
  const result = document.getElementById('ladder-result');
  let selectedIndex = 1;

  const update = () => {
    const habits = Number(slider.value);
    const { code, title, minXp, multiplier } = RANKS[selectedIndex];
    output.textContent = habits;
    [...ladder.children].forEach((bar, index) => {
      bar.classList.toggle('reached', index < selectedIndex);
      bar.setAttribute('aria-pressed', String(index === selectedIndex));
    });
    result.textContent = selectedIndex === 0
      ? `Rank ${code}, ${title}, is where everyone starts.`
      : `With ${habits} ${habits === 1 ? 'habit' : 'habits'} a day you reach rank ${code}, ${title}, in ${formatDuration(daysToRank(minXp, habits))}. It earns ${multiplier} times XP.`;
  };

  RANKS.forEach((rank, index) => {
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'rank';
    bar.textContent = rank.code;
    bar.setAttribute('aria-label', `Rank ${rank.code}, ${rank.title}, from ${rank.minXp.toLocaleString('en-GB')} XP`);
    // Square root keeps the early ranks visible next to one million XP
    bar.style.setProperty('--h', `${12 + 88 * Math.sqrt(rank.minXp / RANKS.at(-1).minXp)}%`);
    bar.addEventListener('click', () => {
      selectedIndex = index;
      update();
    });
    ladder.append(bar);
  });

  slider.addEventListener('input', update);
  update();
}

function detectPlatform() {
  const isTouchMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1; // iPadOS
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || isTouchMac) return 'ios';
  if (/Android/.test(navigator.userAgent)) return 'android';
  return 'desktop';
}

function setupInstall() {
  const buttons = [...document.querySelectorAll('[data-platform]')];
  const steps = document.getElementById('install-steps');

  const selectPlatform = (platform) => {
    buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.platform === platform)));
    steps.replaceChildren(...INSTALL_STEPS[platform].map((step) => {
      const item = document.createElement('li');
      item.textContent = step;
      return item;
    }));
  };

  buttons.forEach((button) => button.addEventListener('click', () => selectPlatform(button.dataset.platform)));
  selectPlatform(detectPlatform());
}

renderYear();
setupViewer();
setupLadder();
setupInstall();

// The app's Workbox service worker lives under /app/. Older versions registered it
// at the site root from this landing page, where its navigation fallback hijacked
// every page with the app's index.html. Remove that stale root registration.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations
      .filter((registration) => registration.scope === `${location.origin}/`)
      .forEach((registration) => registration.unregister());
  });
}
