import { getMessage, localizeDocument } from '../shared/i18n';

interface ChangelogEntry {
  key: string;
}

interface ChangelogVersion {
  version: string;
  date: string;
  entries: ChangelogEntry[];
}

const CHANGELOG: ChangelogVersion[] = [
  {
    version: '1.6.6',
    date: '2026-10-08',
    entries: [{ key: 'changelog166Item1' }],
  },
  {
    version: '1.6.5',
    date: '2026-10-08',
    entries: [{ key: 'changelog165Item1' }],
  },
  {
    version: '1.6.4',
    date: '2026-09-28',
    entries: [{ key: 'changelog164Item1' }],
  },
  {
    version: '1.6.3',
    date: '2026-05-07',
    entries: [{ key: 'changelog163Item1' }],
  },
  {
    version: '1.6.2',
    date: '2026-05-02',
    entries: [{ key: 'changelog162Item1' }],
  },
  {
    version: '1.6.1',
    date: '2026-04-30',
    entries: [{ key: 'changelog161Item1' }],
  },
  {
    version: '1.6.0',
    date: '2026-04-22',
    entries: [
      { key: 'changelog160Item1' },
      { key: 'changelog160Item2' },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-04-20',
    entries: [{ key: 'changelog150Item1' }],
  },
  {
    version: '1.4.2',
    date: '2026-04-19',
    entries: [{ key: 'changelog142Item1' }],
  },
  {
    version: '1.4.1',
    date: '2026-04-17',
    entries: [
      { key: 'changelog141Item1' },
      { key: 'changelog141Item2' },
    ],
  },
  {
    version: '1.4.0',
    date: '2026-04-14',
    entries: [
      { key: 'changelog140Item1' },
      { key: 'changelog140Item2' },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-03-19',
    entries: [
      { key: 'changelog130Item1' },
    ],
  },
  {
    version: '1.2.2',
    date: '2026-03-16',
    entries: [
      { key: 'changelog122Item1' },
    ],
  },
  {
    version: '1.2.1',
    date: '2026-03-16',
    entries: [
      { key: 'changelog121Item1' },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-03-15',
    entries: [
      { key: 'changelog120Item1' },
      { key: 'changelog120Item2' },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-03-14',
    entries: [
      { key: 'changelog110Item1' },
      { key: 'changelog110Item2' },
    ],
  },
];

async function applyStoredTheme(): Promise<void> {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
    if (response?.success && response?.data?.theme) {
      document.body.dataset.theme = response.data.theme;
    }
  } catch {
    // silently keep default paper theme
  }
}

function renderChangelog(): void {
  const container = document.getElementById('changelogList');
  if (!container) return;

  container.innerHTML = '';

  for (const item of CHANGELOG) {
    const section = document.createElement('section');
    section.className = 'version-section';

    const header = document.createElement('div');
    header.className = 'version-header';

    const heading = document.createElement('h2');
    heading.className = 'version-heading';
    heading.textContent = `v${item.version}`;

    const date = document.createElement('span');
    date.className = 'version-date';
    date.textContent = item.date;

    header.append(heading, date);

    const list = document.createElement('ul');
    list.className = 'changelog-items';

    for (const entry of item.entries) {
      const li = document.createElement('li');
      li.textContent = getMessage(entry.key);
      list.appendChild(li);
    }

    section.append(header, list);
    container.appendChild(section);
  }
}

async function main(): Promise<void> {
  await applyStoredTheme();
  document.title = getMessage('changelogPageTitle', undefined, 'Changelog — PageNav');
  localizeDocument();
  renderChangelog();
}

void main();
