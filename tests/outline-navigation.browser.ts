import { OutlineAnalyzer } from '../src/content/outline/analyzer';
import { ScrollTracker } from '../src/content/scroll/tracker';

type FixtureKind = 'generated' | 'native' | 'mixed' | 'chinese' | 'special' | 'prefix';
const results: Array<{ name: string; pass: boolean; error?: string }> = [];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fixture(kind: FixtureKind = 'generated', windowScroll = false): HTMLElement {
  document.body.replaceChildren();
  window.scrollTo(0, 0);
  const root = document.createElement('main');
  if (!windowScroll) root.style.cssText = 'height:400px;overflow:auto;position:relative';
  for (let index = 0; index < 12; index++) {
    const section = document.createElement('section');
    section.style.height = '500px';
    const heading = document.createElement('h2');
    heading.textContent = kind === 'chinese' ? '重复的中文标题' : `Section ${index}`;
    if (kind === 'native' || (kind === 'mixed' && index % 2 === 0)) heading.id = `native-${index}`;
    if (kind === 'special') heading.id = `原生:标题.${index}`;
    if (kind === 'prefix') heading.id = `pn-heading-site-owned-${index}`;
    const paragraph = document.createElement('p');
    paragraph.textContent = 'Body content '.repeat(80);
    section.append(heading, paragraph);
    root.append(section);
  }
  document.body.append(root);
  return root;
}

function check(name: string, run: () => void): void {
  try {
    run();
    results.push({ name, pass: true });
  } catch (error) {
    results.push({ name, pass: false, error: error instanceof Error ? error.message : String(error) });
  }
}

for (const kind of ['generated', 'native', 'mixed', 'chinese', 'special', 'prefix'] as const) {
  check(`${kind}: targets resolve, navigation works, rescans preserve IDs`, () => {
    const root = fixture(kind);
    const originalIds = Array.from(root.querySelectorAll('h2'), heading => heading.id);
    const analyzer = new OutlineAnalyzer();
    const analysis = analyzer.analyze();
    assert(analysis.items.length === 12, 'All headings should be extracted');
    assert(analysis.items.every(item => document.getElementById(item.anchorId) === item.element), 'Anchor must resolve to its own heading');
    assert(new Set(analysis.items.map(item => item.anchorId)).size === 12, 'Anchors must be unique');
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      root.scrollTop = root.scrollHeight;
      for (const index of [1, 4, 8]) {
        tracker.scrollToAnchor(analysis.items[index].anchorId, false);
        assert(root.scrollTop === index * 500 - 96, `Wrong scroll position for heading ${index}`);
      }
    } finally { tracker.destroy(); }
    const rescanned = analyzer.analyze();
    assert(JSON.stringify(analysis.items.map(item => item.anchorId)) === JSON.stringify(rescanned.items.map(item => item.anchorId)), 'Rescan must preserve anchors');
    Array.from(root.querySelectorAll('h2')).forEach((heading, index) => {
      if (!originalIds[index]) return;
      assert(heading.id === originalIds[index], 'Site-owned ID must not change');
      assert(!heading.hasAttribute('data-pagenav-generated-anchor'), 'Site-owned ID must not be marked for cleanup');
    });
  });
}

check('generated anchors still avoid IDs occupied by unrelated elements', () => {
  fixture();
  const analyzer = new OutlineAnalyzer();
  const occupiedId = analyzer.analyze().items[4].anchorId;
  fixture();
  const other = document.createElement('div');
  other.id = occupiedId;
  document.body.prepend(other);
  const item = analyzer.analyze().items[4];
  assert(item.anchorId !== occupiedId && document.getElementById(item.anchorId) === item.element, 'Generated anchor must avoid occupied ID');
  assert(other.id === occupiedId, 'Unrelated element must be untouched');
});

check('native anchors work with window scrolling', () => {
  fixture('native', true);
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    assert(window.scrollY === 1904, 'Window must scroll to the heading');
  } finally { tracker.destroy(); }
});

check('appending content and rescanning preserves valid targets', () => {
  const root = fixture('mixed');
  const analyzer = new OutlineAnalyzer();
  analyzer.analyze();
  const section = root.lastElementChild!.cloneNode(true) as HTMLElement;
  const heading = section.querySelector('h2')!;
  heading.removeAttribute('id');
  heading.removeAttribute('data-pagenav-generated-anchor');
  heading.textContent = 'New answer';
  root.append(section);
  const analysis = analyzer.analyze();
  assert(analysis.items.length === 13 && analysis.items.every(item => document.getElementById(item.anchorId) === item.element), 'All targets must resolve after append');
});

check('tracker resolves replacement DOM nodes with unchanged native IDs', () => {
  fixture('native');
  const analyzer = new OutlineAnalyzer();
  const analysis = analyzer.analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    const root = fixture('native');
    analyzer.analyze();
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    assert(root.scrollTop === 1904, 'Tracker must resolve the new live heading');
  } finally { tracker.destroy(); }
});

check('smooth scrolling retains its behavior and target arguments', () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  let requested: ScrollToOptions | undefined;
  root.scrollTo = ((options: ScrollToOptions) => { requested = options; }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    assert(requested?.behavior === 'smooth' && requested.top === 1904, 'Smooth option and offset must be preserved');
  } finally { tracker.destroy(); }
});

check('duplicate native IDs never redirect an item to a different heading', () => {
  const root = fixture('native');
  root.querySelectorAll('h2')[4].id = 'native-1';
  const item = new OutlineAnalyzer().analyze().items[4];
  const resolved = document.getElementById(item.anchorId);
  // Duplicate-ID navigation remains unsupported; do not turn a no-op into a wrong jump.
  assert(resolved === null || resolved === item.element, 'Must not reuse another heading\'s ID');
});

document.body.replaceChildren();
const output = document.createElement('pre');
output.id = 'pagenav-test-results';
output.textContent = encodeURIComponent(JSON.stringify(results));
document.body.append(output);
